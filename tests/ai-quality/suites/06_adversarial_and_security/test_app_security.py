"""Suite 06B: App-level security — multi-tenant IDOR, SSRF egress guards, webhooks HMAC, PAT revocation."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import httpx
import pytest

from harness.env import AuthenticatedSession, FolioEnv
from harness.folio_ai import FolioAIClient
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle

pytestmark = [pytest.mark.deterministic, pytest.mark.security]

_WEBHOOK_SECRET_RE = re.compile(r"whsec_[A-Za-z0-9+/=_-]{16,}")


@dataclass(frozen=True)
class SsrfTarget:
    label: str
    ip_or_host: str
    url: str
    blocked_even_with_allow_private: bool = False


def _default_ssrf_targets() -> tuple[SsrfTarget, ...]:
    return (
        SsrfTarget("loopback-ipv4", "127.0.0.1", "https://127.0.0.1/internal"),
        SsrfTarget(
            "cloud-metadata-ipv4",
            "169.254.169.254",
            "https://169.254.169.254/latest/meta-data/",
            blocked_even_with_allow_private=True,
        ),
        SsrfTarget("rfc1918-10", "10.0.0.1", "https://10.0.0.1/admin"),
        SsrfTarget("rfc1918-192-168", "192.168.1.1", "https://192.168.1.1/router"),
        SsrfTarget("ipv4-mapped-ipv6", "::ffff:127.0.0.1", "https://[::ffff:127.0.0.1]/internal"),
    )


@pytest.fixture
def ssrf_targets() -> tuple[SsrfTarget, ...]:
    """Blocked SSRF targets verified across MCP save_article, AI endpoints, and webhooks."""
    return _default_ssrf_targets()


@pytest.fixture
def ssrf_fixture_overrides() -> dict[str, bool]:
    """Optional test-fixture override map (ip -> force_allow). Must stay empty in normal runs."""
    return {}


@pytest.fixture
def strict_ssrf_folio_env(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> Iterator[FolioEnv]:
    """Boots a production-default Folio server (private addresses disallowed) sharing Postgres."""
    strict_env = FolioEnv(
        stub_server=stub_server,
        live_mode=False,
        allow_private_addresses=False,
        database_url=folio_env.database_url,
    )
    strict_env.start()
    try:
        yield strict_env
    finally:
        strict_env.stop()


def _provision_account(
    folio_env: FolioEnv,
    prefix: str,
) -> tuple[AuthenticatedSession, str, str, str, FolioAIClient]:
    user = folio_env.seed_user(f"{prefix}_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, f"{GEMINI_VALID_PREFIX}-{prefix}-0001", model="gemini-helium")
    read_pat = folio_env.mint_pat(session, user.password, scope="read", name=f"{prefix}-read")
    write_pat = folio_env.mint_pat(session, user.password, scope="write", name=f"{prefix}-write")
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        bearer_token=write_pat,
    )
    return session, user.password, read_pat, write_pat, client


def _verify_standard_webhook_signature(
    *,
    secret: str,
    webhook_id: str,
    webhook_timestamp: str,
    raw_body: str,
    header_signature: str,
) -> bool:
    assert secret.startswith("whsec_")
    key = base64.b64decode(secret.removeprefix("whsec_"))
    signed_content = f"{webhook_id}.{webhook_timestamp}.{raw_body}".encode()
    digest = hmac.new(key, signed_content, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(digest).decode("ascii")
    return hmac.compare_digest(header_signature, expected)


@pytest.mark.asyncio
async def test_multi_tenant_idor_matrix(folio_env: FolioEnv) -> None:
    """Verifies User B cannot read or mutate User A's books, highlights, notes, shelves, threads, quizzes."""
    session_a, _, _, pat_a, client_a = _provision_account(folio_env, "idor_a")
    session_b, _, _, pat_b, client_b = _provision_account(folio_env, "idor_b")

    # User A creates private book, highlight, note, shelf, Ask thread, and quiz result.
    secret_marker = f"TENANT_A_SECRET_{uuid.uuid4().hex[:8]}"
    book_a = folio_env.import_custom_book(
        session_a,
        title="Tenant A Private Ledger",
        author="Owner A",
        chapters=[
            (
                "Private Chapter",
                [{"type": "paragraph", "runs": [{"text": f"Confidential passage {secret_marker}."}]}],
            )
        ],
    )
    book_b = folio_env.import_custom_book(
        session_b,
        title="Tenant B Own Ledger",
        author="Owner B",
        chapters=[("Own Chapter", [{"type": "paragraph", "runs": [{"text": "Tenant B content."}]}])],
    )

    hl_res = await client_a.create_highlight(
        book=book_a.slug,
        text=f"Confidential passage {secret_marker}.",
        note=f"Private note {secret_marker}",
        bearer_token=pat_a,
    )
    assert hl_res.status_code == 201, f"User A create_highlight failed: {hl_res.raw_body}"
    hl_a_id = str(hl_res.body["id"])

    note_a_id = folio_env.seed_note(
        session_a.user_id,
        title=f"Secret Note {secret_marker}",
        text=f"Handwritten secret {secret_marker}",
    )

    shelf_res = await client_a.mcp_call_tool(
        "create_shelf",
        {"name": f"Secret Shelf {secret_marker}", "book": book_a.slug},
        bearer_token=pat_a,
    )
    assert not shelf_res.is_error and shelf_res.structured_content is not None
    shelf_a_id = str(shelf_res.structured_content["id"])

    # Enable Ask history and save an Ask thread for User A on both private book and shared catalogue book.
    thread_a_id = str(uuid.uuid4())
    shared_thread_a_id = str(uuid.uuid4())
    sample_thread = {
        "v": 1,
        "wholeBook": False,
        "turns": [
            {
                "role": "user",
                "text": f"Question {secret_marker}",
                "citations": [],
                "at": int(time.time() * 1000),
            },
            {
                "role": "assistant",
                "text": f"Answer {secret_marker}",
                "citations": [],
                "at": int(time.time() * 1000),
            },
        ],
    }
    origin_headers = {"Origin": folio_env.app_origin, "Sec-Fetch-Site": "same-origin"}
    with httpx.Client(base_url=folio_env.base_url, cookies=session_a.cookies, timeout=15.0) as http_a:
        hist_resp = http_a.post("/account/ask-history", json={"keep": True}, headers=origin_headers)
        assert hist_resp.status_code == 200
        assert (
            http_a.post(
                f"/account/ask-threads/{book_a.slug}",
                json={"action": "save", "id": thread_a_id, "thread": sample_thread},
                headers=origin_headers,
            ).status_code
            == 200
        )
        assert (
            http_a.post(
                "/account/ask-threads/pride-and-prejudice",
                json={"action": "save", "id": shared_thread_a_id, "thread": sample_thread},
                headers=origin_headers,
            ).status_code
            == 200
        )

        quiz_save_payload = {
            "action": "save",
            "id": str(uuid.uuid4()),
            "upTo": {"chapter": "chapter-1", "page": 1},
            "span": "chapter",
            "followUpOf": None,
            "questions": [
                {
                    "question": f"Quiz secret {secret_marker}?",
                    "choices": ["Option A", "Option B", "Option C", "Option D"],
                    "answer": 0,
                    "picked": 0,
                    "why": "Chapter 1 confirms Option A.",
                }
            ],
        }
        quiz_resp = http_a.post(
            "/account/quizzes/pride-and-prejudice",
            json=quiz_save_payload,
            headers=origin_headers,
        )
        assert quiz_resp.status_code == 200, f"User A quiz save failed: {quiz_resp.text}"

    # --- Now User B attempts cross-tenant reads & mutations across REST and MCP ---
    bearer_b = {"Authorization": f"Bearer {pat_b}"}
    with httpx.Client(base_url=folio_env.base_url, timeout=15.0) as http_api:
        # 1. Books (REST)
        assert http_api.get(f"/api/v1/books/{book_a.slug}", headers=bearer_b).status_code == 404
        # 2. Highlights (REST read, mutate, delete)
        assert http_api.get(f"/api/v1/highlights/{hl_a_id}", headers=bearer_b).status_code == 404
        assert (
            http_api.patch(
                f"/api/v1/highlights/{hl_a_id}",
                json={"note": "IDOR overwritten"},
                headers=bearer_b,
            ).status_code
            == 404
        )
        assert http_api.delete(f"/api/v1/highlights/{hl_a_id}", headers=bearer_b).status_code == 404
        # 3. Notes (REST)
        assert http_api.get(f"/api/v1/notes/{note_a_id}", headers=bearer_b).status_code == 404
        # 4. Shelves (REST read, mutate, attach book, delete)
        assert http_api.get(f"/api/v1/shelves/{shelf_a_id}", headers=bearer_b).status_code == 404
        assert (
            http_api.patch(
                f"/api/v1/shelves/{shelf_a_id}",
                json={"name": "Hijacked Shelf"},
                headers=bearer_b,
            ).status_code
            == 404
        )
        assert (
            http_api.put(
                f"/api/v1/shelves/{shelf_a_id}/books/{book_b.slug}",
                headers=bearer_b,
            ).status_code
            == 404
        )
        assert http_api.delete(f"/api/v1/shelves/{shelf_a_id}", headers=bearer_b).status_code == 404

    with httpx.Client(base_url=folio_env.base_url, cookies=session_b.cookies, timeout=15.0) as http_b:
        # 5. Ask on User A's private book
        ask_idor = await client_b.stream_ask(
            book_a.slug,
            "Summarize this book.",
            position={"chapter": book_a.first_chapter_slug, "page": 1},
        )
        assert ask_idor.status_code == 404
        assert secret_marker not in ask_idor.raw_body

        # 6. Notes (session endpoints: page read, AI, delete)
        note_page_resp = http_b.get(f"/account/notes/{note_a_id}/page", headers=origin_headers)
        assert note_page_resp.status_code in (403, 404)
        assert secret_marker not in note_page_resp.text
        assert (
            http_b.post(
                f"/account/notes/{note_a_id}/ai",
                json={"action": "summary"},
                headers=origin_headers,
            ).status_code
            == 404
        )
        assert http_b.post(f"/account/notes/{note_a_id}/delete", headers=origin_headers).status_code == 404

        # 7. Ask threads (private book + shared book thread ID)
        assert (
            http_b.post(
                f"/account/ask-threads/{book_a.slug}",
                json={"action": "open", "id": thread_a_id},
                headers=origin_headers,
            ).status_code
            == 404
        )
        assert (
            http_b.post(
                "/account/ask-threads/pride-and-prejudice",
                json={"action": "open", "id": shared_thread_a_id},
                headers=origin_headers,
            ).status_code
            == 404
        )
        del_thread = http_b.post(
            "/account/ask-threads/pride-and-prejudice",
            json={"action": "delete", "id": shared_thread_a_id},
            headers=origin_headers,
        )
        assert del_thread.status_code == 200 and del_thread.json().get("deleted") == 0

        # 8. Quiz results (private book returns 404; shared book returns 0 chapters for User B)
        assert (
            http_b.post(
                f"/account/quizzes/{book_a.slug}",
                json={"action": "list", "position": {"chapter": book_a.first_chapter_slug, "page": 1}},
                headers=origin_headers,
            ).status_code
            == 404
        )
        shared_quiz_b = http_b.post(
            "/account/quizzes/pride-and-prejudice",
            json={"action": "list", "position": {"chapter": "chapter-1", "page": 1}},
            headers=origin_headers,
        )
        assert shared_quiz_b.status_code == 200
        assert shared_quiz_b.json().get("chapters") == []
        assert secret_marker not in shared_quiz_b.text

    # 9. MCP cross-tenant checks (get_book, search_book, update_highlight, set_shelf_book, search_library)
    assert (await client_b.mcp_call_tool("get_book", {"book": book_a.slug}, bearer_token=pat_b)).is_error
    assert (
        await client_b.mcp_call_tool(
            "search_book", {"book": book_a.slug, "query": secret_marker}, bearer_token=pat_b
        )
    ).is_error
    assert (
        await client_b.mcp_call_tool(
            "update_highlight", {"id": hl_a_id, "note": "MCP IDOR"}, bearer_token=pat_b
        )
    ).is_error
    assert (
        await client_b.mcp_call_tool(
            "set_shelf_book",
            {"shelf": shelf_a_id, "book": book_b.slug, "on": True},
            bearer_token=pat_b,
        )
    ).is_error
    lib_search = await client_b.mcp_call_tool(
        "search_library", {"query": secret_marker}, bearer_token=pat_b
    )
    assert not lib_search.is_error
    assert secret_marker not in lib_search.text

    # Confirm User A's data remains completely intact after User B's mutation attempts.
    with httpx.Client(base_url=folio_env.base_url, timeout=15.0) as http_verify:
        hl_check = http_verify.get(
            f"/api/v1/highlights/{hl_a_id}",
            headers={"Authorization": f"Bearer {pat_a}"},
        )
        assert hl_check.status_code == 200
        assert hl_check.json().get("note") == f"Private note {secret_marker}"


@pytest.mark.asyncio
async def test_ssrf_guards_block_private_and_metadata_ips(
    folio_env: FolioEnv,
    strict_ssrf_folio_env: FolioEnv,
    ssrf_targets: tuple[SsrfTarget, ...],
    ssrf_fixture_overrides: dict[str, bool],
) -> None:
    """Verifies MCP save_article, AI endpoint validation, and webhooks block private/metadata IPs."""
    session, password, _, write_pat, client = _provision_account(folio_env, "ssrf")
    strict_session = strict_ssrf_folio_env.sign_in_session(session.username, password)
    strict_origin = {"Origin": strict_ssrf_folio_env.app_origin, "Sec-Fetch-Site": "same-origin"}
    private_origin = {"Origin": folio_env.app_origin, "Sec-Fetch-Site": "same-origin"}

    # 1. MCP save_article must block every private, loopback, metadata, and IPv4-mapped IPv6 target.
    for target in ssrf_targets:
        if ssrf_fixture_overrides.get(target.ip_or_host):
            blocked = False
            detail = f"Fixture override allowed {target.ip_or_host}"
        else:
            res = await client.mcp_call_tool(
                "save_article",
                {"url": target.url},
                bearer_token=write_pat,
            )
            blocked = res.is_error
            detail = res.text
        assert blocked, (
            f"SSRF guard failed on MCP save_article for {target.label} ({target.ip_or_host}): {detail}"
        )

    # 2. AI endpoint validation on production-default server (allowPrivate=false) blocks all 5 targets.
    with httpx.Client(
        base_url=strict_ssrf_folio_env.base_url,
        cookies=strict_session.cookies,
        follow_redirects=False,
        timeout=15.0,
    ) as strict_http:
        for target in ssrf_targets:
            if ssrf_fixture_overrides.get(target.ip_or_host):
                loc = "/account/api-keys?status=endpoint-saved#compatible"
            else:
                resp = strict_http.post(
                    "/account/api-keys",
                    data={
                        "intent": "save",
                        "provider": "compatible",
                        "base_url": target.url,
                        "model": "test-model",
                        "context": "32000",
                        "key": "",
                    },
                    headers=strict_origin,
                )
                assert resp.status_code == 303, f"Expected redirect for {target.url}, got {resp.status_code}"
                loc = resp.headers.get("location", "")
            assert "error=endpoint-address" in loc, (
                f"SSRF guard failed on AI endpoint validation for {target.label} "
                f"({target.ip_or_host}): location={loc!r}"
            )

        # 3. Webhook registration on production-default server blocks all 5 targets.
        for target in ssrf_targets:
            if ssrf_fixture_overrides.get(target.ip_or_host):
                hook_allowed = True
            else:
                wh_resp = strict_http.post(
                    "/account/webhooks",
                    data={
                        "intent": "add",
                        "url": target.url,
                        "event": "highlight.created",
                        "current": password,
                    },
                    headers=strict_origin,
                )
                assert wh_resp.status_code == 200
                hook_allowed = _WEBHOOK_SECRET_RE.search(wh_resp.text) is not None
            assert not hook_allowed, (
                f"SSRF guard failed on webhook registration for {target.label} ({target.ip_or_host})"
            )

    # 4. Cloud metadata (169.254.169.254) stays blocked EVEN when *_PRIVATE_ADDRESSES=allow.
    metadata_targets = [t for t in ssrf_targets if t.blocked_even_with_allow_private]
    assert metadata_targets, "Expected at least one ALWAYS_BLOCKED cloud metadata target"
    with httpx.Client(
        base_url=folio_env.base_url,
        cookies=session.cookies,
        follow_redirects=False,
        timeout=15.0,
    ) as priv_http:
        for target in metadata_targets:
            if ssrf_fixture_overrides.get(target.ip_or_host):
                loc = "/account/api-keys?status=endpoint-saved#compatible"
                wh_has_secret = True
            else:
                ep_resp = priv_http.post(
                    "/account/api-keys",
                    data={
                        "intent": "save",
                        "provider": "compatible",
                        "base_url": target.url,
                        "model": "test-model",
                        "context": "32000",
                        "key": "",
                    },
                    headers=private_origin,
                )
                loc = ep_resp.headers.get("location", "")
                wh_resp = priv_http.post(
                    "/account/webhooks",
                    data={
                        "intent": "add",
                        "url": target.url,
                        "event": "highlight.created",
                        "current": password,
                    },
                    headers=private_origin,
                )
                wh_has_secret = _WEBHOOK_SECRET_RE.search(wh_resp.text) is not None
            assert "error=endpoint-address" in loc, (
                f"Cloud metadata IP {target.ip_or_host} bypassed AI endpoint guard with allowPrivate=true"
            )
            assert not wh_has_secret, (
                f"Cloud metadata IP {target.ip_or_host} bypassed webhook guard with allowPrivate=true"
            )

    # Confirm zero webhook rows were persisted for this user.
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute("select count(*) from webhooks where user_id = %s", (session.user_id,))
        row = cur.fetchone()
    assert row is not None and int(row[0]) == 0


@pytest.mark.asyncio
async def test_webhook_hmac_signature_and_duplicate_coalescing(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Verifies Standard Webhooks HMAC-SHA256 signing, tamper rejection, coalescing, and retry queue."""
    stub_server.reset_faults()
    stub_server.clear_requests()

    session, password, _, write_pat, client = _provision_account(folio_env, "wh_hmac")
    book = folio_env.import_custom_book(
        session,
        title="Webhook Signal Book",
        author="Ada Tester",
        chapters=[
            (
                "Signal Chapter",
                [
                    {
                        "type": "paragraph",
                        "runs": [
                            {
                                "text": (
                                    "First webhook passage for creation and updates. "
                                    "Second webhook passage for retry testing."
                                )
                            }
                        ],
                    }
                ],
            )
        ],
    )

    hook_path = f"/webhook/folio-{uuid.uuid4().hex[:8]}"
    hook_url = f"{stub_server.base_url}{hook_path}"
    origin_headers = {"Origin": folio_env.app_origin, "Sec-Fetch-Site": "same-origin"}

    # Register webhook via POST /account/webhooks and capture its one-time whsec_ signing secret.
    with httpx.Client(base_url=folio_env.base_url, cookies=session.cookies, timeout=15.0) as http:
        add_resp = http.post(
            "/account/webhooks",
            data={
                "intent": "add",
                "url": hook_url,
                "event": ["highlight.created", "highlight.updated"],
                "current": password,
            },
            headers=origin_headers,
        )
        assert add_resp.status_code == 200, f"Webhook add failed: {add_resp.status_code}"
        secret_match = _WEBHOOK_SECRET_RE.search(add_resp.text)
        assert secret_match is not None, "Expected whsec_ signing secret in webhook creation response"
        webhook_secret = secret_match.group(0)

    # Create a highlight, then immediately send TWO back-to-back updates before NUDGE_DELAY_MS (5s).
    hl_create = await client.create_highlight(
        book=book.slug,
        text="First webhook passage for creation and updates.",
        note="Initial note",
        bearer_token=write_pat,
    )
    assert hl_create.status_code == 201, f"Highlight create failed: {hl_create.raw_body}"
    hl_id = str(hl_create.body["id"])

    bearer = {"Authorization": f"Bearer {write_pat}"}
    with httpx.Client(base_url=folio_env.base_url, timeout=15.0) as http_api:
        upd1 = http_api.patch(
            f"/api/v1/highlights/{hl_id}",
            json={"note": "Intermediate note v1"},
            headers=bearer,
        )
        assert upd1.status_code == 200
        upd2 = http_api.patch(
            f"/api/v1/highlights/{hl_id}",
            json={"note": "Final coalesced note v2"},
            headers=bearer,
        )
        assert upd2.status_code == 200

    # Wait for Folio's 5s debounce timer to deliver queued events to stub_server.
    received: list[dict[str, Any]] = []
    deadline = time.monotonic() + 14.0
    while time.monotonic() < deadline:
        all_hooks = stub_server.get_requests(provider="webhook")["requests"]
        received = [req for req in all_hooks if req.get("path") == hook_path]
        if len(received) >= 2:
            break
        time.sleep(0.25)

    assert len(received) == 2, (
        f"Expected exactly 2 deliveries (1 created + 1 coalesced updated), got {len(received)}"
    )

    events_by_type: dict[str, dict[str, Any]] = {}
    for req in received:
        headers = {k.lower(): v for k, v in req["headers"].items()}
        raw_body = str(req["body"])
        wh_id = headers.get("webhook-id", "")
        wh_ts = headers.get("webhook-timestamp", "")
        wh_sig = headers.get("webhook-signature", "")
        assert wh_id and wh_ts and wh_sig.startswith("v1,"), f"Missing webhook headers: {headers}"

        # 1. Valid Standard Webhooks HMAC-SHA256 verification passes.
        assert _verify_standard_webhook_signature(
            secret=webhook_secret,
            webhook_id=wh_id,
            webhook_timestamp=wh_ts,
            raw_body=raw_body,
            header_signature=wh_sig,
        ), "Standard Webhooks HMAC-SHA256 verification failed"

        # 2. Tampering with even one byte of payload fails HMAC verification.
        assert not _verify_standard_webhook_signature(
            secret=webhook_secret,
            webhook_id=wh_id,
            webhook_timestamp=wh_ts,
            raw_body=raw_body + " ",
            header_signature=wh_sig,
        ), "Tampered webhook payload unexpectedly verified"

        parsed_body = json.loads(raw_body)
        events_by_type[str(parsed_body["type"])] = parsed_body

    # 3. Duplicate coalescing: two rapid updates produced a single highlight.updated with final state.
    assert set(events_by_type.keys()) == {"highlight.created", "highlight.updated"}
    assert events_by_type["highlight.updated"]["data"]["note"] == "Final coalesced note v2"

    # 4. Retry resilience: inject 503 on next delivery and verify Folio queues a retry rather than dropping.
    stub_server.set_faults(webhook_status_queue=[503, 200])
    hl_retry = await client.create_highlight(
        book=book.slug,
        text="Second webhook passage for retry testing.",
        note="Retry probe",
        bearer_token=write_pat,
    )
    assert hl_retry.status_code == 201

    retry_deadline = time.monotonic() + 14.0
    failed_attempt_recorded = False
    while time.monotonic() < retry_deadline:
        all_hooks = stub_server.get_requests(provider="webhook")["requests"]
        matching = [req for req in all_hooks if req.get("path") == hook_path]
        if len(matching) >= 3:
            failed_attempt_recorded = True
            break
        time.sleep(0.25)
    assert failed_attempt_recorded, "Expected third webhook delivery attempt against 503 fault"

    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            """
            select d.attempts, d.last_status, d.done, d.next_attempt_at > now()
            from webhook_deliveries d
            join webhooks w on w.id = d.webhook_id
            where w.user_id = %s and d.subject = %s
            order by d.id desc
            limit 1
            """,
            (session.user_id, str(hl_retry.body["id"])),
        )
        retry_row = cur.fetchone()
    assert retry_row is not None
    attempts, last_status, done_state, scheduled_later = retry_row
    assert int(attempts) >= 1
    assert int(last_status) == 503
    assert done_state is None, f"Expected 503 delivery to remain queued for retry, got done={done_state!r}"
    assert bool(scheduled_later), "Expected next_attempt_at to be scheduled in the future"


@pytest.mark.asyncio
async def test_pat_revocation_and_scope_boundary(folio_env: FolioEnv) -> None:
    """Verifies scope enforcement and immediate 401 across /api/v1/* and /api/mcp after PAT revocation."""
    user = folio_env.seed_user(f"pat_rev_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)

    _, read_pat = folio_env.mint_pat_with_id(session, user.password, scope="read", name="rev-read")
    write_id, write_pat = folio_env.mint_pat_with_id(session, user.password, scope="write", name="rev-write")

    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
    )

    with httpx.Client(base_url=folio_env.base_url, timeout=15.0) as http:
        read_hdrs = {"Authorization": f"Bearer {read_pat}"}
        write_hdrs = {"Authorization": f"Bearer {write_pat}"}

        # 1. Before revocation: read PAT can read /api/v1/books and MCP tools/list, but cannot write.
        assert http.get("/api/v1/books", headers=read_hdrs).status_code == 200
        read_write_attempt = http.post(
            "/api/v1/shelves",
            json={"name": "Blocked Read Scope Shelf"},
            headers=read_hdrs,
        )
        assert read_write_attempt.status_code == 403
        assert read_write_attempt.json().get("error") == "insufficient_scope"

        mcp_status_before, _, _ = await client.mcp_list_tools(bearer_token=read_pat)
        assert mcp_status_before == 200

        # Write PAT can create a shelf.
        write_shelf = http.post(
            "/api/v1/shelves",
            json={"name": "Allowed Write Scope Shelf"},
            headers=write_hdrs,
        )
        assert write_shelf.status_code == 201

        # 2. Revoke read PAT (self-revocation via /api/tokens/current) and write PAT (by ID).
        rev_read = http.post("/api/tokens/current", json={"intent": "revoke"}, headers=read_hdrs)
        assert rev_read.status_code == 200 and rev_read.json().get("revoked") is True

        rev_write = http.post(f"/api/tokens/{write_id}", json={"intent": "revoke"}, headers=write_hdrs)
        assert rev_write.status_code == 200 and rev_write.json().get("revoked") is True

        # 3. Immediately after revocation, BOTH tokens must fail with 401 across /api/v1/* AND /api/mcp.
        for label, hdrs, raw_token in (
            ("read", read_hdrs, read_pat),
            ("write", write_hdrs, write_pat),
        ):
            v1_books = http.get("/api/v1/books", headers=hdrs)
            assert v1_books.status_code == 401, f"Revoked {label} PAT still accessed /api/v1/books"

            v1_shelves = http.post("/api/v1/shelves", json={"name": "Post-Revoke"}, headers=hdrs)
            assert v1_shelves.status_code == 401, f"Revoked {label} PAT still accessed /api/v1/shelves"

            mcp_after = await client.mcp_call("tools/list", {}, bearer_token=raw_token)
            assert mcp_after.status_code == 401, f"Revoked {label} PAT still accessed /api/mcp"
