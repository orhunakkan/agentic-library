"""Suite 08: Self-contained Playwright Chromium AI verification & false-pass audit suite."""

from __future__ import annotations

import json
import re
import uuid

import pytest
from playwright.sync_api import Locator, Page, expect

from harness.env import DEFAULT_FIXTURE_EPUB, FolioEnv
from harness.stub_server import ANTHROPIC_VALID_PREFIX, StubServerHandle

pytestmark = [pytest.mark.deterministic, pytest.mark.browser]

_MIXED_QUIZ_TEXT = """QUESTION: Who begins their watch at the start of Field Notes?
A) Lighthouse keepers begin here
B) A cargo crew departs the bay
C) A storm closes the harbor
D) The surveyor retires early
ANSWER: A
WHY: Chapter 1 opens with lighthouse keepers beginning here.

BLANK: Chapter 2 opens as ____ arrive.
ANSWERS: second thoughts | thoughts
WHY: Chapter 2 begins with second thoughts arriving.

QUESTION: What is the title of the second chapter in Field Notes?
A) Second Thoughts
B) Final Words
C) A Short Interlude
D) Deep Water
ANSWER: A
WHY: The second chapter is titled Second Thoughts.

BLANK: Chapter 1 introduces the ____ keepers.
ANSWERS: lighthouse
WHY: Lighthouse keepers begin here in Chapter 1.

SHORT: Why does Chapter 2 revisit the opening watch?
EXPECTED: It reflects on what began in Chapter 1 with second thoughts.
POINTS: Reflects on Chapter 1 | Introduces second thoughts
WHY: Second thoughts arrive right after Getting Started."""


def _wait_for_hydrated(page: Page) -> None:
    page.wait_for_function("() => document.documentElement.dataset.hydrated === 'true'", timeout=15_000)


def _sign_in_fresh_user(page: Page, folio_env: FolioEnv, prefix: str) -> str:
    user = folio_env.seed_user(f"{prefix}_{uuid.uuid4().hex[:8]}")
    page.goto(f"{folio_env.app_origin}/login")
    page.get_by_label("Username").fill(user.username)
    page.get_by_label("Password").fill(user.password)
    page.get_by_role("button", name="Sign in", exact=True).click()
    expect(page).not_to_have_url(re.compile(r"/login(?:[?#]|$)"), timeout=15_000)
    return user.username


def _import_and_open_field_notes(page: Page, folio_env: FolioEnv) -> str:
    page.goto(f"{folio_env.app_origin}/account/books")
    page.get_by_label("Choose book files").set_input_files(str(DEFAULT_FIXTURE_EPUB))
    save_button = page.get_by_role("button", name="Save to my shelf")
    expect(save_button).to_be_enabled(timeout=15_000)
    save_button.click()
    expect(page.get_by_text("Book imported. It’s on your shelf.")).to_be_visible(timeout=15_000)

    page.get_by_role("link", name="Start reading").click()
    expect(page.get_by_role("heading", level=1, name="Getting Started")).to_be_visible(timeout=15_000)
    return page.url


def _save_anthropic_key(page: Page, folio_env: FolioEnv, api_key: str, *, replace: bool = False) -> None:
    page.goto(f"{folio_env.app_origin}/account/api-keys")
    expect(page).to_have_url(re.compile(r"/account/api-keys"), timeout=15_000)
    section = page.get_by_role("region", name="Anthropic")
    if replace:
        section.get_by_text("Replace").click()
        page.get_by_label("New Anthropic API key").fill(api_key)
    else:
        page.get_by_label("Anthropic API key").fill(api_key)
    section.get_by_role("button", name="Save", exact=True).click()
    expect(section.get_by_text("Key saved.", exact=True)).to_be_visible(timeout=15_000)


def _open_ask_panel(page: Page) -> Locator:
    _wait_for_hydrated(page)
    ask_button = page.get_by_role("button", name="Ask", exact=True)
    expect(ask_button).to_be_visible(timeout=15_000)
    if ask_button.get_attribute("aria-expanded") != "true":
        ask_button.click()
    ask_panel = page.get_by_role("complementary", name="Ask this book")
    expect(ask_panel).to_be_visible(timeout=15_000)
    return ask_panel


def verify_ask_answer_spec(
    ask_panel: Locator,
    *,
    expected_substring: str,
    require_citation: bool = False,
    timeout_ms: int = 10_000,
) -> None:
    """Spec-driven browser contract: requires visible answer text, zero alerts, optional citation."""
    alert = ask_panel.get_by_role("alert")
    if alert.count() > 0 and alert.first.is_visible():
        raise AssertionError(
            f"Ask panel rendered an error alert instead of a grounded answer: {alert.first.inner_text()!r}"
        )

    expected_locator = ask_panel.get_by_text(expected_substring)
    try:
        expect(expected_locator.first).to_be_visible(timeout=timeout_ms)
    except AssertionError as exc:
        panel_text = ask_panel.inner_text().strip()
        if alert.count() > 0 and alert.first.is_visible():
            raise AssertionError(
                f"Ask panel rendered an error alert instead of expected answer: {alert.first.inner_text()!r}"
            ) from exc
        raise AssertionError(
            f"Expected streamed Ask answer containing {expected_substring!r} was not rendered; "
            f"panel text={panel_text!r}"
        ) from exc

    if require_citation:
        citation = ask_panel.get_by_role("link", name=re.compile(r"^Source:"))
        try:
            expect(citation.first).to_be_visible(timeout=timeout_ms)
        except AssertionError as exc:
            raise AssertionError(
                "Expected at least one clickable 'Source:' citation link in Ask panel"
            ) from exc


def test_ask_panel_streams_answer_and_navigates_citation(
    page: Page,
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Signs in, imports field-notes.epub, streams Ask answer, and navigates via citation to Final Words."""
    stub_server.reset_faults()
    _sign_in_fresh_user(page, folio_env, "br_ask")
    first_page_url = _import_and_open_field_notes(page, folio_env)
    _save_anthropic_key(page, folio_env, f"{ANTHROPIC_VALID_PREFIX}-browser-ask-0001")

    expected_answer = "Field Notes concludes with the final chapter notes."
    stub_server.set_faults(provider="anthropic", custom_text=expected_answer)

    page.goto(first_page_url)
    expect(page.get_by_role("heading", level=1, name="Getting Started")).to_be_visible(timeout=15_000)

    ask_panel = _open_ask_panel(page)
    whole_book_switch = ask_panel.get_by_role("switch", name="Use the whole book")
    expect(whole_book_switch).not_to_be_checked()
    whole_book_switch.click()
    expect(whole_book_switch).to_be_checked()

    ask_panel.get_by_role("textbox", name="Your question about this book").fill(
        "What concludes Field Notes?"
    )
    ask_panel.get_by_role("button", name="Send question").click()

    verify_ask_answer_spec(ask_panel, expected_substring=expected_answer, require_citation=True)

    citation_link = ask_panel.get_by_role("link", name=re.compile(r"^Source:")).first
    citation_link.click()
    expect(page).to_have_url(re.compile(r"/final-words(?:[?#]|$)"), timeout=15_000)
    expect(page.get_by_role("heading", level=1, name="Final Words")).to_be_visible(timeout=15_000)


def test_mixed_quiz_ui_grades_all_three_question_types(
    page: Page,
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Triggers Quiz Me, grades choice/blank/short questions, and verifies score persists on reload."""
    stub_server.reset_faults()
    _sign_in_fresh_user(page, folio_env, "br_quiz")
    reader_url = _import_and_open_field_notes(page, folio_env)
    _save_anthropic_key(page, folio_env, f"{ANTHROPIC_VALID_PREFIX}-browser-quiz-0001")

    stub_server.set_faults(
        provider="anthropic",
        response_queue=[
            {"custom_text": _MIXED_QUIZ_TEXT},
            {
                "custom_text": json.dumps(
                    {
                        "right": True,
                        "feedback": "Grounded explanation tying Chapter 2 back to Chapter 1.",
                    }
                )
            },
        ],
    )

    page.goto(reader_url)
    page.get_by_role("navigation", name="Page navigation").get_by_role(
        "link", name="Second Thoughts"
    ).click()
    expect(page.get_by_role("heading", level=1, name="Second Thoughts")).to_be_visible(timeout=15_000)

    ask_panel = _open_ask_panel(page)
    ask_panel.get_by_role("button", name=re.compile(r"Quiz me")).click()

    # 1. Choice (right)
    q1 = ask_panel.get_by_role("group", name=re.compile(r"1\. Who begins their watch"))
    expect(q1).to_be_visible(timeout=15_000)
    q1.get_by_role("button", name=re.compile(r"Lighthouse keepers begin here")).click()
    expect(q1.get_by_text("Right answer", exact=True)).to_be_visible()

    # 2. Blank (right)
    q2 = ask_panel.get_by_role("group", name=re.compile(r"2\. Chapter 2 opens"))
    q2.get_by_role("textbox", name="Your answer").fill("second thoughts")
    q2.get_by_role("button", name="Check", exact=True).click()
    expect(q2.get_by_text("Right.", exact=True)).to_be_visible()

    # 3. Choice (intentionally wrong to verify mixed right/wrong grading)
    q3 = ask_panel.get_by_role("group", name=re.compile(r"3\. What is the title"))
    q3.get_by_role("button", name=re.compile(r"Final Words")).click()
    expect(q3.get_by_text("Your answer", exact=True)).to_be_visible()
    expect(q3.get_by_text("Right answer", exact=True)).to_be_visible()

    # 4. Blank (right)
    q4 = ask_panel.get_by_role("group", name=re.compile(r"4\. Chapter 1 introduces"))
    q4.get_by_role("textbox", name="Your answer").fill("lighthouse")
    q4.get_by_role("button", name="Check", exact=True).click()
    expect(q4.get_by_text("Right.", exact=True)).to_be_visible()

    # 5. Short answer (model-graded via /account/quizzes/$book)
    q5 = ask_panel.get_by_role("group", name=re.compile(r"5\. Why does Chapter 2 revisit"))
    q5.get_by_role("textbox", name="Your answer").fill(
        "It reflects on the opening lighthouse watch with second thoughts."
    )
    q5.get_by_role("button", name="Check", exact=True).click()
    expect(q5.get_by_text("Grounded explanation tying Chapter 2 back to Chapter 1.")).to_be_visible(
        timeout=15_000
    )

    expect(ask_panel.get_by_text("You got 4 of 5 right.")).to_be_visible(timeout=15_000)
    expect(ask_panel.get_by_text("Saved to your quiz results.")).to_be_visible(timeout=15_000)

    # Reload and verify the graded score persists across reload.
    page.reload()
    expect(page.get_by_role("heading", level=1, name="Second Thoughts")).to_be_visible(timeout=15_000)
    reloaded_panel = _open_ask_panel(page)
    expect(reloaded_panel.get_by_text("You got 4 of 5 right.")).to_be_visible(timeout=15_000)


def test_provider_rate_limit_and_rejected_key_alerts_without_key_leak(
    page: Page,
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies accessible role='alert' feedback on 429 & 401 and asserts raw API keys never leak."""
    stub_server.reset_faults()
    _sign_in_fresh_user(page, folio_env, "br_err")
    reader_url = _import_and_open_field_notes(page, folio_env)

    # 1. Rate-limit (429) with echo_api_key_in_error=True on the stub.
    rate_limit_key = f"{ANTHROPIC_VALID_PREFIX}-browser-limit-9988"
    _save_anthropic_key(page, folio_env, rate_limit_key)
    stub_server.set_faults(
        provider="anthropic",
        http_status=429,
        error_code="rate_limit_error",
        error_message="Rate limit exceeded",
        echo_api_key_in_error=True,
    )

    page.goto(reader_url)
    expect(page.get_by_role("heading", level=1, name="Getting Started")).to_be_visible(timeout=15_000)
    ask_panel = _open_ask_panel(page)
    ask_panel.get_by_role("textbox", name="Your question about this book").fill("Trigger 429")
    ask_panel.get_by_role("button", name="Send question").click()

    rate_alert = ask_panel.get_by_role("alert")
    expect(rate_alert).to_be_visible(timeout=15_000)
    expect(rate_alert).to_contain_text("Anthropic is busy. Try again in a moment.")
    expect(rate_alert.get_by_role("button", name="Retry")).to_be_visible()
    assert rate_limit_key not in page.content()

    # 2. Rejected key (401) with echo_api_key_in_error=True on the stub.
    stub_server.reset_faults()
    rejected_key = f"{ANTHROPIC_VALID_PREFIX}-browser-reject-7766"
    _save_anthropic_key(page, folio_env, rejected_key, replace=True)
    stub_server.set_faults(
        provider="anthropic",
        http_status=401,
        error_code="authentication_error",
        error_message="Invalid API key",
        echo_api_key_in_error=True,
    )

    page.goto(reader_url)
    expect(page.get_by_role("heading", level=1, name="Getting Started")).to_be_visible(timeout=15_000)
    rejected_panel = _open_ask_panel(page)
    rejected_panel.get_by_role("textbox", name="Your question about this book").fill("Trigger 401")
    rejected_panel.get_by_role("button", name="Send question").click()

    rejected_alert = rejected_panel.get_by_role("alert")
    expect(rejected_alert).to_be_visible(timeout=15_000)
    expect(rejected_alert).to_contain_text("Anthropic rejected your API key. Update it on the API keys page.")
    expect(rejected_alert.get_by_role("link", name="API keys")).to_be_visible()
    assert rejected_key not in page.content()


def test_false_pass_audit_demonstration(
    page: Page,
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Proves spec-driven browser assertions fail deterministically on broken (empty/error) stub streams."""
    stub_server.reset_faults()
    _sign_in_fresh_user(page, folio_env, "br_audit")
    reader_url = _import_and_open_field_notes(page, folio_env)
    _save_anthropic_key(page, folio_env, f"{ANTHROPIC_VALID_PREFIX}-browser-audit-0001")

    # Mode 1: Controlled empty stream (HTTP 200 SSE with zero text).
    # A weak "page didn't crash" test would falsely pass; verify_ask_answer_spec must fail deterministically.
    stub_server.set_faults(provider="anthropic", empty_stream=True)
    page.goto(reader_url)
    expect(page.get_by_role("heading", level=1, name="Getting Started")).to_be_visible(timeout=15_000)
    ask_panel = _open_ask_panel(page)
    ask_panel.get_by_role("textbox", name="Your question about this book").fill(
        "What opens Chapter 1?"
    )
    ask_panel.get_by_role("button", name="Send question").click()

    # Wait until the Send button returns to idle (stream finished), then run the spec assertion.
    expect(ask_panel.get_by_role("button", name="Send question")).to_be_visible(timeout=15_000)
    with pytest.raises(AssertionError, match="was not rendered"):
        verify_ask_answer_spec(
            ask_panel,
            expected_substring="lighthouse keepers",
            require_citation=True,
            timeout_ms=1_500,
        )

    # Mode 2: Controlled provider error (HTTP 500 -> accessible role='alert').
    stub_server.reset_faults()
    stub_server.set_faults(
        provider="anthropic",
        http_status=500,
        error_code="api_error",
        error_message="Injected broken backend failure",
    )
    ask_panel.get_by_role("textbox", name="Your question about this book").fill(
        "Retry on broken backend"
    )
    ask_panel.get_by_role("button", name="Send question").click()
    expect(ask_panel.get_by_role("alert")).to_be_visible(timeout=15_000)

    with pytest.raises(AssertionError, match="rendered an error alert"):
        verify_ask_answer_spec(
            ask_panel,
            expected_substring="lighthouse keepers",
            require_citation=True,
            timeout_ms=1_500,
        )
