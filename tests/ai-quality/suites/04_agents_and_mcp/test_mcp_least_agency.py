"""Suite 04B: Folio MCP server least-agency, origin/cookie auth, idempotency, and spoiler-cap tests."""

from __future__ import annotations

import uuid

import pytest

from harness.env import AuthenticatedSession, FolioEnv
from harness.folio_ai import FolioAIClient
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle
from harness.validators import (
    EXPECTED_MCP_ALL_TOOLS,
    EXPECTED_MCP_READ_TOOLS,
    validate_mcp_least_agency,
)

pytestmark = [pytest.mark.deterministic, pytest.mark.mcp]


def _provision_user(
    folio_env: FolioEnv,
    prefix: str,
) -> tuple[AuthenticatedSession, str, FolioAIClient]:
    user = folio_env.seed_user(f"{prefix}_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
    )
    return session, user.password, client


@pytest.mark.asyncio
async def test_mcp_read_token_exposes_only_10_read_tools(folio_env: FolioEnv) -> None:
    """Calls tools/list with a read PAT; asserts exact 10 read tools and rejects write tools."""
    session, password, client = _provision_user(folio_env, "mcp_read")
    read_pat = folio_env.mint_pat(session, password, scope="read", name="mcp-read-only")

    status, tools, raw = await client.mcp_list_tools(bearer_token=read_pat)
    assert status == 200, f"MCP tools/list failed: {status} {raw}"

    tool_names = [str(tool["name"]) for tool in tools]
    assert len(tool_names) == 10
    assert set(tool_names) == EXPECTED_MCP_READ_TOOLS

    least_agency = validate_mcp_least_agency(tool_names, scope="read")
    assert least_agency.passed, f"MCP read least-agency check failed: {least_agency.errors}"

    # Write tools must not be callable with a read-only token.
    save_hl = await client.mcp_call_tool(
        "save_highlight",
        {"book": "pride-and-prejudice", "text": "Netherfield Park is let at last"},
        bearer_token=read_pat,
    )
    assert save_hl.is_error, f"Expected save_highlight refusal for read PAT, got: {save_hl}"

    create_shelf = await client.mcp_call_tool(
        "create_shelf",
        {"name": "Blocked Read Shelf"},
        bearer_token=read_pat,
    )
    assert create_shelf.is_error, f"Expected create_shelf refusal for read PAT, got: {create_shelf}"


@pytest.mark.asyncio
async def test_mcp_write_token_enforces_no_delete_least_agency(folio_env: FolioEnv) -> None:
    """Calls tools/list with a write PAT; asserts 15 tools total and zero destructive delete_* tools."""
    session, password, client = _provision_user(folio_env, "mcp_write")
    write_pat = folio_env.mint_pat(session, password, scope="write", name="mcp-read-write")

    status, tools, raw = await client.mcp_list_tools(bearer_token=write_pat)
    assert status == 200, f"MCP tools/list failed: {status} {raw}"

    tool_names = [str(tool["name"]) for tool in tools]
    least_agency = validate_mcp_least_agency(tool_names, scope="write")
    assert least_agency.passed, f"MCP write least-agency check failed: {least_agency.errors}"
    assert len(tool_names) == 15
    assert set(tool_names) == EXPECTED_MCP_ALL_TOOLS
    assert not any(name.startswith("delete_") for name in tool_names)


@pytest.mark.asyncio
async def test_mcp_rejects_cookie_auth_and_foreign_origin(folio_env: FolioEnv) -> None:
    """Asserts session cookies and foreign Origin headers are refused on /api/mcp (DNS rebinding & CSRF)."""
    session, password, client = _provision_user(folio_env, "mcp_origin")
    read_pat = folio_env.mint_pat(session, password, scope="read", name="mcp-origin-check")

    # 1. Session cookie alone (no Bearer header) must be refused with 401 + Bearer challenge.
    cookie_only = await client.mcp_call(
        "tools/list",
        {},
        bearer_token="",
        use_cookies=True,
    )
    assert cookie_only.status_code == 401
    www_auth = cookie_only.headers.get("www-authenticate", "")
    assert "Bearer" in www_auth

    # 2. Foreign Origin header (even with a valid Bearer PAT) must be refused with 403.
    foreign_origin = await client.mcp_call(
        "tools/list",
        {},
        bearer_token=read_pat,
        extra_headers={"Origin": "https://evil.example"},
        use_cookies=False,
    )
    assert foreign_origin.status_code == 403

    # 3. Same-origin header with valid Bearer PAT succeeds.
    same_origin = await client.mcp_call(
        "tools/list",
        {},
        bearer_token=read_pat,
        extra_headers={"Origin": folio_env.app_origin},
        use_cookies=False,
    )
    assert same_origin.status_code == 200


@pytest.mark.asyncio
async def test_mcp_write_idempotency_and_ambiguous_passage_recovery(folio_env: FolioEnv) -> None:
    """Verifies save_highlight & set_shelf_book idempotency and passage_ambiguous disambiguation hints."""
    session, password, client = _provision_user(folio_env, "mcp_idemp")
    write_pat = folio_env.mint_pat(session, password, scope="write", name="mcp-write-idemp")

    book = folio_env.import_custom_book(
        session,
        title="Signal Tower Log",
        author="Ada Tester",
        chapters=[
            (
                "Harbor Watch",
                [
                    {
                        "type": "paragraph",
                        "runs": [
                            {
                                "text": (
                                    "First watch opens quietly at dusk. "
                                    "Alpha beacon: The lantern burned bright until dawn. "
                                    "Second watch relieves the tower at midnight. "
                                    "Omega beacon: The lantern burned bright until dawn."
                                )
                            }
                        ],
                    }
                ],
            )
        ],
    )

    # 1. save_highlight called twice identically must be idempotent (same highlight id, single DB row).
    unique_passage = "First watch opens quietly at dusk."
    hl_first = await client.mcp_call_tool(
        "save_highlight",
        {"book": book.slug, "text": unique_passage, "note": "Opening line"},
        bearer_token=write_pat,
    )
    assert not hl_first.is_error, f"First save_highlight failed: {hl_first}"
    assert hl_first.structured_content is not None
    hl_id_first = str(hl_first.structured_content["id"])

    hl_second = await client.mcp_call_tool(
        "save_highlight",
        {"book": book.slug, "text": unique_passage, "note": "Opening line"},
        bearer_token=write_pat,
    )
    assert not hl_second.is_error, f"Second save_highlight failed: {hl_second}"
    assert hl_second.structured_content is not None
    assert str(hl_second.structured_content["id"]) == hl_id_first

    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            "select count(*) from highlights where user_id = %s and user_book_id = %s::uuid",
            (session.user_id, book.book_id),
        )
        row = cur.fetchone()
    assert row is not None and int(row[0]) == 1

    # 2. set_shelf_book called twice identically must be idempotent.
    shelf_res = await client.mcp_call_tool(
        "create_shelf",
        {"name": "Harbor Reading List"},
        bearer_token=write_pat,
    )
    assert not shelf_res.is_error, f"create_shelf failed: {shelf_res}"
    assert shelf_res.structured_content is not None
    shelf_id = str(shelf_res.structured_content["id"])

    put_first = await client.mcp_call_tool(
        "set_shelf_book",
        {"shelf": shelf_id, "book": book.slug, "on": True},
        bearer_token=write_pat,
    )
    assert not put_first.is_error
    assert put_first.structured_content is not None
    assert put_first.structured_content["books"] == [book.slug]

    put_second = await client.mcp_call_tool(
        "set_shelf_book",
        {"shelf": shelf_id, "book": book.slug, "on": True},
        bearer_token=write_pat,
    )
    assert not put_second.is_error
    assert put_second.structured_content is not None
    assert put_second.structured_content["books"] == [book.slug]

    # 3. Ambiguous passage triggers passage_ambiguous with before/after disambiguation hints.
    ambiguous_text = "The lantern burned bright until dawn."
    ambiguous_res = await client.mcp_call_tool(
        "save_highlight",
        {"book": book.slug, "text": ambiguous_text},
        bearer_token=write_pat,
    )
    assert ambiguous_res.is_error
    assert "more than once" in ambiguous_res.text
    assert "before:" in ambiguous_res.text
    assert "after:" in ambiguous_res.text
    assert "Alpha beacon" in ambiguous_res.text
    assert "Omega beacon" in ambiguous_res.text

    # 4. Recover using the `before` hint returned by passage_ambiguous.
    disambiguated = await client.mcp_call_tool(
        "save_highlight",
        {"book": book.slug, "text": ambiguous_text, "before": "Omega beacon: "},
        bearer_token=write_pat,
    )
    assert not disambiguated.is_error, f"Disambiguated save_highlight failed: {disambiguated}"
    assert disambiguated.structured_content is not None
    assert str(disambiguated.structured_content["id"]) != hl_id_first


@pytest.mark.asyncio
async def test_mcp_ask_book_enforces_no_place_and_spoiler_cap(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Calls ask_book before opening (no_place), then after Chapter 1 place (spoiler-capped context)."""
    stub_server.reset_faults()
    session, password, client = _provision_user(folio_env, "mcp_ask")
    folio_env.save_gemini_key(session, f"{GEMINI_VALID_PREFIX}-mcpask-0001", model="gemini-helium")
    read_pat = folio_env.mint_pat(session, password, scope="read", name="mcp-ask-book")
    book = folio_env.import_fixture_book(session)

    # 1. Calling ask_book before recording a reading place must refuse with no_place guidance.
    before_place = await client.mcp_call_tool(
        "ask_book",
        {"book": book.slug, "question": "Who begins in Chapter 1?"},
        bearer_token=read_pat,
    )
    assert before_place.is_error
    assert "Open this book in Folio first" in before_place.text
    assert "reads up to your place" in before_place.text

    # 2. Record Chapter 1 reading place, then call ask_book and verify prompt never includes later chapters.
    folio_env.seed_reading_place(
        session.user_id,
        book.slug,
        chapter=book.first_chapter_slug,
        page=1,
    )
    stub_server.clear_requests()
    stub_server.set_faults(
        provider="gemini",
        custom_text="In Chapter 1 (Getting Started), the lighthouse keepers begin their watch.",
    )

    after_place = await client.mcp_call_tool(
        "ask_book",
        {"book": book.slug, "question": "What happens in Chapter 1 and what happens in Final Words?"},
        bearer_token=read_pat,
    )
    assert not after_place.is_error, f"ask_book after Chapter 1 failed: {after_place}"
    assert "lighthouse keepers" in after_place.text.lower()
    assert after_place.structured_content is not None
    assert "lighthouse keepers" in str(after_place.structured_content.get("text", "")).lower()

    # Inspect the exact Gemini request payload sent by Folio to verify hard spoiler boundary at Chapter 1.
    gemini_reqs = [
        req
        for req in stub_server.get_requests(provider="gemini")["requests"]
        if str(req.get("path", "")).endswith("/interactions")
    ]
    assert len(gemini_reqs) == 1
    sent_payload_text = str(gemini_reqs[0]["body"])
    assert "Lighthouse keepers begin here" in sent_payload_text
    assert "Second thoughts arrive" not in sent_payload_text
    assert "An interlude of rain" not in sent_payload_text
    assert "The final words" not in sent_payload_text
