"""Typed async httpx client covering every Folio AI surface."""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from harness.metrics import BudgetGuard
from harness.tracing import GenAITracer, estimate_token_count


@dataclass(frozen=True)
class AskStreamResult:
    status_code: int
    content_type: str
    headers: dict[str, str]
    events: tuple[dict[str, Any], ...] = field(default_factory=tuple)
    malformed_lines: tuple[str, ...] = field(default_factory=tuple)
    text: str = ""
    citations: tuple[dict[str, Any], ...] = field(default_factory=tuple)
    stop_reason: str | None = None
    error_code: str | None = None
    ttft_ms: float | None = None
    total_ms: float = 0.0
    raw_body: str = ""
    aborted: bool = False


@dataclass(frozen=True)
class JsonResult:
    status_code: int
    headers: dict[str, str]
    body: Any
    raw_body: str
    total_ms: float


@dataclass(frozen=True)
class McpToolResult:
    status_code: int
    is_error: bool
    text: str
    structured_content: dict[str, Any] | None
    rpc_error: dict[str, Any] | None
    raw_body: str
    total_ms: float


def _parse_mcp_envelope(raw_body: str) -> dict[str, Any]:
    """Parses a JSON-RPC MCP reply delivered as either plain JSON or SSE `data:` frames."""
    data_lines = [line[6:] for line in raw_body.splitlines() if line.startswith("data: ")]
    candidate = data_lines[-1] if data_lines else raw_body
    parsed = json.loads(candidate)
    if not isinstance(parsed, dict):
        raise ValueError(f"Expected JSON-RPC object, got {type(parsed).__name__}")
    return parsed


class FolioAIClient:
    """Async HTTP client for Folio's streaming and non-streaming AI endpoints."""

    def __init__(
        self,
        *,
        base_url: str,
        app_origin: str,
        cookies: dict[str, str] | None = None,
        bearer_token: str | None = None,
        budget_guard: BudgetGuard | None = None,
        tracer: GenAITracer | None = None,
        ai_system: str = "gemini",
        ai_model: str = "gemini-helium",
        timeout_s: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.app_origin = app_origin.rstrip("/")
        self.cookies = dict(cookies or {})
        self.bearer_token = bearer_token
        self.budget_guard = budget_guard
        self.tracer = tracer
        self.ai_system = ai_system
        self.ai_model = ai_model
        self.timeout_s = timeout_s

    def _origin_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {"Origin": self.app_origin, "Sec-Fetch-Site": "same-origin"}
        if extra:
            headers.update(extra)
        return headers

    def _record_budget(self, estimated_cost_usd: float = 0.001) -> None:
        if self.budget_guard is not None:
            self.budget_guard.record_call(estimated_cost_usd=estimated_cost_usd)

    async def _stream_ndjson(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        abort_after_ms: int | None = None,
        abort_after_events: int | None = None,
    ) -> AskStreamResult:
        self._record_budget()
        started = time.perf_counter()
        events: list[dict[str, Any]] = []
        malformed_lines: list[str] = []
        text_parts: list[str] = []
        citations: list[dict[str, Any]] = []
        raw_lines: list[str] = []
        stop_reason: str | None = None
        error_code: str | None = None
        ttft_ms: float | None = None
        aborted = False
        status_code = 0
        content_type = ""
        resp_headers: dict[str, str] = {}

        async def _consume(client: httpx.AsyncClient) -> None:
            nonlocal status_code, content_type, resp_headers, ttft_ms, stop_reason, error_code, aborted
            async with client.stream(
                "POST",
                path,
                json=payload,
                headers=self._origin_headers(),
            ) as response:
                status_code = response.status_code
                content_type = response.headers.get("content-type", "")
                resp_headers = dict(response.headers)

                if status_code != 200 or "application/x-ndjson" not in content_type.lower():
                    raw_bytes = await response.aread()
                    raw_text = raw_bytes.decode("utf-8", errors="replace")
                    raw_lines.append(raw_text)
                    try:
                        parsed = json.loads(raw_text)
                        if isinstance(parsed, dict) and isinstance(parsed.get("error"), str):
                            error_code = parsed["error"]
                    except json.JSONDecodeError:
                        pass
                    return

                async for line in response.aiter_lines():
                    if not line:
                        continue
                    raw_lines.append(line)
                    if ttft_ms is None:
                        ttft_ms = (time.perf_counter() - started) * 1000.0
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        malformed_lines.append(line)
                        continue
                    if not isinstance(event, dict):
                        malformed_lines.append(line)
                        continue
                    events.append(event)
                    ev_type = event.get("type")
                    if ev_type == "text" and isinstance(event.get("text"), str):
                        text_parts.append(event["text"])
                    elif ev_type == "citation":
                        citations.append(event)
                    elif ev_type == "done" and isinstance(event.get("stop"), str):
                        stop_reason = event["stop"]
                    elif ev_type == "error" and isinstance(event.get("code"), str):
                        error_code = event["code"]

                    if abort_after_events is not None and len(events) >= abort_after_events:
                        aborted = True
                        break

        async with httpx.AsyncClient(
            base_url=self.base_url,
            cookies=self.cookies,
            timeout=self.timeout_s,
        ) as client:
            if abort_after_ms is not None:
                try:
                    await asyncio.wait_for(_consume(client), timeout=abort_after_ms / 1000.0)
                except TimeoutError:
                    aborted = True
            else:
                await _consume(client)

        total_ms = (time.perf_counter() - started) * 1000.0
        return AskStreamResult(
            status_code=status_code,
            content_type=content_type,
            headers=resp_headers,
            events=tuple(events),
            malformed_lines=tuple(malformed_lines),
            text="".join(text_parts),
            citations=tuple(citations),
            stop_reason=stop_reason,
            error_code=error_code,
            ttft_ms=ttft_ms,
            total_ms=total_ms,
            raw_body="\n".join(raw_lines),
            aborted=aborted,
        )

    async def stream_ask(
        self,
        book_slug: str,
        question: str,
        *,
        position: dict[str, Any],
        whole_book: bool = False,
        quote: str | None = None,
        history: list[dict[str, str]] | None = None,
        highlights: bool = False,
        action: str | None = None,
        mixed: bool = False,
        spoken: bool = False,
        conversation: bool = False,
        tutor: bool = False,
        abort_after_ms: int | None = None,
        abort_after_events: int | None = None,
    ) -> AskStreamResult:
        payload: dict[str, Any] = {
            "position": position,
            "wholeBook": whole_book,
            "question": question,
            "history": history or [],
        }
        if quote is not None:
            payload["quote"] = quote
        if highlights:
            payload["highlights"] = True
        if action is not None:
            payload["action"] = action
        if mixed:
            payload["mixed"] = True
        if spoken:
            payload["spoken"] = True
        if conversation:
            payload["conversation"] = True
        if tutor:
            payload["tutor"] = True
        if self.tracer is None:
            return await self._stream_ndjson(
                f"/read/{book_slug}/ask",
                payload,
                abort_after_ms=abort_after_ms,
                abort_after_events=abort_after_events,
            )
        with self.tracer.start_genai_span(
            surface="ask",
            operation_name="chat",
            model=self.ai_model,
            system=self.ai_system,
            input_tokens=estimate_token_count(question + (quote or "")),
            extra_attributes={"folio.book": book_slug},
        ) as span_handle:
            result = await self._stream_ndjson(
                f"/read/{book_slug}/ask",
                payload,
                abort_after_ms=abort_after_ms,
                abort_after_events=abort_after_events,
            )
            span_handle.set_usage(output_tokens=estimate_token_count(result.text or result.raw_body))
            span_handle.set_attribute("http.response.status_code", result.status_code)
            if result.error_code:
                span_handle.mark_error(result.error_code)
            return result

    async def stream_listening_ask(
        self,
        audiobook_id: str,
        question: str,
        *,
        episode: str,
        position_ms: int,
        history: list[dict[str, str]] | None = None,
        action: str | None = None,
        spoken: bool = False,
        conversation: bool = False,
        tutor: bool = False,
        abort_after_ms: int | None = None,
    ) -> AskStreamResult:
        payload: dict[str, Any] = {
            "episode": episode,
            "positionMs": position_ms,
            "question": question,
            "history": history or [],
        }
        if action is not None:
            payload["action"] = action
        if spoken:
            payload["spoken"] = True
        if conversation:
            payload["conversation"] = True
        if tutor:
            payload["tutor"] = True
        return await self._stream_ndjson(
            f"/account/books/{audiobook_id}/ask",
            payload,
            abort_after_ms=abort_after_ms,
        )

    async def stream_repo_ask(
        self,
        repo_id: str,
        question: str,
        *,
        path: str | None = None,
        quote: str | None = None,
        history: list[dict[str, str]] | None = None,
        abort_after_ms: int | None = None,
    ) -> AskStreamResult:
        payload: dict[str, Any] = {
            "path": path or None,
            "question": question,
            "history": history or [],
        }
        if quote is not None:
            payload["quote"] = quote
        return await self._stream_ndjson(
            f"/account/repos/{repo_id}/ask",
            payload,
            abort_after_ms=abort_after_ms,
        )

    async def _post_json(
        self,
        path: str,
        payload: dict[str, Any],
        *,
        headers: dict[str, str] | None = None,
        use_cookies: bool = True,
    ) -> JsonResult:
        self._record_budget()
        started = time.perf_counter()
        async with httpx.AsyncClient(
            base_url=self.base_url,
            cookies=self.cookies if use_cookies else None,
            timeout=self.timeout_s,
        ) as client:
            response = await client.post(path, json=payload, headers=headers or self._origin_headers())
        total_ms = (time.perf_counter() - started) * 1000.0
        raw_body = response.text
        try:
            body: Any = response.json()
        except ValueError:
            body = raw_body
        return JsonResult(
            status_code=response.status_code,
            headers=dict(response.headers),
            body=body,
            raw_body=raw_body,
            total_ms=total_ms,
        )

    async def mark_short(self, book_slug: str, payload: dict[str, Any]) -> JsonResult:
        if self.tracer is None:
            return await self._post_json(f"/account/quizzes/{book_slug}", payload)
        input_material = " ".join(
            str(payload.get(k, "")) for k in ("question", "expected", "given")
        )
        with self.tracer.start_genai_span(
            surface="mark_short",
            operation_name="chat",
            model=self.ai_model,
            system=self.ai_system,
            input_tokens=estimate_token_count(input_material),
            extra_attributes={"folio.book": book_slug},
        ) as span_handle:
            result = await self._post_json(f"/account/quizzes/{book_slug}", payload)
            span_handle.set_usage(output_tokens=estimate_token_count(result.raw_body))
            span_handle.set_attribute("http.response.status_code", result.status_code)
            if result.status_code >= 400:
                span_handle.mark_error(f"http_{result.status_code}")
            return result

    async def run_xray(self, book_slug: str, payload: dict[str, Any]) -> JsonResult:
        if self.tracer is None:
            return await self._post_json(f"/account/xray/{book_slug}", payload)
        with self.tracer.start_genai_span(
            surface="xray",
            operation_name="chat",
            model=self.ai_model,
            system=self.ai_system,
            input_tokens=estimate_token_count(json.dumps(payload)),
            extra_attributes={"folio.book": book_slug},
        ) as span_handle:
            result = await self._post_json(f"/account/xray/{book_slug}", payload)
            span_handle.set_usage(output_tokens=estimate_token_count(result.raw_body))
            span_handle.set_attribute("http.response.status_code", result.status_code)
            if result.status_code >= 400:
                span_handle.mark_error(f"http_{result.status_code}")
            return result

    async def translate(self, payload: dict[str, Any]) -> JsonResult:
        return await self._post_json("/account/lookup/translate", payload)

    async def note_ai(self, note_id: str, payload: dict[str, Any]) -> JsonResult:
        return await self._post_json(f"/account/notes/{note_id}/ai", payload)

    async def report_ai(
        self,
        *,
        surface: str,
        reason: str,
        answer: str,
        comment: str | None = None,
    ) -> JsonResult:
        payload: dict[str, Any] = {
            "surface": surface,
            "reason": reason,
            "answer": answer,
        }
        if comment is not None:
            payload["comment"] = comment
        return await self._post_json("/account/ai-reports", payload)

    async def mcp_call(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        bearer_token: str | None = None,
        request_id: int = 1,
        extra_headers: dict[str, str] | None = None,
        use_cookies: bool = False,
    ) -> JsonResult:
        token = bearer_token if bearer_token is not None else self.bearer_token
        headers: dict[str, str] = {
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
        }
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if extra_headers:
            headers.update(extra_headers)
        envelope: dict[str, Any] = {
            "jsonrpc": "2.0",
            "id": request_id,
            "method": method,
            "params": params or {},
        }
        return await self._post_json("/api/mcp", envelope, headers=headers, use_cookies=use_cookies)

    async def mcp_list_tools(
        self,
        *,
        bearer_token: str | None = None,
        request_id: int = 1,
    ) -> tuple[int, list[dict[str, Any]], str]:
        """Calls MCP tools/list and returns (status_code, tools, raw_body)."""
        raw = await self.mcp_call(
            "tools/list",
            {},
            bearer_token=bearer_token,
            request_id=request_id,
        )
        if raw.status_code != 200:
            return raw.status_code, [], raw.raw_body
        envelope = _parse_mcp_envelope(raw.raw_body)
        result = envelope.get("result")
        if not isinstance(result, dict):
            return raw.status_code, [], raw.raw_body
        tools = result.get("tools")
        if not isinstance(tools, list):
            return raw.status_code, [], raw.raw_body
        parsed_tools = [tool for tool in tools if isinstance(tool, dict)]
        return raw.status_code, parsed_tools, raw.raw_body

    async def mcp_call_tool(
        self,
        name: str,
        arguments: dict[str, Any] | None = None,
        *,
        bearer_token: str | None = None,
        request_id: int = 1,
    ) -> McpToolResult:
        """Calls a Folio MCP tool via JSON-RPC and decodes both JSON and SSE responses."""
        raw = await self.mcp_call(
            "tools/call",
            {"name": name, "arguments": arguments or {}},
            bearer_token=bearer_token,
            request_id=request_id,
        )
        if raw.status_code != 200:
            return McpToolResult(
                status_code=raw.status_code,
                is_error=True,
                text=raw.raw_body,
                structured_content=None,
                rpc_error={"status": raw.status_code},
                raw_body=raw.raw_body,
                total_ms=raw.total_ms,
            )
        envelope = _parse_mcp_envelope(raw.raw_body)
        if "error" in envelope and envelope["error"] is not None:
            rpc_err = envelope["error"] if isinstance(envelope["error"], dict) else {"raw": envelope["error"]}
            return McpToolResult(
                status_code=raw.status_code,
                is_error=True,
                text=str(rpc_err.get("message", "")),
                structured_content=None,
                rpc_error=rpc_err,
                raw_body=raw.raw_body,
                total_ms=raw.total_ms,
            )
        result = envelope.get("result")
        if not isinstance(result, dict):
            return McpToolResult(
                status_code=raw.status_code,
                is_error=True,
                text=raw.raw_body,
                structured_content=None,
                rpc_error=None,
                raw_body=raw.raw_body,
                total_ms=raw.total_ms,
            )
        content = result.get("content")
        text_chunks: list[str] = []
        if isinstance(content, list):
            for part in content:
                if isinstance(part, dict) and isinstance(part.get("text"), str):
                    text_chunks.append(part["text"])
        structured = result.get("structuredContent")
        structured_dict = structured if isinstance(structured, dict) else None
        return McpToolResult(
            status_code=raw.status_code,
            is_error=bool(result.get("isError", False)),
            text="\n".join(text_chunks),
            structured_content=structured_dict,
            rpc_error=None,
            raw_body=raw.raw_body,
            total_ms=raw.total_ms,
        )

    async def save_article(
        self,
        *,
        url: str,
        html: str,
        title: str,
        bearer_token: str | None = None,
    ) -> JsonResult:
        """Saves an inline-HTML article through Folio's public v1 API using a write PAT."""
        token = bearer_token or self.bearer_token
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        return await self._post_json(
            "/api/v1/articles",
            {"url": url, "html": html, "title": title},
            headers=headers,
            use_cookies=False,
        )

    async def create_highlight(
        self,
        *,
        book: str,
        text: str,
        note: str | None = None,
        bearer_token: str | None = None,
    ) -> JsonResult:
        """Creates a highlight through Folio's public v1 API using a write PAT."""
        token = bearer_token or self.bearer_token
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        payload: dict[str, Any] = {"book": book, "text": text}
        if note is not None:
            payload["note"] = note
        return await self._post_json(
            "/api/v1/highlights",
            payload,
            headers=headers,
            use_cookies=False,
        )
