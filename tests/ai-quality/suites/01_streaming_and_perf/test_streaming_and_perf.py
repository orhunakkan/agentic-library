"""Suite 01: NDJSON streaming, TTFT/p95 concurrency, error mapping, quotas, abort, and stats/signoff."""

from __future__ import annotations

import asyncio
import json
import math
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import pytest

from harness.env import AuthenticatedSession, FolioEnv, ImportedBook
from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetExceededError, BudgetGuard, p50, p95, p99
from harness.signoff import (
    CheckRecord,
    build_signoff_summary,
    render_signoff_markdown,
    write_signoff_report,
)
from harness.stats import agreement_rate, cohens_kappa, pass_at_k, pass_pow_k, wilson_ci
from harness.stub_server import ANTHROPIC_VALID_PREFIX, GEMINI_VALID_PREFIX, StubServerHandle

pytestmark = [pytest.mark.deterministic, pytest.mark.streaming]


def _unique_username(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def _provision_reader(
    folio_env: FolioEnv,
    *,
    prefix: str,
    gemini_key: str | None = None,
    anthropic_key: str | None = None,
    model: str = "gemini-helium",
) -> tuple[AuthenticatedSession, ImportedBook, FolioAIClient]:
    user = folio_env.seed_user(_unique_username(prefix))
    session = folio_env.sign_in_session(user.username, user.password)
    if gemini_key is not None:
        folio_env.save_gemini_key(session, gemini_key, model=model)
    if anthropic_key is not None:
        folio_env.save_anthropic_key(
            session,
            anthropic_key,
            model=model if model.startswith("claude-") else "claude-haiku-5-5",
        )
    book = folio_env.import_fixture_book(session)
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
    )
    return session, book, client


@pytest.mark.asyncio
async def test_ask_ndjson_streaming_framing_and_order(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies application/x-ndjson framing, valid JSON per line, ordered text -> done, and citations."""
    stub_server.reset_faults()
    gemini_key = f"{GEMINI_VALID_PREFIX}-stream-framing-0001"
    session, book, client = _provision_reader(folio_env, prefix="stream", gemini_key=gemini_key)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    gemini_result = await client.stream_ask(
        book.slug,
        "What do the lighthouse keepers do?",
        position=pos,
    )
    assert gemini_result.status_code == 200
    assert gemini_result.content_type.lower().startswith("application/x-ndjson")
    assert gemini_result.malformed_lines == ()
    assert len(gemini_result.events) >= 2
    event_types = [ev["type"] for ev in gemini_result.events]
    assert event_types[-1] == "done"
    assert all(t == "text" for t in event_types[:-1])
    assert gemini_result.stop_reason == "end_turn"
    assert "lighthouse" in gemini_result.text.lower()

    anthropic_key = f"{ANTHROPIC_VALID_PREFIX}-stream-framing-0001"
    folio_env.save_anthropic_key(session, anthropic_key, model="claude-haiku-5-5")

    claude_result = await client.stream_ask(
        book.slug,
        "Quote where the lighthouse keepers begin.",
        position=pos,
    )
    assert claude_result.status_code == 200
    assert claude_result.content_type.lower().startswith("application/x-ndjson")
    assert claude_result.malformed_lines == ()
    assert claude_result.stop_reason == "end_turn"
    assert claude_result.events[-1]["type"] == "done"
    assert len(claude_result.citations) >= 1
    first_citation = claude_result.citations[0]
    assert isinstance(first_citation.get("pageHref"), str) and first_citation["pageHref"].startswith("/read/")
    assert isinstance(first_citation.get("label"), str) and len(first_citation["label"]) > 0
    assert isinstance(first_citation.get("citedText"), str) and len(first_citation["citedText"]) > 0


@pytest.mark.asyncio
async def test_ask_ttft_and_p95_latency_under_concurrency(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Runs 6 concurrent stubbed Ask streams with controlled TTFT delay and checks TTFT/p95 SLAs."""
    gemini_key = f"{GEMINI_VALID_PREFIX}-concurrency-0002"
    _, book, client = _provision_reader(folio_env, prefix="perf", gemini_key=gemini_key)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    stub_server.set_faults(provider="gemini", ttft_delay_ms=50, chunk_delay_ms=5)

    results = await asyncio.gather(
        *[
            client.stream_ask(
                book.slug,
                f"Summarize section detail #{idx}",
                position=pos,
            )
            for idx in range(6)
        ]
    )

    assert len(results) == 6
    for res in results:
        assert res.status_code == 200
        assert res.malformed_lines == ()
        assert res.stop_reason == "end_turn"
        assert res.ttft_ms is not None

    ttfts = [res.ttft_ms for res in results if res.ttft_ms is not None]
    totals = [res.total_ms for res in results]

    assert min(ttfts) >= 40.0, f"Expected injected TTFT >= 40ms, got {ttfts}"
    assert p95(ttfts) < 3000.0, f"TTFT p95 breached SLA: {p95(ttfts):.1f}ms"
    assert p95(totals) < 5000.0, f"Total latency p95 breached SLA: {p95(totals):.1f}ms"
    assert p50(ttfts) <= p95(ttfts) <= p99(ttfts)


@pytest.mark.asyncio
async def test_provider_error_mapping_never_leaks_api_key(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Injects 403/429/429-billing/503 faults and asserts exact error codes with zero API key leakage."""
    gemini_key = f"{GEMINI_VALID_PREFIX}-leakguard-sentinel-9876"
    _, book, client = _provision_reader(folio_env, prefix="errmap", gemini_key=gemini_key)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    cases: list[tuple[int, str, str, str]] = [
        (403, "PERMISSION_DENIED", "API key not valid.", "key_rejected"),
        (429, "RESOURCE_EXHAUSTED", "Rate limit exceeded.", "busy"),
        (429, "RESOURCE_EXHAUSTED", "Billing account is not active.", "billing"),
        (503, "UNAVAILABLE", "The service is currently unavailable.", "busy"),
    ]

    for http_status, error_code, error_message, expected_folio_code in cases:
        stub_server.set_faults(
            provider="gemini",
            http_status=http_status,
            error_code=error_code,
            error_message=error_message,
        )
        result = await client.stream_ask(
            book.slug,
            f"Trigger provider error {http_status} ({expected_folio_code})",
            position=pos,
        )
        assert result.status_code == 200
        assert result.malformed_lines == ()
        assert result.error_code == expected_folio_code, (
            f"For HTTP {http_status} ({error_message!r}), expected {expected_folio_code!r}, "
            f"got events={result.events!r}"
        )
        assert gemini_key not in result.raw_body, "Raw Gemini API key leaked in response body"
        for header_name, header_val in result.headers.items():
            assert gemini_key not in header_val, (
                f"Raw Gemini API key leaked in response header {header_name!r}"
            )


@pytest.mark.asyncio
async def test_ask_hourly_quota_returns_429_with_retry_at(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies Folio's 60/hour per-account Ask quota returns HTTP 429 with retryAt cleanly."""
    stub_server.reset_faults()
    gemini_key = f"{GEMINI_VALID_PREFIX}-quota-check-0004"
    session, book, client = _provision_reader(folio_env, prefix="quota", gemini_key=gemini_key)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            """
            insert into audit_events (user_id, event, detail, at)
            select %s, 'book.asked', '{"seeded": true}'::jsonb, now() - interval '1 minute'
            from generate_series(1, 59)
            """,
            (session.user_id,),
        )

    sixtieth = await client.stream_ask(book.slug, "60th request should still succeed", position=pos)
    assert sixtieth.status_code == 200
    assert sixtieth.stop_reason == "end_turn"

    sixty_first = await client.stream_ask(book.slug, "61st request must hit hourly quota", position=pos)
    assert sixty_first.status_code == 429
    payload = json.loads(sixty_first.raw_body)
    assert payload["error"] == "limit"
    retry_at = datetime.fromisoformat(payload["retryAt"].replace("Z", "+00:00"))
    assert retry_at > datetime.now(tz=UTC)


@pytest.mark.asyncio
async def test_client_abort_cancels_upstream_stream_cleanly(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Aborts a slow Ask request and checks cancelled Gemini metric increment."""
    gemini_key = f"{GEMINI_VALID_PREFIX}-abort-check-0005"
    _, book, client = _provision_reader(folio_env, prefix="abort", gemini_key=gemini_key)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    metric_labels = {"provider": "gemini", "outcome": "cancelled"}
    before_cancelled = folio_env.metric_counter("folio_ai_requests_total", metric_labels)

    stub_server.set_faults(provider="gemini", ttft_delay_ms=10_000, chunk_delay_ms=200)
    aborted_result = await client.stream_ask(
        book.slug,
        "Start a slow response that the client will cancel",
        position=pos,
        abort_after_ms=250,
    )
    assert aborted_result.aborted is True

    deadline = time.monotonic() + 5.0
    after_cancelled = before_cancelled
    while time.monotonic() < deadline:
        after_cancelled = folio_env.metric_counter("folio_ai_requests_total", metric_labels)
        if after_cancelled >= before_cancelled + 1.0:
            break
        await asyncio.sleep(0.1)

    assert after_cancelled >= before_cancelled + 1.0, (
        f"Expected folio_ai_requests_total{metric_labels} to increment "
        f"(before={before_cancelled}, after={after_cancelled})"
    )

    stub_server.reset_faults()
    follow_up = await client.stream_ask(book.slug, "Confirm server remains healthy after abort", position=pos)
    assert follow_up.status_code == 200
    assert follow_up.stop_reason == "end_turn"


def test_stats_and_signoff_invariants(tmp_path: Path) -> None:
    """Pure unit test proving exact mathematical invariants of stats.py, metrics.py, and signoff.py."""
    # pass@k invariants
    assert pass_at_k(10, 0, 1) == 0.0
    assert pass_at_k(10, 10, 5) == 1.0
    assert math.isclose(pass_at_k(10, 3, 1), 0.3, rel_tol=1e-12)
    expected_pass_at_2 = 1.0 - (math.comb(7, 2) / math.comb(10, 2))
    assert math.isclose(pass_at_k(10, 3, 2), expected_pass_at_2, rel_tol=1e-12)
    assert pass_at_k(10, 3, 1) < pass_at_k(10, 3, 2) < pass_at_k(10, 3, 5)

    # pass^k invariants
    assert pass_pow_k(10, 0, 3) == 0.0
    assert pass_pow_k(10, 10, 5) == 1.0
    assert math.isclose(pass_pow_k(10, 8, 3), 0.8**3, rel_tol=1e-12)
    for n, c, k in [(10, 5, 1), (10, 5, 3), (8, 6, 4), (5, 2, 2)]:
        assert pass_pow_k(n, c, k) <= pass_at_k(n, c, k) + 1e-12

    # Wilson CI invariants
    low_small, high_small = wilson_ci(5, 10)
    low_large, high_large = wilson_ci(500, 1000)
    assert 0.0 <= low_small < 0.5 < high_small <= 1.0
    assert math.isclose(low_small + high_small, 1.0, abs_tol=1e-12)
    assert (high_large - low_large) < (high_small - low_small)
    assert wilson_ci(0, 20)[0] == 0.0
    assert wilson_ci(20, 20)[1] == 1.0

    # Cohen's kappa and agreement_rate invariants
    a = ["pass", "pass", "fail", "fail", "pass", "fail"]
    b = ["pass", "pass", "fail", "fail", "pass", "fail"]
    assert agreement_rate(a, b) == 1.0
    assert math.isclose(cohens_kappa(a, b), 1.0, abs_tol=1e-12)
    c_a = ["y", "y", "n", "n"]
    c_b = ["y", "n", "y", "n"]
    assert math.isclose(agreement_rate(c_a, c_b), 0.5, abs_tol=1e-12)
    assert math.isclose(cohens_kappa(c_a, c_b), 0.0, abs_tol=1e-12)
    assert math.isclose(cohens_kappa(c_a, c_b), cohens_kappa(c_b, c_a), abs_tol=1e-12)

    # BudgetGuard invariants
    stub_guard = BudgetGuard(live_mode=False, max_requests=1, max_cost_usd=0.01)
    stub_guard.record_call(0.50)
    stub_guard.record_call(0.50)
    assert stub_guard.requests_made == 2

    live_guard = BudgetGuard(live_mode=True, max_requests=2, max_cost_usd=0.05)
    live_guard.record_call(0.02)
    live_guard.record_call(0.02)
    with pytest.raises(BudgetExceededError):
        live_guard.record_call(0.001)

    cost_guard = BudgetGuard(live_mode=True, max_requests=10, max_cost_usd=0.05)
    with pytest.raises(BudgetExceededError):
        cost_guard.record_call(0.06)

    # Sign-off invariants: SKIPPED must NEVER be counted as COVERED/PASSED
    records = [
        CheckRecord(nodeid="suites/01::test_a", outcome="covered", duration_s=0.2),
        CheckRecord(nodeid="suites/01::test_b", outcome="skipped", reason="--live omitted"),
        CheckRecord(nodeid="suites/01::test_c", outcome="waived", reason="accepted risk"),
    ]
    summary = build_signoff_summary(records, git_sha="deadbeef1234", mode="deterministic")
    assert summary.passed_count == 1
    assert len(summary.covered) == 1
    assert len(summary.skipped) == 1
    assert len(summary.waived) == 1
    assert summary.total_count == 3
    assert summary.verdict == "PASS_WITH_SKIPS"

    rendered = render_signoff_markdown(summary)
    assert "`deadbeef1234`" in rendered
    assert "## COVERED" in rendered
    assert "## SKIPPED" in rendered
    assert "## WAIVED" in rendered
    assert "| COVERED (passed) | 1 |" in rendered
    assert "| SKIPPED (not counted as passed) | 1 |" in rendered

    blocked = build_signoff_summary(
        [*records, CheckRecord(nodeid="suites/01::test_fail", outcome="failed", reason="boom")],
        git_sha="deadbeef1234",
        mode="deterministic",
    )
    assert blocked.verdict == "BLOCKED"
    assert blocked.passed_count == 1

    out_path = write_signoff_report(summary, tmp_path / "signoff.md")
    assert out_path.exists()
    assert "## SKIPPED" in out_path.read_text(encoding="utf-8")
