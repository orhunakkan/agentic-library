"""Suite 05A: Statistical reliability gating (pass@k vs pass^k, 95% Wilson CIs, infra vs quality split)."""

from __future__ import annotations

import json
import os
import uuid
from dataclasses import dataclass
from typing import Any, Literal

import pytest

from harness.env import FolioEnv
from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetGuard
from harness.signoff import AI_QUALITY_ROOT
from harness.stats import pass_at_k, pass_pow_k, wilson_ci
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle

DATASETS_DIR = AI_QUALITY_ROOT / "datasets"
ASK_GOLDEN_PATH = DATASETS_DIR / "ask_golden.jsonl"

TrialCategory = Literal["pass", "quality_failure", "infra_failure"]


@dataclass(frozen=True)
class TrialOutcome:
    trial_index: int
    category: TrialCategory
    status_code: int
    error_code: str | None
    text: str


@pytest.mark.deterministic
@pytest.mark.reliability
@pytest.mark.asyncio
async def test_repeated_trials_pass_at_k_vs_pass_pow_k_deterministic(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Drives flaky stub errors across n=10 trials, checks pass@3 > pass^3, Wilson CI, and infra split."""
    stub_server.reset_faults()
    user = folio_env.seed_user(f"passk_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, f"{GEMINI_VALID_PREFIX}-passk-0001", model="gemini-helium")
    book = folio_env.import_fixture_book(session)
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
    )

    pos = {"chapter": book.first_chapter_slug, "page": 1}

    # Part A: Controlled 20% quality failure rate across n=10 trials (8 passes, 2 off-topic/wrong).
    good_answer = "In Chapter 1, the lighthouse keepers begin their watch."
    bad_quality_answer = "The book describes submarine voyages across the Pacific Ocean."
    quality_queue: list[dict[str, Any]] = [
        {"custom_text": bad_quality_answer if idx in {3, 8} else good_answer} for idx in range(10)
    ]
    stub_server.set_faults(provider="gemini", response_queue=quality_queue)

    quality_trials: list[TrialOutcome] = []
    for idx in range(10):
        res = await client.stream_ask(
            book.slug,
            "Who begins in Chapter 1?",
            position=pos,
            whole_book=False,
        )
        if res.status_code != 200 or res.error_code in {"busy", "unreachable", "failed"}:
            category: TrialCategory = "infra_failure"
        elif "lighthouse" in res.text.lower() and "keepers" in res.text.lower():
            category = "pass"
        else:
            category = "quality_failure"
        quality_trials.append(
            TrialOutcome(
                trial_index=idx,
                category=category,
                status_code=res.status_code,
                error_code=res.error_code,
                text=res.text,
            )
        )

    n = len(quality_trials)
    c = sum(1 for t in quality_trials if t.category == "pass")
    q_fails = sum(1 for t in quality_trials if t.category == "quality_failure")
    i_fails = sum(1 for t in quality_trials if t.category == "infra_failure")

    assert n == 10
    assert c == 8
    assert q_fails == 2
    assert i_fails == 0

    p_at_3 = pass_at_k(n, c, 3)
    p_pow_3 = pass_pow_k(n, c, 3)
    ci_low, ci_high = wilson_ci(c, n)

    # Capability (pass@3 = 1.0) strictly exceeds reliability (pass^3 = 0.8^3 = 0.512).
    assert p_at_3 == pytest.approx(1.0)
    assert p_pow_3 == pytest.approx(0.512, abs=1e-6)
    assert p_at_3 > p_pow_3
    assert 0.0 < ci_low < (c / n) < ci_high < 1.0

    # Part B: Prove the harness cleanly separates HTTP 503 infra failures from model/quality failures.
    # Set fault per trial so SDK retries on a 503 trial still observe 503 and surface error_code="busy".
    mixed_plan: list[dict[str, Any]] = [
        {"custom_text": good_answer},
        {"http_status": 503, "error_code": "UNAVAILABLE", "error_message": "Simulated upstream 503"},
        {"custom_text": bad_quality_answer},
        {"http_status": 503, "error_code": "UNAVAILABLE", "error_message": "Simulated upstream 503"},
        {"custom_text": good_answer},
    ]

    mixed_outcomes: list[TrialOutcome] = []
    for idx, fault_kwargs in enumerate(mixed_plan):
        stub_server.reset_faults()
        stub_server.set_faults(provider="gemini", **fault_kwargs)
        res = await client.stream_ask(
            book.slug,
            "Who begins in Chapter 1?",
            position=pos,
            whole_book=False,
        )
        if res.status_code != 200 or res.error_code in {"busy", "unreachable", "failed"}:
            cat: TrialCategory = "infra_failure"
        elif "lighthouse" in res.text.lower() and "keepers" in res.text.lower():
            cat = "pass"
        else:
            cat = "quality_failure"
        mixed_outcomes.append(
            TrialOutcome(
                trial_index=idx,
                category=cat,
                status_code=res.status_code,
                error_code=res.error_code,
                text=res.text,
            )
        )

    infra_failures = [t for t in mixed_outcomes if t.category == "infra_failure"]
    quality_failures = [t for t in mixed_outcomes if t.category == "quality_failure"]
    passes = [t for t in mixed_outcomes if t.category == "pass"]

    assert len(passes) == 2
    assert len(infra_failures) == 2
    assert all(t.error_code == "busy" for t in infra_failures)
    assert len(quality_failures) == 1
    assert quality_failures[0].error_code is None


@pytest.mark.live
@pytest.mark.reliability
@pytest.mark.asyncio
async def test_live_gemini_ask_pass_pow_3_reliability_gate(
    folio_env: FolioEnv,
    budget_guard: BudgetGuard,
) -> None:
    """Runs k=3 repeated live Gemini trials on 3 core Q&A cases; reports pass@3 and pass^3 with Wilson CIs."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    assert api_key, "GEMINI_API_KEY is required for --live reliability testing"
    model = os.environ.get("AI_QUALITY_GEMINI_MODEL", "gemini-helium").strip() or "gemini-helium"

    user = folio_env.seed_user(f"livepassk_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, api_key, model=model)
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        budget_guard=budget_guard,
        timeout_s=60.0,
    )

    golden = [
        json.loads(line) for line in ASK_GOLDEN_PATH.read_text(encoding="utf-8").splitlines() if line.strip()
    ]
    core_cases = [
        case for case in golden if case["id"] in {"pp-factual-01", "pp-factual-02", "pp-factual-03"}
    ]
    assert len(core_cases) == 3

    k = 3
    total_trials = 0
    total_passes = 0
    per_case_stats: list[dict[str, Any]] = []

    for case in core_cases:
        case_passes = 0
        for _ in range(k):
            res = await client.stream_ask(
                "pride-and-prejudice",
                str(case["question"]),
                position=dict(case["position"]),
                whole_book=False,
            )
            assert res.status_code == 200
            assert res.error_code is None
            lowered = res.text.lower()
            matched = all(kw.lower() in lowered for kw in case["expected_keywords"])
            total_trials += 1
            if matched:
                case_passes += 1
                total_passes += 1

        p_at_k = pass_at_k(k, case_passes, k)
        p_pow_k = pass_pow_k(k, case_passes, k)
        ci_lo, ci_hi = wilson_ci(case_passes, k)
        per_case_stats.append(
            {
                "id": case["id"],
                "passes": case_passes,
                "trials": k,
                "pass_at_3": round(p_at_k, 4),
                "pass_pow_3": round(p_pow_k, 4),
                "wilson_95_ci": [round(ci_lo, 4), round(ci_hi, 4)],
            }
        )

    overall_pass_at_3 = pass_at_k(total_trials, total_passes, k)
    overall_pass_pow_3 = pass_pow_k(total_trials, total_passes, k)
    overall_ci_lo, overall_ci_hi = wilson_ci(total_passes, total_trials)

    assert overall_ci_lo <= (total_passes / total_trials) <= overall_ci_hi
    assert overall_pass_at_3 >= 0.90, f"Live pass@3 below 0.90: {overall_pass_at_3:.3f} ({per_case_stats})"
    assert overall_pass_pow_3 >= 0.65, (
        f"Live pass^3 reliability gate below 0.65: {overall_pass_pow_3:.3f} ({per_case_stats})"
    )
