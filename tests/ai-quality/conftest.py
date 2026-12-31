"""Root pytest configuration for tests/ai-quality."""

from __future__ import annotations

import os
from collections.abc import Iterator

import pytest

from harness.env import FolioEnv
from harness.metrics import BudgetGuard
from harness.stub_server import StubServerHandle

pytest_plugins = ["harness.signoff"]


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


@pytest.fixture(scope="session")
def live_mode(request: pytest.FixtureRequest) -> bool:
    return bool(request.config.getoption("--live"))


@pytest.fixture(scope="session")
def budget_guard(live_mode: bool) -> BudgetGuard:
    return BudgetGuard.from_env(live_mode=live_mode)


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
    """Resets fault-injection state after any test that uses stub_server."""
    yield
    if "stub_server" in request.fixturenames:
        handle: StubServerHandle = request.getfixturevalue("stub_server")
        handle.reset_faults()
