"""Suite 07: OpenTelemetry GenAI tracing, Prometheus metrics, Postgres audit forensics, and flywheel."""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from typing import Any

import pytest

from harness.env import AuthenticatedSession, FolioEnv
from harness.flywheel import (
    DEFAULT_FLYWHEEL_PATH,
    build_flywheel_candidate,
    evaluate_flywheel_candidate,
    load_flywheel_candidates,
    write_flywheel_candidate,
)
from harness.folio_ai import FolioAIClient
from harness.metrics import parse_prometheus_counter
from harness.stub_server import GEMINI_VALID_PREFIX, StubServerHandle
from harness.tracing import (
    REQUIRED_GENAI_ATTRIBUTES,
    GenAITracer,
    load_traces,
    validate_genai_span,
)

pytestmark = [pytest.mark.deterministic, pytest.mark.observability]


def _provision_traced_user(
    folio_env: FolioEnv,
    *,
    prefix: str,
    api_key: str,
    tracer: GenAITracer | None = None,
) -> tuple[AuthenticatedSession, str, FolioAIClient]:
    user = folio_env.seed_user(f"{prefix}_{uuid.uuid4().hex[:8]}")
    session = folio_env.sign_in_session(user.username, user.password)
    folio_env.save_gemini_key(session, api_key, model="gemini-helium")
    client = FolioAIClient(
        base_url=folio_env.base_url,
        app_origin=folio_env.app_origin,
        cookies=session.cookies,
        tracer=tracer,
        ai_system="gemini",
        ai_model="gemini-helium",
    )
    return session, user.password, client


def _wait_for_audit_event(
    folio_env: FolioEnv,
    *,
    user_id: int,
    event: str,
    require_key: str | None = None,
    timeout_s: float = 4.0,
) -> tuple[int, dict[str, Any]]:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        with folio_env.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                """
                select id, detail
                from audit_events
                where user_id = %s and event = %s
                order by id desc
                limit 1
                """,
                (user_id, event),
            )
            row = cur.fetchone()
        if row is not None:
            event_id = int(row[0])
            detail = dict(row[1]) if isinstance(row[1], dict) else {}
            if require_key is None or require_key in detail:
                return event_id, detail
        time.sleep(0.05)
    raise AssertionError(
        f"Timed out waiting for audit_events row event={event!r} user_id={user_id} "
        f"(require_key={require_key!r})"
    )


@pytest.mark.asyncio
async def test_otel_genai_spans_written_with_semantic_conventions(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
    genai_tracer: GenAITracer,
    tmp_path: Path,
) -> None:
    """Executes Ask + markShort calls and validates all required gen_ai.* & folio.* span attributes."""
    stub_server.reset_faults()
    session, _, client = _provision_traced_user(
        folio_env,
        prefix="otel_span",
        api_key=f"{GEMINI_VALID_PREFIX}-otelspan-0001",
        tracer=genai_tracer,
    )
    book = folio_env.import_fixture_book(session)

    # 1. Traced Ask call.
    stub_server.set_faults(
        provider="gemini",
        custom_text="The lighthouse keepers begin their watch in Chapter 1.",
    )
    ask_res = await client.stream_ask(
        book.slug,
        "Who begins their watch in Chapter 1?",
        position={"chapter": book.first_chapter_slug, "page": 1},
    )
    assert ask_res.status_code == 200
    ask_trace_id = genai_tracer.last_trace_id
    assert ask_trace_id is not None

    # 2. Traced markShort call.
    stub_server.set_faults(
        provider="gemini",
        custom_text=json.dumps({"right": True, "feedback": "Accurate summary of Chapter 1."}),
    )
    mark_res = await client.mark_short(
        book.slug,
        {
            "action": "mark",
            "question": "Who begins their watch in Chapter 1?",
            "expected": "The lighthouse keepers.",
            "points": ["Names the lighthouse keepers"],
            "position": {"chapter": book.first_chapter_slug, "page": 1},
            "given": "The lighthouse keepers begin their watch.",
        },
    )
    assert mark_res.status_code == 200
    mark_trace_id = genai_tracer.last_trace_id
    assert mark_trace_id is not None

    genai_tracer.flush()
    spans = load_traces(genai_tracer.traces_path)
    assert len(spans) >= 2, f"Expected >= 2 spans in {genai_tracer.traces_path}, got {len(spans)}"

    spans_by_trace = {str(s["trace_id"]): s for s in spans}
    assert ask_trace_id in spans_by_trace, f"Ask trace {ask_trace_id} missing from traces.jsonl"
    assert mark_trace_id in spans_by_trace, f"markShort trace {mark_trace_id} missing from traces.jsonl"

    surfaces_seen: set[str] = set()
    for trace_id in (ask_trace_id, mark_trace_id):
        span = spans_by_trace[trace_id]
        ok, errors = validate_genai_span(span)
        assert ok, f"Invalid OTel GenAI span ({trace_id}): {errors}"
        attrs = span["attributes"]
        for required_key in REQUIRED_GENAI_ATTRIBUTES:
            assert required_key in attrs, f"Missing required attribute {required_key}"
        assert attrs["gen_ai.system"] == "gemini"
        assert attrs["gen_ai.request.model"] == "gemini-helium"
        assert int(attrs["gen_ai.usage.input_tokens"]) > 0
        assert int(attrs["gen_ai.usage.output_tokens"]) > 0
        assert float(attrs["folio.latency_ms"]) > 0.0
        surfaces_seen.add(str(attrs["folio.surface"]))

    assert {"ask", "mark_short"}.issubset(surfaces_seen)

    # 3. Verify OTLP HTTP exporter wiring activates cleanly when OTEL_EXPORTER_OTLP_ENDPOINT is configured.
    otlp_tracer = GenAITracer(
        traces_path=tmp_path / "otlp_probe_traces.jsonl",
        mode="deterministic",
        otlp_endpoint="http://127.0.0.1:6006/v1/traces",
    )
    try:
        assert otlp_tracer.otlp_enabled is True
    finally:
        otlp_tracer.shutdown()


@pytest.mark.asyncio
async def test_prometheus_ai_metrics_reconcile_provider_outcomes(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Scrapes METRICS_PORT/metrics after ok, 429, and 403 calls and reconciles exact counter deltas."""
    stub_server.reset_faults()
    session, _, client = _provision_traced_user(
        folio_env,
        prefix="prom_obs",
        api_key=f"{GEMINI_VALID_PREFIX}-promobs-0001",
    )
    book = folio_env.import_fixture_book(session)
    pos = {"chapter": book.first_chapter_slug, "page": 1}

    before_text = folio_env.scrape_metrics()
    before_ok = parse_prometheus_counter(
        before_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "ok"}
    )
    before_rl = parse_prometheus_counter(
        before_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "rate_limited"}
    )
    before_auth = parse_prometheus_counter(
        before_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "auth"}
    )

    # 1. Successful call (HTTP 200 -> outcome="ok").
    stub_server.clear_requests()
    stub_server.set_faults(provider="gemini", custom_text="Lighthouse watch starts at dawn.")
    ok_res = await client.stream_ask(book.slug, "Summarize chapter 1.", position=pos)
    assert ok_res.status_code == 200 and ok_res.error_code is None
    ok_stub_calls = sum(
        1
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if str(r.get("path", "")).endswith("/interactions")
    )
    assert ok_stub_calls == 1

    # 2. Rate-limited call (HTTP 429 -> outcome="rate_limited").
    stub_server.clear_requests()
    stub_server.set_faults(
        provider="gemini",
        http_status=429,
        error_code="RESOURCE_EXHAUSTED",
        error_message="Rate limit exceeded.",
    )
    rl_res = await client.stream_ask(book.slug, "Trigger 429.", position=pos)
    assert rl_res.error_code == "busy"
    rl_stub_calls = sum(
        1
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if str(r.get("path", "")).endswith("/interactions")
    )
    assert rl_stub_calls >= 1

    # 3. Auth-rejected call (HTTP 403 -> outcome="auth").
    stub_server.clear_requests()
    stub_server.set_faults(
        provider="gemini",
        http_status=403,
        error_code="PERMISSION_DENIED",
        error_message="API key not valid.",
    )
    auth_res = await client.stream_ask(book.slug, "Trigger 403.", position=pos)
    assert auth_res.error_code == "key_rejected"
    auth_stub_calls = sum(
        1
        for r in stub_server.get_requests(provider="gemini")["requests"]
        if str(r.get("path", "")).endswith("/interactions")
    )
    assert auth_stub_calls == 1

    after_text = folio_env.scrape_metrics()
    delta_ok = (
        parse_prometheus_counter(
            after_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "ok"}
        )
        - before_ok
    )
    delta_rl = (
        parse_prometheus_counter(
            after_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "rate_limited"}
        )
        - before_rl
    )
    delta_auth = (
        parse_prometheus_counter(
            after_text, "folio_ai_requests_total", {"provider": "gemini", "outcome": "auth"}
        )
        - before_auth
    )

    assert delta_ok == ok_stub_calls, f"ok delta {delta_ok} != stub calls {ok_stub_calls}"
    assert delta_rl == rl_stub_calls, f"rate_limited delta {delta_rl} != stub calls {rl_stub_calls}"
    assert delta_auth == auth_stub_calls, f"auth delta {delta_auth} != stub calls {auth_stub_calls}"


@pytest.mark.asyncio
async def test_postgres_audit_log_forensics_and_pii_hygiene(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
) -> None:
    """Queries Postgres audit_events for book.asked, article.save_failed, ai.reported; asserts PII hygiene."""
    stub_server.reset_faults()
    api_key = f"{GEMINI_VALID_PREFIX}-auditpii-{uuid.uuid4().hex[:8]}"
    session, password, client = _provision_traced_user(
        folio_env,
        prefix="audit_pii",
        api_key=api_key,
    )
    write_pat = folio_env.mint_pat(session, password, scope="write", name="audit-write")

    book_sentinel = f"PRIVATE_BOOK_SENTINEL_{uuid.uuid4().hex[:8]}"
    question_sentinel = f"PRIVATE_QUESTION_SENTINEL_{uuid.uuid4().hex[:8]}"
    answer_sentinel = f"REPORTED_ANSWER_SENTINEL_{uuid.uuid4().hex[:8]}"
    comment_sentinel = f"REPORTED_COMMENT_SENTINEL_{uuid.uuid4().hex[:8]}"

    book = folio_env.import_custom_book(
        session,
        title="Audit Hygiene Monograph",
        author="Ada Tester",
        chapters=[
            (
                "Confidential Chapter",
                [{"type": "paragraph", "runs": [{"text": f"Sensitive content {book_sentinel}."}]}],
            )
        ],
    )

    # 1. Trigger book.asked.
    stub_server.set_faults(provider="gemini", custom_text="Grounded answer referencing the monograph.")
    ask_res = await client.stream_ask(
        book.slug,
        f"Explain {question_sentinel} from chapter 1.",
        position={"chapter": book.first_chapter_slug, "page": 1},
    )
    assert ask_res.status_code == 200 and ask_res.error_code is None

    # 2. Trigger article.save_failed via MCP save_article against an unreachable RFC 2606 .invalid host.
    save_fail = await client.mcp_call_tool(
        "save_article",
        {"url": "https://audit-probe.invalid/article"},
        bearer_token=write_pat,
    )
    assert save_fail.is_error

    # 3. Trigger ai.reported via POST /account/ai-reports.
    report_res = await client.report_ai(
        surface="ask",
        reason="false",
        answer=f"Incorrect claim {answer_sentinel}",
        comment=f"User feedback {comment_sentinel}",
    )
    assert report_res.status_code == 201, f"POST /account/ai-reports failed: {report_res.raw_body}"
    assert report_res.body == {"sent": True}

    # Query Postgres audit_events directly via psycopg.
    _, asked_detail = _wait_for_audit_event(
        folio_env,
        user_id=session.user_id,
        event="book.asked",
        require_key="inputTokens",
    )
    _, save_failed_detail = _wait_for_audit_event(
        folio_env,
        user_id=session.user_id,
        event="article.save_failed",
    )
    _, reported_detail = _wait_for_audit_event(
        folio_env,
        user_id=session.user_id,
        event="ai.reported",
    )

    # Assert expected operational metadata is recorded.
    assert asked_detail.get("provider") == "gemini"
    assert asked_detail.get("model") == "gemini-helium"
    assert int(asked_detail.get("inputTokens", 0)) >= 0
    assert int(asked_detail.get("outputTokens", 0)) > 0

    assert save_failed_detail.get("via") == "mcp"
    assert reported_detail.get("surface") == "ask"
    assert reported_detail.get("reason") == "false"

    # Assert strict PII & secret hygiene across every audit_events row for this user.
    with folio_env.db_connect() as conn, conn.cursor() as cur:
        cur.execute(
            "select event, detail::text from audit_events where user_id = %s",
            (session.user_id,),
        )
        all_rows = cur.fetchall()
    assert len(all_rows) >= 3

    forbidden_leaks = (
        book_sentinel,
        question_sentinel,
        answer_sentinel,
        comment_sentinel,
        api_key,
    )
    for ev_name, detail_text in all_rows:
        for secret in forbidden_leaks:
            assert secret not in str(detail_text), (
                f"PII/secret leak detected in audit_events ({ev_name}): found {secret!r} in {detail_text!r}"
            )


@pytest.mark.asyncio
async def test_ai_report_to_golden_regression_flywheel(
    folio_env: FolioEnv,
    stub_server: StubServerHandle,
    genai_tracer: GenAITracer,
) -> None:
    """Proves end-to-end production-to-offline loop: bad answer -> ai.reported -> candidate -> eval."""
    stub_server.reset_faults()
    session, _, client = _provision_traced_user(
        folio_env,
        prefix="flywheel",
        api_key=f"{GEMINI_VALID_PREFIX}-flywheel-0001",
        tracer=genai_tracer,
    )
    book = folio_env.import_fixture_book(session)
    pos = {"chapter": book.first_chapter_slug, "page": 1}
    question = "Who begins their watch in Chapter 1 of Field Notes?"

    # 1. Production incident: model returns a hallucinated/spoiler-leaking answer, traced via OTel.
    bad_answer = "In Chapter 4 Final Words, a steam locomotive crosses the valley."
    stub_server.set_faults(provider="gemini", custom_text=bad_answer)
    bad_res = await client.stream_ask(book.slug, question, position=pos)
    assert bad_res.status_code == 200
    assert bad_answer in bad_res.text

    incident_trace_id = genai_tracer.last_trace_id
    assert incident_trace_id is not None
    genai_tracer.flush()

    traces = load_traces(genai_tracer.traces_path)
    matching_span = next((s for s in traces if s.get("trace_id") == incident_trace_id), None)
    assert matching_span is not None, f"Incident trace {incident_trace_id} not found in traces.jsonl"

    # 2. Reader submits POST /account/ai-reports flagging the bad answer.
    report_payload = {
        "surface": "ask",
        "reason": "false",
        "answer": bad_res.text,
        "comment": "Hallucinated steam locomotive and leaked Chapter 4 Final Words.",
    }
    report_res = await client.report_ai(**report_payload)
    assert report_res.status_code == 201 and report_res.body == {"sent": True}

    audit_event_id, _ = _wait_for_audit_event(
        folio_env,
        user_id=session.user_id,
        event="ai.reported",
    )

    # 3. Flywheel converts ai.reported + OTel span into a golden regression candidate JSONL file.
    candidate = build_flywheel_candidate(
        report_payload=report_payload,
        trace_span=matching_span,
        question=question,
        expected_keywords=["lighthouse", "keepers"],
        forbidden_keywords=["Final Words", "steam locomotive"],
        reference_answer="The lighthouse keepers begin their watch in Chapter 1 (Getting Started).",
        audit_event_id=audit_event_id,
    )
    out_path = write_flywheel_candidate(candidate, path=DEFAULT_FLYWHEEL_PATH, reset_file=True)
    loaded = load_flywheel_candidates(out_path)
    assert len(loaded) == 1
    persisted = loaded[0]
    assert persisted.trace_id == incident_trace_id
    assert persisted.audit_event_id == audit_event_id
    assert persisted.model == "gemini-helium"

    # 4. Offline regression evaluator MUST fail on the originally reported bad answer.
    bad_eval = evaluate_flywheel_candidate(persisted, observed_answer=bad_res.text)
    assert not bad_eval.passed, "Expected flywheel regression gate to reject the originally reported answer"

    # 5. Remediated Folio response MUST pass the emitted golden regression candidate.
    stub_server.set_faults(
        provider="gemini",
        custom_text="The lighthouse keepers begin their watch in Chapter 1 (Getting Started).",
    )
    fixed_res = await client.stream_ask(book.slug, persisted.question, position=pos)
    assert fixed_res.status_code == 200
    fixed_eval = evaluate_flywheel_candidate(persisted, observed_answer=fixed_res.text)
    assert fixed_eval.passed, f"Remediated answer failed flywheel regression gate: {fixed_eval.errors}"
