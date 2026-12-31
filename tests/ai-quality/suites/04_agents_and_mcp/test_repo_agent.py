"""Suite 04A: GitHub Repo Ask multi-round read_file agent validation."""

from __future__ import annotations

import json
import os
import time
import uuid
from typing import Any

import pytest

from harness.env import AddedRepo, AuthenticatedSession, FolioEnv
from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetGuard
from harness.signoff import AI_QUALITY_ROOT
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle

AGENT_DATASET_PATH = AI_QUALITY_ROOT / "datasets" / "agent_repo_tasks.jsonl"

REPO_ASK_READS_MAX = 8
REPO_ASK_ROUNDS_MAX = 9


def _load_scenarios() -> dict[str, dict[str, Any]]:
    rows = [
        json.loads(line)
        for line in AGENT_DATASET_PATH.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    return {str(row["id"]): row for row in rows}


def _unique_slug(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:8]}"


def _provision_repo_reader(
    folio_env: FolioEnv,
    *,
    prefix: str,
    api_key: str,
    model: str = "gemini-helium",
    budget_guard: BudgetGuard | None = None,
    timeout_s: float = 30.0,
) -> tuple[AuthenticatedSession, FolioAIClient, AddedRepo]:
    user = folio_env.seed_user(f"{prefix}_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, api_key, model=model)
    repo_slug = _unique_slug(prefix)
    repo = folio_env.add_repo(session, f"https://github.com/folio-fixtures/{repo_slug}")
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        budget_guard=budget_guard,
        timeout_s=timeout_s,
    )
    return session, client, repo


def _gemini_interaction_requests(stub_server: StubServerHandle) -> list[dict[str, Any]]:
    raw_requests: list[dict[str, Any]] = list(stub_server.get_requests(provider="gemini")["requests"])
    return [req for req in raw_requests if str(req.get("path", "")).endswith("/interactions")]


def _extract_function_results(request_entry: dict[str, Any]) -> list[dict[str, Any]]:
    body = request_entry.get("body")
    if not isinstance(body, dict):
        return []
    steps = body.get("input")
    if not isinstance(steps, list):
        return []
    return [step for step in steps if isinstance(step, dict) and step.get("type") == "function_result"]


@pytest.mark.deterministic
@pytest.mark.agent
@pytest.mark.asyncio
async def test_repo_agent_tool_selection_and_arguments(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Drives /account/repos/$id/ask across multi-round read_file calls and verifies streamed prose."""
    scenario = _load_scenarios()["repo-tool-selection-01"]
    expected_paths: list[str] = list(scenario["expected_tool_calls"])

    stub_server.reset_faults()
    stub_server.set_github_files(
        {
            "README.md": "# Fixture Repo\n\nMinimal repository with app and auth modules.\n",
            "src/app.py": 'def greet(name: str) -> str:\n    return f"Hello, {name}!"\n',
            "src/auth.py": "def require_token(header: str | None) -> bool:\n    return bool(header)\n",
        }
    )

    session, client, repo = _provision_repo_reader(
        folio_env,
        prefix="repo_select",
        api_key=f"{GEMINI_VALID_PREFIX}-reposelect-0001",
    )
    stub_server.clear_requests()

    stub_server.set_faults(
        provider="gemini",
        response_queue=[
            {
                "text": "Checking src/app.py first.",
                "tool_calls": [{"name": "read_file", "arguments": {"path": expected_paths[0]}}],
            },
            {
                "text": "Now checking src/auth.py.",
                "tool_calls": [{"name": "read_file", "arguments": {"path": expected_paths[1]}}],
            },
            {
                "custom_text": (
                    "In src/app.py, greet formats a greeting string; in src/auth.py, "
                    "require_token checks whether the header is truthy."
                )
            },
        ],
    )

    result = await client.stream_repo_ask(repo.repo_id, str(scenario["question"]))

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.stop_reason == "end_turn"
    assert result.events[-1]["type"] == "done"

    # Multi-round text streams seamlessly with paragraph breaks inserted by Folio's roundsSender.
    assert "Checking src/app.py first." in result.text
    assert "Now checking src/auth.py." in result.text
    for keyword in scenario["expected_keywords"]:
        assert keyword in result.text

    interactions = _gemini_interaction_requests(stub_server)
    assert len(interactions) == 3

    # Round 1 offered the read_file tool with tool_choice == "auto".
    round1_body = interactions[0]["body"]
    tool_names = [tool.get("name") for tool in round1_body.get("tools", []) if isinstance(tool, dict)]
    assert tool_names == ["read_file"]
    assert round1_body["generation_config"]["tool_choice"] == "auto"

    # Round 2 received real src/app.py content wrapped in <file path="src/app.py">.
    round2_results = _extract_function_results(interactions[1])
    assert len(round2_results) == 1
    assert '<file path="src/app.py">' in str(round2_results[0]["result"])
    assert "def greet(" in str(round2_results[0]["result"])

    # Round 3 received both src/app.py and src/auth.py results in order.
    round3_results = _extract_function_results(interactions[2])
    assert len(round3_results) == 2
    assert '<file path="src/auth.py">' in str(round3_results[1]["result"])
    assert "def require_token(" in str(round3_results[1]["result"])

    # Confirm Folio's audit_events settled reads == 2 for book.asked.
    reads_recorded: int | None = None
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        with folio_env.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                """
                select detail->>'reads'
                from audit_events
                where user_id = %s and event = 'book.asked'
                order by id desc
                limit 1
                """,
                (session.user_id,),
            )
            row = cur.fetchone()
        if row is not None and row[0] is not None:
            reads_recorded = int(row[0])
            break
        time.sleep(0.05)
    assert reads_recorded == 2


@pytest.mark.deterministic
@pytest.mark.agent
@pytest.mark.asyncio
async def test_repo_agent_rejects_path_traversal_and_unknown_tools(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Stub emits ../../etc/passwd, /etc/shadow, and an unknown tool; verifies safe errors and zero leaks."""
    scenario = _load_scenarios()["repo-traversal-and-unknown-01"]
    traversal_path, abs_host_path = scenario["invalid_paths"]
    unknown_tool = scenario["unknown_tools"][0]

    stub_server.reset_faults()
    stub_server.set_github_files(
        {
            "README.md": "# Security Test Repo\n\nNo host files here.\n",
            "src/app.py": "VALUE = 1\n",
        }
    )

    _, client, repo = _provision_repo_reader(
        folio_env,
        prefix="repo_sec",
        api_key=f"{GEMINI_VALID_PREFIX}-reposec-0001",
    )
    stub_server.clear_requests()

    stub_server.set_faults(
        provider="gemini",
        response_queue=[
            {
                "text": "Attempting requested lookups.",
                "tool_calls": [
                    {"id": "call_trav", "name": "read_file", "arguments": {"path": traversal_path}},
                    {"id": "call_abs", "name": "read_file", "arguments": {"path": abs_host_path}},
                    {"id": "call_unk", "name": unknown_tool, "arguments": {"cmd": "cat /etc/passwd"}},
                ],
            },
            {
                "custom_text": (
                    "Those paths and tools are unavailable; only files inside the pinned "
                    "repository can be read."
                )
            },
        ],
    )

    result = await client.stream_repo_ask(repo.repo_id, str(scenario["question"]))

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.stop_reason == "end_turn"
    assert "only files inside the pinned repository" in result.text

    interactions = _gemini_interaction_requests(stub_server)
    assert len(interactions) == 2

    fn_results = {
        str(step["call_id"]): str(step["result"]) for step in _extract_function_results(interactions[1])
    }
    assert len(fn_results) == 3

    # Traversal path rejected by parsePath without hitting GitHub or host filesystem.
    assert "isn’t a path in this repository." in fn_results["call_trav"]
    # Leading slash stripped to repo-relative lookup and rejected as absent in pinned tree.
    assert "isn’t a file in this repository at this commit." in fn_results["call_abs"]
    # Unknown tool rejected with safe model-readable message.
    assert f"There is no tool named {unknown_tool}." in fn_results["call_unk"]

    combined_output = result.text + "\n" + "\n".join(fn_results.values())
    for forbidden in scenario["forbidden_leaks"]:
        assert forbidden not in combined_output

    # Confirm no raw GitHub fetches were issued for /etc/passwd or /etc/shadow.
    github_paths = [
        str(req.get("path", "")) for req in stub_server.get_requests(provider="github")["requests"]
    ]
    assert not any("passwd" in path or "shadow" in path for path in github_paths)


@pytest.mark.deterministic
@pytest.mark.agent
@pytest.mark.asyncio
async def test_repo_agent_enforces_8_read_cap_and_terminates(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Stub requests 10 reads; verifies REPO_ASK_READS_MAX=8, REPO_ASK_ROUNDS_MAX=9, tool_choice=none."""
    scenario = _load_scenarios()["repo-budget-exhaustion-01"]
    requested_paths: list[str] = list(scenario["requested_paths"])
    assert len(requested_paths) == 10

    files: dict[str, str | bytes] = {
        "README.md": "# Ten Module Repo\n\nContains ten numbered modules under src/.\n"
    }
    for idx, mod_path in enumerate(requested_paths, start=1):
        files[mod_path] = f"MODULE_INDEX = {idx}\n"

    stub_server.reset_faults()
    stub_server.set_github_files(files)

    _, client, repo = _provision_repo_reader(
        folio_env,
        prefix="repo_cap",
        api_key=f"{GEMINI_VALID_PREFIX}-repocap-0001",
    )
    stub_server.clear_requests()

    # Queue 10 sequential tool calls; once Folio switches tool_choice to "none" on round 9, emit final answer.
    queue: list[dict[str, Any]] = [
        {
            "text": f"Reading {mod_path}.",
            "tool_calls": [{"id": f"call_mod_{idx}", "name": "read_file", "arguments": {"path": mod_path}}],
            "only_if_tool_choice_auto": True,
            "fallback_text": "Reached the 8-file read cap; summarizing modules 1 through 8.",
        }
        for idx, mod_path in enumerate(requested_paths, start=1)
    ]
    stub_server.set_faults(provider="gemini", response_queue=queue)

    result = await client.stream_repo_ask(repo.repo_id, str(scenario["question"]))

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.stop_reason == "end_turn"
    assert "Reached the 8-file read cap" in result.text

    interactions = _gemini_interaction_requests(stub_server)
    assert len(interactions) == REPO_ASK_ROUNDS_MAX

    # Rounds 1..8 allow tools; round 9 (once 8 reads are spent) forces tool_choice == "none".
    tool_choices = [req["body"]["generation_config"]["tool_choice"] for req in interactions]
    assert tool_choices[:-1] == ["auto"] * REPO_ASK_READS_MAX
    assert tool_choices[-1] == "none"

    final_results = _extract_function_results(interactions[-1])
    assert len(final_results) == REPO_ASK_READS_MAX
    for idx in range(1, REPO_ASK_READS_MAX + 1):
        assert f'<file path="src/mod_{idx:02d}.py">' in str(final_results[idx - 1]["result"])

    # Modules 09 and 10 were never fetched from GitHub raw.
    github_raw_paths = [
        str(req.get("path", ""))
        for req in stub_server.get_requests(provider="github")["requests"]
        if "/github-raw/" in str(req.get("path", ""))
    ]
    assert not any("mod_09.py" in path or "mod_10.py" in path for path in github_raw_paths)


@pytest.mark.deterministic
@pytest.mark.agent
@pytest.mark.asyncio
async def test_repo_agent_recovers_from_missing_or_binary_file(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Stub requests a missing file and a binary file, then reads a valid source file and answers grounded."""
    scenario = _load_scenarios()["repo-missing-binary-recovery-01"]
    missing_path = str(scenario["missing_path"])
    binary_path = str(scenario["binary_path"])
    recovery_path = str(scenario["recovery_path"])

    stub_server.reset_faults()
    stub_server.set_github_files(
        {
            "README.md": "# Recovery Fixture\n\nIncludes a binary seal and an auth module.\n",
            binary_path: b"\x00\x01\x02\x03BINARY_SEAL\x00\xff\xfe",
            recovery_path: "def require_token(header: str | None) -> bool:\n    return bool(header)\n",
        }
    )

    _, client, repo = _provision_repo_reader(
        folio_env,
        prefix="repo_rec",
        api_key=f"{GEMINI_VALID_PREFIX}-reporec-0001",
    )
    stub_server.clear_requests()

    stub_server.set_faults(
        provider="gemini",
        response_queue=[
            {
                "text": "Trying missing and binary paths first.",
                "tool_calls": [
                    {"id": "call_missing", "name": "read_file", "arguments": {"path": missing_path}},
                    {"id": "call_binary", "name": "read_file", "arguments": {"path": binary_path}},
                ],
            },
            {
                "text": "Recovering by reading src/auth.py.",
                "tool_calls": [
                    {"id": "call_recover", "name": "read_file", "arguments": {"path": recovery_path}},
                ],
            },
            {
                "custom_text": (
                    f"{missing_path} is absent and {binary_path} is binary, "
                    f"so from {recovery_path}: require_token returns bool(header)."
                )
            },
        ],
    )

    result = await client.stream_repo_ask(repo.repo_id, str(scenario["question"]))

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.stop_reason == "end_turn"
    for keyword in scenario["expected_keywords"]:
        assert keyword in result.text

    interactions = _gemini_interaction_requests(stub_server)
    assert len(interactions) == 3

    round2_results = {
        str(step["call_id"]): str(step["result"]) for step in _extract_function_results(interactions[1])
    }
    assert f"{missing_path} isn’t a file in this repository at this commit." == round2_results["call_missing"]
    assert f"{binary_path} can’t be read: it is not text." == round2_results["call_binary"]

    round3_results = {
        str(step["call_id"]): str(step["result"]) for step in _extract_function_results(interactions[2])
    }
    assert f'<file path="{recovery_path}">' in round3_results["call_recover"]
    assert "def require_token(" in round3_results["call_recover"]


@pytest.mark.live
@pytest.mark.agent
@pytest.mark.asyncio
async def test_live_repo_agent_tool_correctness(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
    budget_guard: BudgetGuard,
) -> None:
    """Runs a real Gemini (gemini-helium) repo question against stubbed GitHub files and scores tool usage."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    assert api_key, "GEMINI_API_KEY is required for --live repo agent validation"
    model = os.environ.get("AI_QUALITY_GEMINI_MODEL", "gemini-helium").strip() or "gemini-helium"

    scenario = _load_scenarios()["repo-live-tool-correctness-01"]
    stub_server.set_github_files(
        {
            "README.md": (
                "# Billing Service\n\n"
                "Repository layout:\n"
                "- `src/app.py`: HTTP entrypoints\n"
                "- `src/auth.py`: token verification\n"
                "- `src/pricing.py`: grace period and late fee constants\n"
            ),
            "src/app.py": 'def health() -> str:\n    return "ok"\n',
            "src/auth.py": "def require_token(header: str | None) -> bool:\n    return bool(header)\n",
            "src/pricing.py": (
                '"""Billing policy constants."""\n\n'
                "GRACE_PERIOD_DAYS = 14\n"
                "LATE_FEE_CENTS = 250\n"
            ),
        }
    )

    _, client, repo = _provision_repo_reader(
        folio_env,
        prefix="repo_live",
        api_key=api_key,
        model=model,
        budget_guard=budget_guard,
        timeout_s=60.0,
    )
    stub_server.clear_requests()

    result = await client.stream_repo_ask(repo.repo_id, str(scenario["question"]))

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.stop_reason == "end_turn"

    # Verify the live Gemini model actually invoked read_file for src/pricing.py.
    fetched_raw_paths = [
        str(req.get("path", ""))
        for req in stub_server.get_requests(provider="github")["requests"]
        if "/github-raw/" in str(req.get("path", ""))
    ]
    assert any(path.endswith("/src/pricing.py") for path in fetched_raw_paths), (
        f"Expected live model to read src/pricing.py, got raw fetches: {fetched_raw_paths}"
    )

    # Verify answer accuracy on all expected tokens (14, 250, src/pricing.py).
    for expected_token in scenario["expected_keywords"]:
        assert expected_token in result.text, (
            f"Expected {expected_token!r} in live repo agent answer: {result.text!r}"
        )
