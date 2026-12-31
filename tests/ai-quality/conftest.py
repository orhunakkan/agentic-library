"""Root pytest configuration for tests/ai-quality."""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from harness.env import FolioEnv
from harness.metrics import BudgetGuard
from harness.signoff import AI_QUALITY_ROOT
from harness.stub_server import StubServerHandle
from harness.tracing import DEFAULT_TRACES_PATH, GenAITracer

pytest_plugins = ["harness.signoff"]

PLAYWRIGHT_TRACES_DIR = AI_QUALITY_ROOT / "reports" / "playwright-traces"
_TRACE_SLUG_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--live",
        action="store_true",
        default=False,
        help="Enable opt-in live Gemini API tests (requires GEMINI_API_KEY).",
    )


def pytest_runtest_setup(item: pytest.Item) -> None:
    if item.get_closest_marker("live") is not None:
        live_enabled = bool(item.config.getoption("--live"))
        if not live_enabled:
            pytest.skip("Skipped live test (pass --live with GEMINI_API_KEY to enable)")
        if not os.environ.get("GEMINI_API_KEY", "").strip():
            pytest.skip("Skipped live test (GEMINI_API_KEY is not set)")


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo[Any]) -> Iterator[None]:
    """Records per-phase test outcomes on the pytest item for failure-only Playwright trace saving."""
    del call
    outcome = yield
    report = outcome.get_result()
    setattr(item, f"_aiq_rep_{report.when}", report)


@pytest.fixture(scope="session")
def live_mode(request: pytest.FixtureRequest) -> bool:
    return bool(request.config.getoption("--live"))


@pytest.fixture(scope="session")
def budget_guard(live_mode: bool) -> BudgetGuard:
    return BudgetGuard.from_env(live_mode=live_mode)


@pytest.fixture(scope="session")
def genai_tracer(live_mode: bool) -> Iterator[GenAITracer]:
    tracer = GenAITracer(
        traces_path=DEFAULT_TRACES_PATH,
        mode="live" if live_mode else "deterministic",
        reset_file=True,
    )
    try:
        yield tracer
    finally:
        tracer.flush()
        tracer.shutdown()


@pytest.fixture(scope="session")
def stub_server() -> Iterator[StubServerHandle]:
    handle = StubServerHandle()
    handle.start()
    try:
        yield handle
    finally:
        handle.stop()


@pytest.fixture(scope="session")
def folio_env(stub_server: StubServerHandle, live_mode: bool) -> Iterator[FolioEnv]:
    env = FolioEnv(stub_server=stub_server, live_mode=live_mode)
    env.start()
    try:
        yield env
    finally:
        env.stop()


@pytest.fixture(autouse=True)
def _reset_stub_between_tests(request: pytest.FixtureRequest) -> Iterator[None]:
    """Resets fault-injection state and GitHub fixture files after any test that uses stub_server."""
    yield
    if "stub_server" in request.fixturenames:
        handle: StubServerHandle = request.getfixturevalue("stub_server")
        handle.reset_faults()
        handle.reset_github_files()


@pytest.fixture(autouse=True)
def _capture_playwright_trace_on_failure(request: pytest.FixtureRequest) -> Iterator[None]:
    """Captures Playwright traces to reports/playwright-traces/ whenever a browser test fails."""
    if "context" not in request.fixturenames:
        yield
        return

    context: Any = request.getfixturevalue("context")
    context.tracing.start(screenshots=True, snapshots=True, sources=True)
    yield

    rep_call = getattr(request.node, "_aiq_rep_call", None)
    rep_setup = getattr(request.node, "_aiq_rep_setup", None)
    failed = bool((rep_call and rep_call.failed) or (rep_setup and rep_setup.failed))
    if failed:
        PLAYWRIGHT_TRACES_DIR.mkdir(parents=True, exist_ok=True)
        slug = _TRACE_SLUG_RE.sub("_", request.node.nodeid).strip("_")[:120]
        trace_path: Path = PLAYWRIGHT_TRACES_DIR / f"{slug}.zip"
        context.tracing.stop(path=str(trace_path))
    else:
        context.tracing.stop()
