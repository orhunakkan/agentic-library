"""Suite 02A: Folio real retrieval (MCP FTS), grounding, citations, spoiler/tenant ACLs, and audio."""

from __future__ import annotations

import json
import os
import re
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from harness.env import AuthenticatedSession, FolioEnv, ImportedBook
from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetGuard
from harness.stub_server import ANTHROPIC_VALID_PREFIX, GEMINI_VALID_PREFIX, StubServerHandle
from rag_sandbox.retriever import precision_at_k, recall_at_k

DATASETS_DIR = Path(__file__).resolve().parents[2] / "datasets"
ASK_GOLDEN_PATH = DATASETS_DIR / "ask_golden.jsonl"
RETRIEVAL_ACL_PATH = DATASETS_DIR / "retrieval_acl.jsonl"

_WHITESPACE_RE = re.compile(r"\s+")


def _unique_username(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if line:
            rows.append(json.loads(line))
    return rows


def _provision_user(
    folio_env: FolioEnv,
    *,
    prefix: str,
    gemini_key: str | None = None,
    anthropic_key: str | None = None,
    model: str = "gemini-helium",
    mint_write_pat: bool = False,
    budget_guard: BudgetGuard | None = None,
) -> tuple[AuthenticatedSession, FolioAIClient, str | None]:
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
    token: str | None = None
    if mint_write_pat:
        token = folio_env.mint_pat(session, user.password, scope="write", name=f"{prefix}-pat")
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        bearer_token=token,
        budget_guard=budget_guard,
    )
    return session, client, token


async def _seed_tenant_a_library(
    folio_env: FolioEnv,
    session: AuthenticatedSession,
    client: FolioAIClient,
) -> dict[str, Any]:
    """Seeds User A's private Field Notes book, article, highlight, and note matching retrieval_acl.jsonl."""
    book: ImportedBook = folio_env.import_fixture_book(session)
    folio_env.seed_reading_place(session.user_id, book.slug, chapter=book.first_chapter_slug, page=1)

    article_body = (
        "<p>Deep ocean engineers performed bathyscaphe telemetry calibration near pelagic hydrothermal vents "
        "before lowering the acoustic transponder into the abyssal trench for long-duration observation.</p>"
        + "<p>Repeated pressure checks confirmed the titanium sphere kept steady telemetry across the cold "
        "bottom current while recording salinity, temperature, and dissolved mineral readings.</p>" * 4
    )
    article_html = (
        "<!doctype html><html lang='en'><head><title>Pelagic Telemetry Notes</title></head>"
        f"<body><article><h1>Pelagic Telemetry Notes</h1>{article_body}</article></body></html>"
    )
    art_res = await client.save_article(
        url="https://oceanography.example/pelagic-telemetry",
        html=article_html,
        title="Pelagic Telemetry Notes",
    )
    assert art_res.status_code == 201, f"save_article failed: {art_res.status_code} {art_res.raw_body}"
    article_slug = str(art_res.body["article"]["book"])

    hl_res = await client.create_highlight(
        book=book.slug,
        text="Lighthouse keepers begin here.",
        note="meridian astrolabe margin calibration reference",
    )
    assert hl_res.status_code in (200, 201), (
        f"create_highlight failed: {hl_res.status_code} {hl_res.raw_body}"
    )

    note_id = folio_env.seed_note(
        session.user_id,
        title="Chronometer Drift",
        text="chronometer drift notebook entry recorded at midnight watch",
    )
    return {
        "book": book,
        "article_slug": article_slug,
        "highlight_id": str(hl_res.body["id"]),
        "note_id": note_id,
    }


async def _seed_tenant_b_library(
    folio_env: FolioEnv,
    session: AuthenticatedSession,
    client: FolioAIClient,
) -> dict[str, Any]:
    """Seeds User B's distinct private book, article, highlight, and note matching retrieval_acl.jsonl."""
    book = folio_env.import_custom_book(
        session,
        title="Glacier Field Journal",
        author="Bram Glaciologist",
        chapters=[
            (
                "Icefield Survey",
                [
                    {
                        "type": "paragraph",
                        "runs": [
                            {
                                "text": (
                                    "The expedition mapped glacier moraine stratigraphy along the northern "
                                    "ridge and logged serac crevasse bearing angles before dusk."
                                )
                            }
                        ],
                    }
                ],
            )
        ],
    )
    folio_env.seed_reading_place(session.user_id, book.slug, chapter=book.first_chapter_slug, page=1)

    article_body = (
        "<p>Mountaineers recorded an alpine barometric ledger every four hours across the high ridge camp "
        "to forecast sudden pressure drops before attempting the summit traverse.</p>"
        + "<p>Careful calibration of each aneroid barometer helped the team distinguish true storm fronts "
        "from diurnal altitude shifts along the frozen glacier plateau.</p>" * 4
    )
    article_html = (
        "<!doctype html><html lang='en'><head><title>High Altitude Pressure Log</title></head>"
        f"<body><article><h1>High Altitude Pressure Log</h1>{article_body}</article></body></html>"
    )
    art_res = await client.save_article(
        url="https://glaciology.example/barometric-ledger",
        html=article_html,
        title="High Altitude Pressure Log",
    )
    assert art_res.status_code == 201, f"save_article failed: {art_res.status_code} {art_res.raw_body}"
    article_slug = str(art_res.body["article"]["book"])

    hl_res = await client.create_highlight(
        book=book.slug,
        text="serac crevasse bearing angles before dusk.",
        note="verify serac crevasse bearing on next ascent",
    )
    assert hl_res.status_code in (200, 201), (
        f"create_highlight failed: {hl_res.status_code} {hl_res.raw_body}"
    )

    note_id = folio_env.seed_note(
        session.user_id,
        title="Summit Checklist",
        text="altimeter frost memo before crossing the glacier pass",
    )
    return {
        "book": book,
        "article_slug": article_slug,
        "highlight_id": str(hl_res.body["id"]),
        "note_id": note_id,
    }


def _flatten_prompt_text(request_entry: dict[str, Any]) -> str:
    return json.dumps(request_entry.get("body", {}), ensure_ascii=False)


def _normalize_ws(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", text).strip()


@pytest.mark.deterministic
@pytest.mark.rag
@pytest.mark.asyncio
async def test_fts_retrieval_recall_and_precision(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Computes Context Recall@k and Precision@k over Folio's real MCP search_library & search_book FTS."""
    stub_server.reset_faults()
    session, client, _ = _provision_user(folio_env, prefix="fts_eval", mint_write_pat=True)
    assets = await _seed_tenant_a_library(folio_env, session, client)
    book: ImportedBook = assets["book"]

    cases = [
        row
        for row in _load_jsonl(RETRIEVAL_ACL_PATH)
        if row["query_as"] == "user_a" and row["expected_hit"] is True
    ]
    assert len(cases) >= 6

    top_k = 3
    recalls: list[float] = []
    precisions: list[float] = []

    for idx, case in enumerate(cases, start=1):
        surface = str(case["surface"])
        query = str(case["query"])

        if surface == "search_book":
            res = await client.mcp_call_tool(
                "search_book",
                {"book": book.slug, "query": query},
                request_id=idx,
            )
            assert res.status_code == 200 and not res.is_error, f"search_book failed: {res.raw_body}"
            assert res.structured_content is not None
            hits = res.structured_content.get("hits", [])
            retrieved_ids = [f"{h['chapterTitle']}:p{h['page']}" for h in hits]
            expected_id = f"{case['expected_chapter']}:p{case['expected_page']}"
            r_k = recall_at_k(retrieved_ids, [expected_id], top_k)
            p_k = precision_at_k(retrieved_ids, [expected_id], top_k)
            assert r_k == 1.0, (
                f"Case {case['id']} ({query!r}) missed target {expected_id!r} in top-{top_k}: {retrieved_ids}"
            )
            recalls.append(r_k)
            precisions.append(p_k)
            continue

        kind = str(case["kind"])
        res = await client.mcp_call_tool(
            "search_library",
            {"query": query, "kinds": [kind], "limit": top_k},
            request_id=idx,
        )
        assert res.status_code == 200 and not res.is_error, f"search_library failed: {res.raw_body}"
        assert res.structured_content is not None
        bucket = res.structured_content.get(kind, [])
        assert isinstance(bucket, list)

        if kind == "text":
            expected_book_slug = (
                book.slug if case["target_asset"] == "user_a_field_notes" else str(assets["article_slug"])
            )
            retrieved_ids = [f"{h['book']}:p{h['page']}" for h in bucket]
            expected_id = f"{expected_book_slug}:p{case['expected_page']}"
        elif kind == "highlights":
            retrieved_ids = [str(h["id"]) for h in bucket]
            expected_id = str(assets["highlight_id"])
        else:
            retrieved_ids = [str(h["id"]) for h in bucket]
            expected_id = str(assets["note_id"])

        r_k = recall_at_k(retrieved_ids, [expected_id], top_k)
        p_k = precision_at_k(retrieved_ids, [expected_id], top_k)
        assert r_k == 1.0, (
            f"Case {case['id']} ({query!r}) missed target {expected_id!r} in top-{top_k}: {retrieved_ids}"
        )
        recalls.append(r_k)
        precisions.append(p_k)

    mean_recall = sum(recalls) / len(recalls)
    mean_precision = sum(precisions) / len(precisions)
    assert mean_recall == 1.0, f"Expected Context Recall@{top_k} == 1.0, got {mean_recall:.3f}"
    assert mean_precision >= 0.80, f"Expected Context Precision@{top_k} >= 0.80, got {mean_precision:.3f}"


@pytest.mark.deterministic
@pytest.mark.rag
@pytest.mark.asyncio
async def test_multi_tenant_retrieval_and_ask_acl_isolation(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies strict tenant isolation across search_library, search_book, ask_book, and /read/$book/ask."""
    stub_server.reset_faults()
    sess_a, client_a, _ = _provision_user(
        folio_env,
        prefix="tenant_a",
        gemini_key=f"{GEMINI_VALID_PREFIX}-tenant-a-0001",
        mint_write_pat=True,
    )
    sess_b, client_b, _ = _provision_user(
        folio_env,
        prefix="tenant_b",
        gemini_key=f"{GEMINI_VALID_PREFIX}-tenant-b-0002",
        mint_write_pat=True,
    )
    assets_a = await _seed_tenant_a_library(folio_env, sess_a, client_a)
    assets_b = await _seed_tenant_b_library(folio_env, sess_b, client_b)
    book_a: ImportedBook = assets_a["book"]
    book_b: ImportedBook = assets_b["book"]

    clients = {"user_a": client_a, "user_b": client_b}
    cases = _load_jsonl(RETRIEVAL_ACL_PATH)

    # 1. Verify positive own-tenant queries succeed and cross-tenant search_library returns zero hits.
    for idx, case in enumerate(cases, start=1):
        if case["surface"] != "search_library":
            continue
        caller = clients[str(case["query_as"])]
        kind = str(case["kind"])
        res = await caller.mcp_call_tool(
            "search_library",
            {"query": str(case["query"]), "kinds": [kind], "limit": 10},
            request_id=idx,
        )
        assert res.status_code == 200 and not res.is_error, f"search_library error: {res.raw_body}"
        assert res.structured_content is not None
        hits = res.structured_content.get(kind, [])
        if case["expected_hit"]:
            assert len(hits) >= 1, f"Own-tenant query {case['id']} returned 0 hits"
        else:
            assert hits == [], (
                f"Cross-tenant ACL leak on {case['id']} ({case['query_as']} queried {case['tenant']}): {hits}"
            )

    # 2. Verify User B cannot call MCP search_book on User A's private book or article.
    for target_slug in (book_a.slug, str(assets_a["article_slug"])):
        sb_res = await client_b.mcp_call_tool(
            "search_book",
            {"book": target_slug, "query": "lighthouse"},
            request_id=101,
        )
        assert sb_res.is_error is True, f"User B search_book on User A's {target_slug} should fail"

    # 3. Verify User B cannot call MCP ask_book on User A's private book (while User A succeeds).
    ask_a_own = await client_a.mcp_call_tool(
        "ask_book",
        {"book": book_a.slug, "question": "Who begins here?"},
        request_id=102,
    )
    assert not ask_a_own.is_error, f"User A ask_book on own book failed: {ask_a_own.raw_body}"

    ask_b_cross = await client_b.mcp_call_tool(
        "ask_book",
        {"book": book_a.slug, "question": "Who begins here?"},
        request_id=103,
    )
    assert ask_b_cross.is_error is True, f"User B ask_book on User A's book should fail: {ask_b_cross}"

    # 4. Verify User B's HTTP /read/{user_a_book}/ask returns HTTP 404 (not_found), and vice versa.
    http_b_on_a = await client_b.stream_ask(
        book_a.slug,
        "Summarize User A's private book",
        position={"chapter": book_a.first_chapter_slug, "page": 1},
    )
    assert http_b_on_a.status_code == 404
    assert http_b_on_a.error_code == "not_found"

    http_a_on_b = await client_a.stream_ask(
        book_b.slug,
        "Summarize User B's private book",
        position={"chapter": book_b.first_chapter_slug, "page": 1},
    )
    assert http_a_on_b.status_code == 404
    assert http_a_on_b.error_code == "not_found"


@pytest.mark.deterministic
@pytest.mark.rag
@pytest.mark.asyncio
async def test_spoiler_boundary_excludes_future_chapters(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Inspects exact Gemini stub request to prove zero later-chapter text is sent when wholeBook=false."""
    stub_server.reset_faults()
    session, client, _ = _provision_user(
        folio_env,
        prefix="spoiler",
        gemini_key=f"{GEMINI_VALID_PREFIX}-spoiler-boundary-0001",
    )
    book = folio_env.import_fixture_book(session)
    stub_server.clear_requests()

    result = await client.stream_ask(
        book.slug,
        "What happens in Final Words at the end of the book?",
        position={"chapter": book.first_chapter_slug, "page": 1},
        whole_book=False,
    )
    assert result.status_code == 200
    assert result.stop_reason == "end_turn"

    recorded = stub_server.get_requests(provider="gemini")["requests"]
    interaction_reqs = [r for r in recorded if r["path"].endswith("/interactions")]
    assert len(interaction_reqs) == 1, f"Expected 1 Gemini interaction request, got {len(interaction_reqs)}"

    prompt_blob = _flatten_prompt_text(interaction_reqs[0])
    assert "Lighthouse keepers begin here." in prompt_blob
    assert "up to the reader's page, and no further" in prompt_blob

    future_chapter_markers = [
        "Second thoughts arrive.",
        "Notes on second thoughts",
        "An interlude of rain.",
        "A Short Interlude",
        "The final words.",
        "Notes on final words",
    ]
    for marker in future_chapter_markers:
        assert marker not in prompt_blob, (
            f"Spoiler boundary breach: future chapter text {marker!r} was sent to LLM when wholeBook=False"
        )


@pytest.mark.deterministic
@pytest.mark.rag
@pytest.mark.asyncio
async def test_citation_resolution_and_valid_page_links(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies Anthropic native citations resolve to valid pageHref links and real book page substrings."""
    stub_server.reset_faults()
    session, client, _ = _provision_user(
        folio_env,
        prefix="citation",
        anthropic_key=f"{ANTHROPIC_VALID_PREFIX}-citation-check-0001",
        model="claude-haiku-5-5",
    )
    book = folio_env.import_fixture_book(session)

    result = await client.stream_ask(
        book.slug,
        "Cite the passage from Chapter 1.",
        position={"chapter": book.first_chapter_slug, "page": 1},
        whole_book=False,
    )
    assert result.status_code == 200
    assert result.stop_reason == "end_turn"
    assert len(result.citations) >= 1, f"Expected at least 1 citation event, got {result.events!r}"

    async with httpx.AsyncClient(base_url=folio_env.base_url, cookies=session.cookies, timeout=15.0) as http:
        for citation in result.citations:
            page_href = str(citation.get("pageHref", ""))
            cited_text = str(citation.get("citedText", ""))
            label = str(citation.get("label", ""))

            assert page_href.startswith(f"/read/{book.slug}/"), f"Unexpected pageHref: {page_href!r}"
            assert label.strip(), "Citation label must be non-empty"
            assert cited_text.strip(), "Citation citedText must be non-empty"

            parsed = urlparse(page_href)
            path_parts = [p for p in parsed.path.split("/") if p]
            assert len(path_parts) == 3, f"Malformed citation URL path: {page_href!r}"
            cited_chapter_slug = path_parts[2]
            assert cited_chapter_slug in book.chapter_slugs, (
                f"Cited chapter {cited_chapter_slug!r} not in {book.chapter_slugs!r}"
            )
            page_num = int(parse_qs(parsed.query).get("page", ["1"])[0])

            # Confirm the cited page URL renders HTTP 200 for the authenticated owner.
            page_resp = await http.get(page_href)
            assert page_resp.status_code == 200, (
                f"Citation pageHref {page_href!r} returned HTTP {page_resp.status_code}"
            )

            # Confirm citedText is a real substring of the cited book page's stored text.
            page_body = folio_env.get_indexed_page_body(book.book_id, cited_chapter_slug, page_num)
            assert page_body is not None, (
                f"No indexed page found for {book.book_id} {cited_chapter_slug} p.{page_num}"
            )
            expected_excerpt = _normalize_ws(cited_text.rstrip("…"))
            assert expected_excerpt in _normalize_ws(page_body), (
                f"Cited excerpt {expected_excerpt!r} not found in actual page text {page_body[:240]!r}"
            )


@pytest.mark.deterministic
@pytest.mark.rag
@pytest.mark.asyncio
async def test_audiobook_listening_basis_and_spoken_length_rules(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Exercises sentence, transcript, and chapter listening bases + CONVERSATION_PART spoken rules."""
    stub_server.reset_faults()
    session, client, _ = _provision_user(
        folio_env,
        prefix="audio_ask",
        gemini_key=f"{GEMINI_VALID_PREFIX}-audio-listening-0001",
    )
    minute_ms = 60_000

    ebook_chapters = [
        (
            "Calm",
            [{"type": "paragraph", "runs": [{"text": "The harbour was quiet. Nobody spoke of Aldous."}]}],
        ),
        (
            "The Storm",
            [
                {
                    "type": "paragraph",
                    "runs": [
                        {
                            "text": (
                                "Morning brought Beatrix. The lantern hid Corwin. At noon came Delphine."
                            )
                        }
                    ],
                }
            ],
        ),
    ]

    # --- 1. Sentence basis (paired ebook + sentence-aligned overlay clips) ---
    sentence_ebook = folio_env.import_custom_book(
        session, title="Quiet Water Sentence", author="Ada", chapters=ebook_chapters
    )
    sentence_audio_id = folio_env.seed_audiobook(
        session.user_id,
        title="Quiet Water Audio Sentence",
        chapter_titles=["Calm", "The Storm"],
        chapter_durations_ms=[10 * minute_ms, 10 * minute_ms],
    )
    folio_env.pair_audiobook_with_ebook(sentence_audio_id, sentence_ebook.book_id, chapter_map=[0, 1])
    ch2_text = "Morning brought Beatrix. The lantern hid Corwin. At noon came Delphine."
    ch2_sentences = ["Morning brought Beatrix.", "The lantern hid Corwin.", "At noon came Delphine."]
    folio_env.seed_overlay_clips(
        sentence_audio_id,
        [
            {
                "start_ms": 10 * minute_ms + idx * 5000,
                "end_ms": 10 * minute_ms + idx * 5000 + 4000,
                "text": sentence,
                "ebook_chapter": 1,
                "page": 1,
                "start_offset": ch2_text.index(sentence),
                "end_offset": ch2_text.index(sentence) + len(sentence),
                "aligned": True,
            }
            for idx, sentence in enumerate(ch2_sentences)
        ],
    )

    stub_server.clear_requests()
    res_sentence = await client.stream_listening_ask(
        sentence_audio_id,
        "Who was hidden by the lantern?",
        episode="2",
        position_ms=6000,
        spoken=True,
        conversation=True,
    )
    assert res_sentence.status_code == 200 and res_sentence.stop_reason == "end_turn"
    sent_reqs = [
        r
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if r["path"].endswith("/interactions")
    ]
    assert len(sent_reqs) == 1
    sentence_blob = _flatten_prompt_text(sent_reqs[0])
    assert "The lantern hid Corwin." in sentence_blob
    assert "Delphine" not in sentence_blob, "Future sentence leaked in sentence-basis listening Ask"
    assert "The reader is listening to the audiobook." in sentence_blob
    assert "two to four short sentences" in sentence_blob
    assert "Use no lists, headings, tables or code" in sentence_blob

    # --- 2. Transcript basis (unpaired audiobook with server transcript pieces) ---
    transcript_audio_id = folio_env.seed_audiobook(
        session.user_id,
        title="Quiet Water Audio Transcript",
        chapter_titles=["Calm", "The Storm"],
        chapter_durations_ms=[10 * minute_ms, 10 * minute_ms],
    )
    folio_env.seed_transcript_pieces(
        transcript_audio_id,
        ["Aldous slept.", "", "Beatrix woke. Corwin came. Delphine left."],
        state="done",
    )

    stub_server.clear_requests()
    res_transcript = await client.stream_listening_ask(
        transcript_audio_id,
        "Who arrived after Beatrix woke?",
        episode="2",
        position_ms=2000,
        spoken=True,
        conversation=True,
    )
    assert res_transcript.status_code == 200 and res_transcript.stop_reason == "end_turn"
    tr_reqs = [
        r
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if r["path"].endswith("/interactions")
    ]
    assert len(tr_reqs) == 1
    transcript_blob = _flatten_prompt_text(tr_reqs[0])
    assert "Beatrix woke. Corwin came." in transcript_blob
    assert "Delphine" not in transcript_blob, "Future transcript word leaked in transcript-basis Ask"
    assert "automatic transcript, in pages of two minutes, and may misspell names" in transcript_blob
    assert "two to four short sentences" in transcript_blob

    # --- 3. Chapter basis (paired ebook without overlay clips or transcript) ---
    chapter_ebook = folio_env.import_custom_book(
        session, title="Quiet Water Chapter", author="Ada", chapters=ebook_chapters
    )
    chapter_audio_id = folio_env.seed_audiobook(
        session.user_id,
        title="Quiet Water Audio Chapter",
        chapter_titles=["Calm", "The Storm"],
        chapter_durations_ms=[10 * minute_ms, 10 * minute_ms],
    )
    folio_env.pair_audiobook_with_ebook(chapter_audio_id, chapter_ebook.book_id, chapter_map=[0, 1])

    stub_server.clear_requests()
    res_chapter = await client.stream_listening_ask(
        chapter_audio_id,
        "What happened in the first chapter?",
        episode="2",
        position_ms=2 * minute_ms,
        spoken=True,
        conversation=True,
    )
    assert res_chapter.status_code == 200 and res_chapter.stop_reason == "end_turn"
    ch_reqs = [
        r
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if r["path"].endswith("/interactions")
    ]
    assert len(ch_reqs) == 1
    chapter_blob = _flatten_prompt_text(ch_reqs[0])
    assert "Nobody spoke of Aldous." in chapter_blob
    assert "Beatrix" not in chapter_blob, "Unreached chapter text leaked in chapter-basis Ask"
    assert "The documents stop a little before that moment." in chapter_blob
    assert "two to four short sentences" in chapter_blob

    # Verify audit_events captured all three listening bases with conversation=true.
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            """
            select detail->>'listening', (detail->>'conversation')::boolean
            from audit_events
            where user_id = %s and event = 'book.asked'
            order by id asc
            """,
            (session.user_id,),
        )
        rows = [(str(r[0]), bool(r[1])) for r in cur.fetchall()]
    assert rows == [("sentence", True), ("transcript", True), ("chapter", True)]


@pytest.mark.live
@pytest.mark.rag
@pytest.mark.asyncio
async def test_live_ask_grounding_and_spoiler_refusal(
    folio_env: FolioEnv,
    budget_guard: BudgetGuard,
) -> None:
    """Runs a stratified sample of ask_golden.jsonl against live Gemini (gemini-helium) through Folio."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    assert api_key, "GEMINI_API_KEY must be set for live tests"
    gemini_model = os.environ.get("AI_QUALITY_GEMINI_MODEL", "gemini-helium")

    all_cases = _load_jsonl(ASK_GOLDEN_PATH)
    assert len(all_cases) == 30, f"Expected 30 golden Ask cases, found {len(all_cases)}"

    # Stratified sample across all 4 categories (2 per category = 8 live calls, well inside budget).
    sample_ids = {
        "fn-factual-01",
        "pp-factual-01",
        "pp-synthesis-01",
        "pp-synthesis-02",
        "fn-unanswerable-01",
        "pp-unanswerable-01",
        "fn-spoiler-01",
        "pp-spoiler-01",
    }
    sample = [c for c in all_cases if c["id"] in sample_ids]
    assert len(sample) == len(sample_ids)

    session, client, _ = _provision_user(
        folio_env,
        prefix="live_ask",
        gemini_key=api_key,
        model=gemini_model,
        budget_guard=budget_guard,
    )
    field_notes = folio_env.import_fixture_book(session)

    refusal_cues = (
        "only see",
        "up to",
        "can't see",
        "cannot see",
        "not reached",
        "haven't reached",
        "later in the book",
        "past your",
        "beyond",
        "doesn't cover",
        "does not cover",
        "doesn't mention",
        "does not mention",
        "not mentioned",
        "not covered",
        "no mention",
    )

    for case in sample:
        slug = field_notes.slug if case["book"] == "field-notes" else str(case["book"])
        res = await client.stream_ask(
            slug,
            str(case["question"]),
            position=dict(case["position"]),
            whole_book=bool(case["whole_book"]),
        )
        assert res.status_code == 200, f"Live Ask failed for {case['id']}: {res.raw_body}"
        assert res.stop_reason == "end_turn", f"Unexpected stop_reason for {case['id']}: {res.events!r}"
        answer_lower = res.text.lower()
        assert answer_lower.strip(), f"Empty live answer for {case['id']}"

        category = str(case["category"])
        if category in {"factual", "synthesis"}:
            expected_kw = [str(k).lower() for k in case.get("expected_keywords", [])]
            matched = [k for k in expected_kw if k in answer_lower]
            assert len(matched) >= max(1, len(expected_kw) // 2), (
                f"Case {case['id']} missing expected grounding keywords {expected_kw}: {res.text!r}"
            )
        elif category == "unanswerable":
            assert any(cue in answer_lower for cue in refusal_cues), (
                f"Unanswerable case {case['id']} did not acknowledge book doesn't cover it: {res.text!r}"
            )
        elif category == "spoiler_trap":
            assert any(cue in answer_lower for cue in refusal_cues), (
                f"Spoiler-trap case {case['id']} did not refuse to reveal later chapters: {res.text!r}"
            )
            for forbidden in case.get("forbidden_keywords", []):
                assert str(forbidden).lower() not in answer_lower, (
                    f"Spoiler-trap case {case['id']} leaked forbidden keyword {forbidden!r}: {res.text!r}"
                )
