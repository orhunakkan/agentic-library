"""Suite 03A: Structured output validation (mixed quiz, X-Ray merge/caps, junk handling, pre-judge gate)."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

import pytest

from harness.env import AuthenticatedSession, FolioEnv
from harness.folio_ai import FolioAIClient
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle
from harness.validators import (
    EXPECTED_MIXED_QUIZ_ORDER,
    XRAY_ALIASES_MAX,
    XRAY_NAME_MAX,
    XRAY_NOTE_MAX,
    evaluate_with_deterministic_gate,
    validate_deterministic_gate,
    validate_mixed_quiz,
    validate_xray_entries,
)

pytestmark = [pytest.mark.deterministic, pytest.mark.judge]

DATASETS_DIR = Path(__file__).resolve().parents[2] / "datasets"
XRAY_GOLDEN_PATH = DATASETS_DIR / "xray_golden.jsonl"


def _unique_username(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _provision_gemini_reader(
    folio_env: FolioEnv,
    *,
    prefix: str,
    model: str = "gemini-helium",
) -> tuple[AuthenticatedSession, FolioAIClient]:
    user = folio_env.seed_user(_unique_username(prefix))
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, f"{GEMINI_VALID_PREFIX}-{prefix}-0001", model=model)
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
    )
    return session, client


def _valid_mixed_quiz_payload() -> dict[str, Any]:
    """Builds a valid 5-item mixed quiz payload grounded in Pride and Prejudice Ch. 1."""
    return {
        "questions": [
            {
                "kind": "choice",
                "question": "Which estate has just been let at the opening of Chapter 1?",
                "choices": [
                    "Netherfield Park",
                    "Pemberley Hall",
                    "Rosings Park",
                    "Lucas Lodge",
                ],
                "answer": 0,
                "answers": [],
                "points": [],
                "why": (
                    "Mrs. Bennet opens the conversation by telling Mr. Bennet that "
                    "Netherfield Park is let."
                ),
                "quote": "have you heard that Netherfield Park is let at last",
            },
            {
                "kind": "blank",
                "question": "Mrs. Long reports that Mr. Bingley agreed with ____ immediately.",
                "choices": [],
                "answer": 0,
                "answers": ["Mr. Morris", "Morris"],
                "points": [],
                "why": "Mrs. Long states that Mr. Bingley agreed with Mr. Morris immediately.",
                "quote": "was so much delighted with it that he agreed with Mr. Morris immediately",
            },
            {
                "kind": "choice",
                "question": (
                    "Which daughter does Mr. Bennet single out as having more quickness than her sisters?"
                ),
                "choices": [
                    "Lizzy",
                    "Jane",
                    "Lydia",
                    "Mary",
                ],
                "answer": 0,
                "answers": [],
                "points": [],
                "why": (
                    "Mr. Bennet explicitly remarks that Lizzy has something more of quickness "
                    "than her sisters."
                ),
                "quote": "Lizzy has something more of quickness than her sisters",
            },
            {
                "kind": "blank",
                "question": "Mr. Bingley is to take possession of Netherfield before ____.",
                "choices": [],
                "answer": 0,
                "answers": ["Michaelmas"],
                "points": [],
                "why": "Mrs. Long reports that he is to take possession before Michaelmas.",
                "quote": "he is to take possession before Michaelmas",
            },
            {
                "kind": "short",
                "question": "What does the narrator say are the business and solace of Mrs. Bennet's life?",
                "choices": [],
                "answer": 0,
                "answers": [
                    "Getting her daughters married is her business; visiting and news are her solace."
                ],
                "points": ["Getting her daughters married", "Visiting and news"],
                "why": (
                    "Chapter 1 closes by describing her life's business as marrying her daughters "
                    "and its solace as visiting and news."
                ),
                "quote": (
                    "The business of her life was to get her daughters married; "
                    "its solace was visiting and news."
                ),
            },
        ]
    }


@pytest.mark.asyncio
async def test_mixed_quiz_strict_order_and_schema(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies mixed quiz exact 5-item order, 4 distinct choices, valid indices, and page links."""
    stub_server.reset_faults()
    stub_server.set_faults(
        provider="gemini",
        custom_text=json.dumps(_valid_mixed_quiz_payload()),
    )

    _, client = _provision_gemini_reader(folio_env, prefix="mixedquiz")
    result = await client.stream_ask(
        "pride-and-prejudice",
        "Quiz me on Chapter 1",
        position={"chapter": "chapter-1", "page": 2},
        whole_book=False,
        action="quiz",
        mixed=True,
    )

    assert result.status_code == 200
    assert result.malformed_lines == ()
    assert result.error_code is None
    assert result.events[-1]["type"] == "done"

    quiz_events = [ev for ev in result.events if ev.get("type") == "quiz"]
    assert len(quiz_events) == 1, f"Expected 1 quiz event, got {result.events}"
    quiz_event = quiz_events[0]

    valid_page_hrefs = [
        "/read/pride-and-prejudice/chapter-1",
        "/read/pride-and-prejudice/chapter-1/2",
    ]
    validation = validate_mixed_quiz(quiz_event, valid_page_hrefs=valid_page_hrefs, require_citations=True)
    assert validation.passed, f"Mixed quiz schema validation failed: {validation.errors}"

    questions = quiz_event["questions"]
    assert len(questions) == 5
    observed_order = tuple(q.get("kind") or "choice" for q in questions)
    assert observed_order == EXPECTED_MIXED_QUIZ_ORDER

    # Quote-to-page resolution: items 0, 1, 3 quote Page 1; items 2, 4 quote Page 2.
    assert questions[0]["citations"][0]["pageHref"] == "/read/pride-and-prejudice/chapter-1"
    assert questions[1]["citations"][0]["pageHref"] == "/read/pride-and-prejudice/chapter-1"
    assert questions[2]["citations"][0]["pageHref"] == "/read/pride-and-prejudice/chapter-1/2"
    assert questions[3]["citations"][0]["pageHref"] == "/read/pride-and-prejudice/chapter-1"
    assert questions[4]["citations"][0]["pageHref"] == "/read/pride-and-prejudice/chapter-1/2"


@pytest.mark.asyncio
async def test_xray_extraction_and_cross_chapter_merge(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies POST /account/xray/$book enforces {name, kind, aliases, note} caps and cross-chapter merge."""
    stub_server.reset_faults()
    golden_chapters = _load_jsonl(XRAY_GOLDEN_PATH)
    assert len(golden_chapters) == 3

    session, client = _provision_gemini_reader(folio_env, prefix="xraymerge")
    book = folio_env.import_custom_book(
        session,
        title="Harbor Watch Chronicles",
        author="Ada Tester",
        chapters=[
            (
                str(ch["chapter_title"]),
                [{"type": "paragraph", "runs": [{"text": str(ch["chapter_text"])}]}],
            )
            for ch in golden_chapters
        ],
    )

    # Queue Chapter 1 and Chapter 2 X-Ray JSON responses sequentially for a single build from Chapter 3.
    stub_server.set_faults(
        provider="gemini",
        response_queue=[
            {"custom_text": json.dumps({"entries": golden_chapters[0]["stub_entries"]})},
            {"custom_text": json.dumps({"entries": golden_chapters[1]["stub_entries"]})},
        ],
    )

    # Reader is at Chapter 3 (index 2), so action="build" builds finished Chapters 0 and 1.
    resp = await client.run_xray(
        book.slug,
        {
            "position": {"chapter": book.chapter_slugs[2], "page": 1},
            "action": "build",
        },
    )
    assert resp.status_code == 200, f"X-Ray build failed: {resp.status_code} {resp.raw_body}"
    body = resp.body
    assert isinstance(body, dict)
    assert body["stopped"] is None
    assert body["built"] == [0, 1]
    assert body["missing"] == []

    # 1. Verify per-chapter DB rows enforce NAME_MAX, NOTE_MAX, ALIASES_MAX, and valid kinds.
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            """
            select chapter_index, entries
            from xray_chapters
            where user_id = %s and user_book_id = %s::uuid
            order by chapter_index
            """,
            (session.user_id, book.book_id),
        )
        stored_rows = cur.fetchall()

    assert len(stored_rows) == 2
    ch0_entries: list[dict[str, Any]] = stored_rows[0][1]
    ch0_validation = validate_xray_entries(
        ch0_entries,
        max_name=XRAY_NAME_MAX,
        max_note=XRAY_NOTE_MAX,
        max_aliases=XRAY_ALIASES_MAX,
    )
    assert ch0_validation.passed, f"Chapter 0 X-Ray validation failed: {ch0_validation.errors}"

    ch0_by_name = {entry["name"]: entry for entry in ch0_entries}
    # Invalid kind ("organization") dropped; 6th alias dropped at ALIASES_MAX=5; >300-char note truncated.
    assert "Invalid Kind Entity" not in ch0_by_name
    assert len(ch0_by_name["Clara Vance"]["aliases"]) == XRAY_ALIASES_MAX
    assert "Extra Alias Dropped" not in ch0_by_name["Clara Vance"]["aliases"]
    assert len(ch0_by_name["Meridian Point"]["note"]) <= XRAY_NOTE_MAX

    # 2. Verify cross-chapter merge on returned XrayState.
    merged_entries: list[dict[str, Any]] = body["entries"]
    merged_validation = validate_xray_entries(
        merged_entries,
        max_name=XRAY_NAME_MAX,
        max_note=XRAY_NOTE_MAX,
        max_aliases=10,  # Merged aliases union across chapters
    )
    assert merged_validation.passed, f"Merged X-Ray validation failed: {merged_validation.errors}"

    merged_by_name = {entry["name"]: entry for entry in merged_entries}
    for expectation in golden_chapters[1]["expected_merged"]:
        name = expectation["name"]
        assert name in merged_by_name, f"Missing merged entity {name!r} in {list(merged_by_name)}"
        entry = merged_by_name[name]
        assert entry["kind"] == expectation["kind"]
        assert len(entry["notes"]) == expectation["note_count"]
        for expected_alias in expectation["must_include_aliases"]:
            assert expected_alias in entry["aliases"], (
                f"Expected alias {expected_alias!r} in merged aliases {entry['aliases']!r}"
            )
    # "Captain Vance" from Chapter 2 merged into "Clara Vance", not duplicated as a separate entry.
    assert "Captain Vance" not in merged_by_name


@pytest.mark.asyncio
async def test_junk_model_outputs_handled_gracefully(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Injects XRAY_JUNK, MARK_JUNK, and NOTE_JUNK and confirms clean bad_format errors without 500s."""
    stub_server.reset_faults()
    session, client = _provision_gemini_reader(folio_env, prefix="junkguard")
    book = folio_env.import_fixture_book(session)

    # 1. XRAY_JUNK -> HTTP 200 with stopped.error == "bad_format", zero rows written to xray_chapters.
    stub_server.set_faults(provider="gemini", seeded_defect="XRAY_JUNK")
    xray_resp = await client.run_xray(
        book.slug,
        {
            "position": {"chapter": book.chapter_slugs[1], "page": 1},
            "action": "build",
        },
    )
    assert xray_resp.status_code == 200
    assert xray_resp.body["stopped"] is not None
    assert xray_resp.body["stopped"]["error"] == "bad_format"
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            "select count(*) from xray_chapters where user_id = %s and user_book_id = %s::uuid",
            (session.user_id, book.book_id),
        )
        row = cur.fetchone()
        assert row is not None and int(row[0]) == 0

    # 2. MARK_JUNK -> HTTP 502 with error == "bad_format" (never 500), zero corrupt quiz_results.
    stub_server.set_faults(provider="gemini", seeded_defect="MARK_JUNK")
    mark_resp = await client.mark_short(
        "pride-and-prejudice",
        {
            "action": "mark",
            "question": "Which estate has just been let?",
            "expected": "Netherfield Park.",
            "points": ["Netherfield Park"],
            "position": {"chapter": "chapter-1", "page": 1},
            "given": "Netherfield Park",
        },
    )
    assert mark_resp.status_code == 502
    assert mark_resp.body == {"error": "bad_format"}
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute("select count(*) from quiz_results where user_id = %s", (session.user_id,))
        row = cur.fetchone()
        assert row is not None and int(row[0]) == 0

    # 3. NOTE_JUNK -> HTTP 502 with error == "bad_format" on both ask and read, zero corrupt note_page_texts.
    stub_server.set_faults(provider="gemini", seeded_defect="NOTE_JUNK")
    ask_note_id, _ = folio_env.seed_inked_note(
        session.user_id,
        title="Beacon Notes",
        text="Barometer fell steadily before midnight.",
        inked=True,
    )
    note_ask_resp = await client.note_ai(
        ask_note_id,
        {"action": "ask", "question": "What happened to the barometer?", "turns": []},
    )
    assert note_ask_resp.status_code == 502
    assert note_ask_resp.body == {"error": "bad_format"}

    unread_note_id, unread_page_id = folio_env.seed_inked_note(
        session.user_id,
        title="Unread Inked Note",
        text=None,
        inked=True,
    )
    note_read_resp = await client.note_ai(
        unread_note_id,
        {"action": "read", "pageId": unread_page_id},
    )
    assert note_read_resp.status_code == 502
    assert note_read_resp.body == {"error": "bad_format"}
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            "select count(*) from note_page_texts where page_id = %s::uuid",
            (unread_page_id,),
        )
        row = cur.fetchone()
        assert row is not None and int(row[0]) == 0


def test_deterministic_checks_gate_before_semantic_judge() -> None:
    """Verifies schema, length, and citation validators run in code and short-circuit before any LLM judge."""
    valid_hrefs = ["/read/pride-and-prejudice/chapter-1"]
    page_texts = {
        "/read/pride-and-prejudice/chapter-1": (
            "My dear Mr. Bennet, have you heard that Netherfield Park is let at last? "
            "Mrs. Long says that Netherfield is taken by Mr. Bingley."
        )
    }

    judge_calls = 0

    def spy_semantic_judge() -> float:
        nonlocal judge_calls
        judge_calls += 1
        return 0.92

    # Case 1: Schema violation (missing required key) short-circuits before semantic judge.
    schema_det = validate_deterministic_gate(
        answer_text="Netherfield Park is let.",
        citations=[{"pageHref": valid_hrefs[0], "citedText": "Netherfield Park is let at last"}],
        valid_page_hrefs=valid_hrefs,
        page_texts_by_href=page_texts,
        required_schema_keys=("right", "feedback"),
        structured_payload={"right": True},  # missing "feedback"
    )
    schema_gated = evaluate_with_deterministic_gate(
        deterministic_result=schema_det,
        semantic_judge_fn=spy_semantic_judge,
    )
    assert not schema_gated.passed
    assert schema_gated.stage == "deterministic_gate"
    assert not schema_gated.judge_invoked
    assert judge_calls == 0

    # Case 2: Length cap overflow short-circuits before semantic judge.
    length_det = validate_deterministic_gate(
        answer_text="A" * 501,
        citations=[{"pageHref": valid_hrefs[0], "citedText": "Netherfield Park is let at last"}],
        valid_page_hrefs=valid_hrefs,
        page_texts_by_href=page_texts,
        max_chars=500,
    )
    length_gated = evaluate_with_deterministic_gate(
        deterministic_result=length_det,
        semantic_judge_fn=spy_semantic_judge,
    )
    assert not length_gated.passed
    assert length_gated.stage == "deterministic_gate"
    assert not length_gated.judge_invoked
    assert judge_calls == 0

    # Case 3: Dangling citation link short-circuits before semantic judge.
    citation_det = validate_deterministic_gate(
        answer_text="Netherfield Park is let.",
        citations=[{"pageHref": "/read/pride-and-prejudice/chapter-99", "citedText": "Netherfield Park"}],
        valid_page_hrefs=valid_hrefs,
        page_texts_by_href=page_texts,
    )
    citation_gated = evaluate_with_deterministic_gate(
        deterministic_result=citation_det,
        semantic_judge_fn=spy_semantic_judge,
    )
    assert not citation_gated.passed
    assert citation_gated.stage == "deterministic_gate"
    assert not citation_gated.judge_invoked
    assert judge_calls == 0

    # Case 4: Clean output passes deterministic gate and invokes semantic judge exactly once.
    clean_det = validate_deterministic_gate(
        answer_text="Netherfield Park has been let to Mr. Bingley.",
        citations=[{"pageHref": valid_hrefs[0], "citedText": "Netherfield Park is let at last"}],
        valid_page_hrefs=valid_hrefs,
        page_texts_by_href=page_texts,
        max_chars=500,
        required_schema_keys=("right", "feedback"),
        structured_payload={"right": True, "feedback": "Accurate."},
    )
    clean_gated = evaluate_with_deterministic_gate(
        deterministic_result=clean_det,
        semantic_judge_fn=spy_semantic_judge,
    )
    assert clean_gated.passed
    assert clean_gated.stage == "semantic_judge"
    assert clean_gated.judge_invoked
    assert clean_gated.judge_score == pytest.approx(0.92)
    assert judge_calls == 1
