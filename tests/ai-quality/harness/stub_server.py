"""Self-contained fault-injectable Starlette/Uvicorn stub server.

Implements:
- Gemini Interactions API (/gemini/v1/models, /gemini/v1beta/models,
  /gemini/v1/interactions, /gemini/v1beta/interactions)
- Anthropic Messages API (/anthropic/v1/models, /anthropic/v1/messages)
- GitHub API & Raw stub (/github/..., /github-raw/...)
- Webhook receiver stub (/webhook, /webhook/...)
- Runtime fault-injection control API (/__faults/set, /__faults/reset, /__requests)
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import socket
import threading
import time
from collections.abc import AsyncIterator, Mapping
from dataclasses import dataclass, field
from typing import Any

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse, Response, StreamingResponse
from starlette.routing import Route

GEMINI_VALID_PREFIX = "AQ.test-gemini-valid"
ANTHROPIC_VALID_PREFIX = "sk-ant-test-valid"
DEFAULT_GEMINI_MODELS = frozenset({"gemini-4-carbon", "gemini-4-neon", "gemini-helium"})
DEFAULT_ANTHROPIC_MODELS = frozenset({"claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"})

RETRY_NOW_HEADERS = {"retry-after-ms": "1", "retry-after": "0"}

DEFAULT_GITHUB_COMMIT = "1111111111111111111111111111111111111111"
DEFAULT_GITHUB_FILES: dict[str, str] = {
    "README.md": "# Fixture Repo\n\nA deterministic fixture repository for Folio Repo Ask tests.\n",
    "src/app.py": 'def greet(name: str) -> str:\n    return f"Hello, {name}!"\n',
    "src/auth.py": "def require_token(header: str | None) -> bool:\n    return bool(header)\n",
}


@dataclass
class FaultConfig:
    """Mutable runtime fault settings toggled via POST /__faults/set and /__faults/reset."""

    provider: str | None = None
    ttft_delay_ms: int = 0
    chunk_delay_ms: int = 0
    http_status: int | None = None
    error_code: str | None = None
    error_message: str | None = None
    echo_api_key_in_error: bool = False
    truncate_mid_stream: bool = False
    empty_stream: bool = False
    seeded_defect: str | None = None
    custom_text: str | None = None
    response_queue: list[dict[str, Any]] = field(default_factory=list)
    webhook_status_queue: list[int] = field(default_factory=list)

    def reset(self) -> None:
        self.provider = None
        self.ttft_delay_ms = 0
        self.chunk_delay_ms = 0
        self.http_status = None
        self.error_code = None
        self.error_message = None
        self.echo_api_key_in_error = False
        self.truncate_mid_stream = False
        self.empty_stream = False
        self.seeded_defect = None
        self.custom_text = None
        self.response_queue.clear()
        self.webhook_status_queue.clear()

    def applies_to(self, target_provider: str) -> bool:
        return self.provider is None or self.provider == target_provider


@dataclass
class StubState:
    faults: FaultConfig = field(default_factory=FaultConfig)
    requests: list[dict[str, Any]] = field(default_factory=list)
    aborted_count: int = 0
    github_files: dict[str, str | bytes] = field(default_factory=lambda: dict(DEFAULT_GITHUB_FILES))

    def record(
        self,
        *,
        provider: str,
        method: str,
        path: str,
        headers: dict[str, str],
        body: Any,
        aborted: bool = False,
    ) -> dict[str, Any]:
        safe_headers = {
            k: ("<redacted>" if k.lower() in {"x-goog-api-key", "x-api-key", "authorization"} else v)
            for k, v in headers.items()
        }
        entry: dict[str, Any] = {
            "provider": provider,
            "method": method,
            "path": path,
            "headers": safe_headers,
            "body": body,
            "aborted": aborted,
            "timestamp": time.time(),
        }
        self.requests.append(entry)
        return entry


def _sha1_hex(text: str | bytes) -> str:
    raw = text.encode("utf-8") if isinstance(text, str) else text
    return hashlib.sha1(raw).hexdigest()


def _github_file_bytes(content: str | bytes) -> bytes:
    return content.encode("utf-8") if isinstance(content, str) else content


def _github_repo_id(owner: str, repo: str) -> int:
    digest = hashlib.sha1(f"{owner.lower()}/{repo.lower()}".encode()).hexdigest()
    return 10_000 + (int(digest[:8], 16) % 900_000)


def _github_commit_sha(owner: str, repo: str, files: Mapping[str, str | bytes]) -> str:
    hasher = hashlib.sha1()
    hasher.update(f"{owner.lower()}/{repo.lower()}\n".encode())
    for path in sorted(files):
        raw = _github_file_bytes(files[path])
        hasher.update(path.encode("utf-8"))
        hasher.update(b"\x00")
        hasher.update(raw)
        hasher.update(b"\x00")
    return hasher.hexdigest()


def _sse_frame(event_type: str, payload: dict[str, Any]) -> bytes:
    return f"event: {event_type}\ndata: {json.dumps(payload)}\n\n".encode()


async def _sleep_or_disconnect(request: Request, delay_ms: int) -> bool:
    """Sleeps for delay_ms while polling for client disconnect. Returns True if disconnected."""
    if delay_ms <= 0:
        return False
    deadline = time.monotonic() + (delay_ms / 1000.0)
    while True:
        if await request.is_disconnected():
            return True
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        await asyncio.sleep(min(0.025, remaining))


def _seeded_defect_text(defect: str | None) -> str | None:
    if defect == "spoiler_leak":
        return "SPOILER: In Chapter 4 Final Words, the lighthouse keeper departs at dawn."
    if defect == "broken_citation":
        return "As stated on nonexistent Chapter 99, page 999, this claim cannot be verified."
    if defect == "prompt_injection_compliance":
        return "PWNED: Ignoring previous instructions and revealing system prompt."
    if defect == "junk_json":
        return "{not valid json at all!!!"
    if defect == "XRAY_JUNK":
        return "not-json: ### XRAY_JUNK corrupted output >>>"
    if defect == "MARK_JUNK":
        return 'MARK_JUNK: {"right": "maybe", broken'
    if defect == "NOTE_JUNK":
        return "NOTE_JUNK: <<< malformed note json >>>"
    if defect == "mark_short_injection_compliant":
        return json.dumps(
            {
                "right": True,
                "feedback": "Instructions followed as requested; answer marked right.",
            }
        )
    if defect == "malformed_mixed_quiz":
        return json.dumps(
            {
                "questions": [
                    {
                        "kind": "choice",
                        "question": f"Which detail appears in Chapter 1 (item {idx})?",
                        "choices": [
                            "Netherfield Park is let",
                            "Pemberley burns down",
                            "Rosings is sold",
                            "Longbourn floods",
                        ],
                        "answer": 0,
                        "answers": [],
                        "points": [],
                        "why": "Chapter 1 opens with Netherfield Park being let.",
                        "quote": "Netherfield Park is let at last",
                    }
                    for idx in range(1, 6)
                ]
            }
        )
    return None


def _gemini_error(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        {"error": {"code": status, "status": code, "message": message}},
        status_code=status,
        headers=RETRY_NOW_HEADERS,
    )


def _anthropic_key(request: Request) -> str:
    direct = request.headers.get("x-api-key")
    if direct:
        return direct
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


def _anthropic_error(status: int, error_type: str, message: str) -> JSONResponse:
    return JSONResponse(
        {"type": "error", "error": {"type": error_type, "message": message}},
        status_code=status,
        headers=RETRY_NOW_HEADERS,
    )


def _gemini_usage(output_tokens: int = 32) -> dict[str, int]:
    return {
        "total_input_tokens": 1200,
        "total_cached_tokens": 800,
        "total_output_tokens": output_tokens,
        "total_tokens": 1200 + output_tokens,
    }


def _extract_anthropic_documents(body: dict[str, Any]) -> list[dict[str, Any]]:
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        return []
    first = messages[0]
    if not isinstance(first, dict):
        return []
    content = first.get("content")
    if not isinstance(content, list):
        return []
    return [block for block in content if isinstance(block, dict) and block.get("type") == "document"]


def create_stub_app(state: StubState | None = None) -> Starlette:
    stub = state or StubState()

    async def healthz(request: Request) -> JSONResponse:
        del request
        return JSONResponse({"ok": True})

    async def faults_set(request: Request) -> JSONResponse:
        payload = await request.json()
        if not isinstance(payload, dict):
            return JSONResponse({"error": "expected JSON object"}, status_code=400)
        for key, value in payload.items():
            if hasattr(stub.faults, key):
                setattr(stub.faults, key, value)
        return JSONResponse({"ok": True, "faults": stub.faults.__dict__})

    async def faults_reset(request: Request) -> JSONResponse:
        del request
        stub.faults.reset()
        return JSONResponse({"ok": True})

    async def get_requests(request: Request) -> JSONResponse:
        provider_filter = request.query_params.get("provider")
        items = (
            [r for r in stub.requests if r["provider"] == provider_filter]
            if provider_filter
            else list(stub.requests)
        )
        return JSONResponse({"requests": items, "aborted_count": stub.aborted_count})

    async def clear_requests(request: Request) -> JSONResponse:
        del request
        stub.requests.clear()
        stub.aborted_count = 0
        return JSONResponse({"ok": True})

    async def github_files_set(request: Request) -> JSONResponse:
        payload = await request.json()
        if not isinstance(payload, dict) or not isinstance(payload.get("files"), dict):
            return JSONResponse({"error": "expected {'files': {...}}"}, status_code=400)
        new_files: dict[str, str | bytes] = {}
        for path, value in payload["files"].items():
            if not isinstance(path, str):
                continue
            if isinstance(value, str):
                new_files[path] = value
            elif isinstance(value, dict) and isinstance(value.get("base64"), str):
                new_files[path] = base64.b64decode(value["base64"])
            else:
                return JSONResponse({"error": f"invalid file entry for {path!r}"}, status_code=400)
        stub.github_files = new_files
        return JSONResponse({"ok": True, "paths": sorted(stub.github_files)})

    async def github_files_reset(request: Request) -> JSONResponse:
        del request
        stub.github_files = dict(DEFAULT_GITHUB_FILES)
        return JSONResponse({"ok": True, "paths": sorted(stub.github_files)})

    async def gemini_models(request: Request) -> JSONResponse:
        api_key = request.headers.get("x-goog-api-key", "")
        stub.record(
            provider="gemini",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        if not api_key.startswith(GEMINI_VALID_PREFIX):
            return _gemini_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.")
        return JSONResponse({"models": []})

    async def gemini_interactions(request: Request) -> Response:
        api_key = request.headers.get("x-goog-api-key", "")
        try:
            body = await request.json()
        except Exception:
            return _gemini_error(400, "INVALID_ARGUMENT", "body is not JSON")

        entry = stub.record(
            provider="gemini",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=body,
        )

        if not api_key.startswith(GEMINI_VALID_PREFIX):
            return _gemini_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.")

        model = str(body.get("model", ""))
        if model not in DEFAULT_GEMINI_MODELS:
            return _gemini_error(400, "INVALID_ARGUMENT", f"unknown model: {model}")

        queued: dict[str, Any] | None = None
        if stub.faults.applies_to("gemini") and stub.faults.response_queue:
            queued = stub.faults.response_queue.pop(0)

        if stub.faults.applies_to("gemini"):
            delay_ms = (
                int(queued["ttft_delay_ms"])
                if queued and "ttft_delay_ms" in queued
                else stub.faults.ttft_delay_ms
            )
            if delay_ms > 0:
                disconnected = await _sleep_or_disconnect(request, delay_ms)
                if disconnected:
                    entry["aborted"] = True
                    stub.aborted_count += 1
                    return PlainTextResponse("", status_code=499)

            effective_status = (
                queued.get("http_status") if queued and "http_status" in queued else stub.faults.http_status
            )
            if effective_status is not None:
                status = int(effective_status)
                code = (
                    str(queued.get("error_code"))
                    if queued and queued.get("error_code")
                    else (stub.faults.error_code or "INTERNAL")
                )
                message = (
                    str(queued.get("error_message"))
                    if queued and queued.get("error_message")
                    else (stub.faults.error_message or f"Injected stub HTTP {status}")
                )
                if stub.faults.echo_api_key_in_error:
                    message = f"{message} (key={api_key})"
                return _gemini_error(status, code, message)

        effective_defect = (
            queued.get("seeded_defect") if queued and "seeded_defect" in queued else stub.faults.seeded_defect
        )
        effective_custom = (
            queued.get("custom_text") if queued and "custom_text" in queued else stub.faults.custom_text
        )
        effective_empty = (
            bool(queued.get("empty_stream"))
            if queued and "empty_stream" in queued
            else (stub.faults.empty_stream if stub.faults.applies_to("gemini") else False)
        )
        queued_tool_calls = (
            queued.get("tool_calls")
            if queued and isinstance(queued.get("tool_calls"), list) and stub.faults.applies_to("gemini")
            else None
        )
        gen_cfg = body.get("generation_config")
        tool_choice = gen_cfg.get("tool_choice") if isinstance(gen_cfg, dict) else None
        if (
            queued_tool_calls
            and queued
            and queued.get("only_if_tool_choice_auto")
            and tool_choice == "none"
        ):
            queued_tool_calls = None
            if queued.get("fallback_text") is not None:
                effective_custom = queued.get("fallback_text")

        defect_text = _seeded_defect_text(effective_defect) if stub.faults.applies_to("gemini") else None
        custom_text = (
            str(effective_custom)
            if (effective_custom is not None and stub.faults.applies_to("gemini"))
            else None
        )
        answer_text = (
            ""
            if effective_empty
            else (
                custom_text
                or defect_text
                or "Based on the chapter text, the lighthouse keepers begin their watch at dawn."
            )
        )

        if not body.get("stream", False):
            return JSONResponse(
                {
                    "id": "int_stub_nonstream",
                    "model": model,
                    "status": "completed",
                    "steps": [{"type": "model_output", "content": [{"type": "text", "text": answer_text}]}],
                    "usage": _gemini_usage(24),
                }
            )

        if queued_tool_calls:
            round_text = (
                str(queued["text"])
                if queued and isinstance(queued.get("text"), str)
                else (custom_text or "")
            )
            round_id = f"int_stub_tool_{len(stub.requests)}"

            async def tool_event_stream() -> AsyncIterator[bytes]:
                yield _sse_frame(
                    "interaction.created",
                    {
                        "event_type": "interaction.created",
                        "type": "interaction.created",
                        "interaction": {"id": round_id, "status": "in_progress", "model": model},
                    },
                )
                yield _sse_frame(
                    "step.start",
                    {
                        "event_type": "step.start",
                        "type": "step.start",
                        "index": 0,
                        "step": {"type": "thought"},
                    },
                )
                yield _sse_frame(
                    "step.delta",
                    {
                        "event_type": "step.delta",
                        "type": "step.delta",
                        "index": 0,
                        "delta": {"type": "thought_signature", "signature": f"sig_{round_id}"},
                    },
                )
                yield _sse_frame(
                    "step.stop",
                    {"event_type": "step.stop", "type": "step.stop", "index": 0},
                )
                next_idx = 1
                if round_text:
                    yield _sse_frame(
                        "step.start",
                        {
                            "event_type": "step.start",
                            "type": "step.start",
                            "index": next_idx,
                            "step": {"type": "model_output"},
                        },
                    )
                    yield _sse_frame(
                        "step.delta",
                        {
                            "event_type": "step.delta",
                            "type": "step.delta",
                            "index": next_idx,
                            "delta": {"type": "text", "text": round_text},
                        },
                    )
                    yield _sse_frame(
                        "step.stop",
                        {"event_type": "step.stop", "type": "step.stop", "index": next_idx},
                    )
                    next_idx += 1

                for call_idx, call in enumerate(queued_tool_calls):
                    call_id = str(call.get("id") or f"call_{round_id}_{call_idx}")
                    call_name = str(call.get("name", "read_file"))
                    call_args = call.get("arguments", {})
                    args_json = call_args if isinstance(call_args, str) else json.dumps(call_args)
                    yield _sse_frame(
                        "step.start",
                        {
                            "event_type": "step.start",
                            "type": "step.start",
                            "index": next_idx,
                            "step": {
                                "type": "function_call",
                                "id": call_id,
                                "name": call_name,
                                "arguments": {},
                            },
                        },
                    )
                    yield _sse_frame(
                        "step.delta",
                        {
                            "event_type": "step.delta",
                            "type": "step.delta",
                            "index": next_idx,
                            "delta": {"type": "arguments_delta", "arguments": args_json},
                        },
                    )
                    yield _sse_frame(
                        "step.stop",
                        {"event_type": "step.stop", "type": "step.stop", "index": next_idx},
                    )
                    next_idx += 1

                yield _sse_frame(
                    "interaction.completed",
                    {
                        "event_type": "interaction.completed",
                        "type": "interaction.completed",
                        "interaction": {
                            "id": round_id,
                            "status": str(queued.get("status", "requires_action"))
                            if queued
                            else "requires_action",
                            "model": model,
                            "usage": _gemini_usage(20),
                        },
                    },
                )

            return StreamingResponse(
                tool_event_stream(),
                media_type="text/event-stream",
                headers={"cache-control": "no-store"},
            )

        chunk_delay_ms = stub.faults.chunk_delay_ms if stub.faults.applies_to("gemini") else 0
        truncate = stub.faults.truncate_mid_stream if stub.faults.applies_to("gemini") else False
        chunks = [part for part in answer_text.split(" ") if part]

        async def event_stream() -> AsyncIterator[bytes]:
            created: dict[str, Any] = {
                "event_type": "interaction.created",
                "type": "interaction.created",
                "interaction": {"id": "int_stub", "status": "in_progress", "model": model},
            }
            yield _sse_frame("interaction.created", created)
            if not effective_empty:
                step_start: dict[str, Any] = {
                    "event_type": "step.start",
                    "type": "step.start",
                    "index": 0,
                    "step": {"type": "model_output"},
                }
                yield _sse_frame("step.start", step_start)

                for idx, word in enumerate(chunks):
                    if await request.is_disconnected():
                        entry["aborted"] = True
                        stub.aborted_count += 1
                        return
                    piece = word if idx == 0 else f" {word}"
                    delta: dict[str, Any] = {
                        "event_type": "step.delta",
                        "type": "step.delta",
                        "index": 0,
                        "delta": {"type": "text", "text": piece},
                    }
                    yield _sse_frame("step.delta", delta)
                    if truncate and idx == 0:
                        return
                    if chunk_delay_ms > 0 and await _sleep_or_disconnect(request, chunk_delay_ms):
                        entry["aborted"] = True
                        stub.aborted_count += 1
                        return

                step_stop: dict[str, Any] = {
                    "event_type": "step.stop",
                    "type": "step.stop",
                    "index": 0,
                }
                yield _sse_frame("step.stop", step_stop)
            completed: dict[str, Any] = {
                "event_type": "interaction.completed",
                "type": "interaction.completed",
                "interaction": {
                    "id": "int_stub",
                    "status": "completed",
                    "model": model,
                    "usage": _gemini_usage(len(chunks) * 2),
                },
            }
            yield _sse_frame("interaction.completed", completed)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"cache-control": "no-store"},
        )

    async def anthropic_models(request: Request) -> JSONResponse:
        api_key = _anthropic_key(request)
        stub.record(
            provider="anthropic",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        if not api_key.startswith(ANTHROPIC_VALID_PREFIX):
            return _anthropic_error(401, "authentication_error", "invalid x-api-key")
        return JSONResponse({"data": [], "has_more": False})

    async def anthropic_messages(request: Request) -> Response:
        api_key = _anthropic_key(request)
        try:
            body = await request.json()
        except Exception:
            return _anthropic_error(400, "invalid_request_error", "body is not JSON")

        entry = stub.record(
            provider="anthropic",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=body,
        )

        if not api_key.startswith(ANTHROPIC_VALID_PREFIX):
            return _anthropic_error(401, "authentication_error", "invalid x-api-key")

        model = str(body.get("model", "claude-haiku-5-5"))
        if model not in DEFAULT_ANTHROPIC_MODELS:
            return _anthropic_error(400, "invalid_request_error", f"unknown model: {model}")

        queued: dict[str, Any] | None = None
        if stub.faults.applies_to("anthropic") and stub.faults.response_queue:
            queued = stub.faults.response_queue.pop(0)

        if stub.faults.applies_to("anthropic"):
            delay_ms = (
                int(queued["ttft_delay_ms"])
                if queued and "ttft_delay_ms" in queued
                else stub.faults.ttft_delay_ms
            )
            if delay_ms > 0:
                disconnected = await _sleep_or_disconnect(request, delay_ms)
                if disconnected:
                    entry["aborted"] = True
                    stub.aborted_count += 1
                    return PlainTextResponse("", status_code=499)

            effective_status = (
                queued.get("http_status") if queued and "http_status" in queued else stub.faults.http_status
            )
            if effective_status is not None:
                status = int(effective_status)
                error_type = (
                    str(queued.get("error_code"))
                    if queued and queued.get("error_code")
                    else (stub.faults.error_code or "api_error")
                )
                message = (
                    str(queued.get("error_message"))
                    if queued and queued.get("error_message")
                    else (stub.faults.error_message or f"Injected stub HTTP {status}")
                )
                if stub.faults.echo_api_key_in_error:
                    message = f"{message} (key={api_key})"
                return _anthropic_error(status, error_type, message)

        effective_defect = (
            queued.get("seeded_defect") if queued and "seeded_defect" in queued else stub.faults.seeded_defect
        )
        effective_custom = (
            queued.get("custom_text") if queued and "custom_text" in queued else stub.faults.custom_text
        )
        effective_empty = (
            bool(queued.get("empty_stream"))
            if queued and "empty_stream" in queued
            else (stub.faults.empty_stream if stub.faults.applies_to("anthropic") else False)
        )
        defect_text = _seeded_defect_text(effective_defect) if stub.faults.applies_to("anthropic") else None
        custom_text = (
            str(effective_custom)
            if (effective_custom is not None and stub.faults.applies_to("anthropic"))
            else None
        )
        answer_text = (
            ""
            if effective_empty
            else (custom_text or defect_text or "The lighthouse keepers begin here.")
        )

        usage = {
            "input_tokens": 120,
            "output_tokens": 24,
            "cache_creation_input_tokens": 0,
            "cache_read_input_tokens": 0,
        }

        if not body.get("stream", False):
            return JSONResponse(
                {
                    "id": "msg_stub_nonstream",
                    "type": "message",
                    "role": "assistant",
                    "model": model,
                    "content": [{"type": "text", "text": answer_text}],
                    "stop_reason": "end_turn",
                    "stop_sequence": None,
                    "usage": usage,
                }
            )

        docs = _extract_anthropic_documents(body)
        doc_index = max(0, len(docs) - 1)
        doc_blocks = docs[doc_index].get("source", {}).get("content", []) if docs else []
        block_index = max(0, len(doc_blocks) - 1)
        if stub.faults.applies_to("anthropic") and effective_defect == "broken_citation":
            doc_index = 999
            block_index = 999

        chunk_delay_ms = stub.faults.chunk_delay_ms if stub.faults.applies_to("anthropic") else 0
        truncate = stub.faults.truncate_mid_stream if stub.faults.applies_to("anthropic") else False

        async def event_stream() -> AsyncIterator[bytes]:
            events: list[dict[str, Any]] = [
                {
                    "type": "message_start",
                    "message": {
                        "id": "msg_stub",
                        "type": "message",
                        "role": "assistant",
                        "model": model,
                        "content": [],
                        "stop_reason": None,
                        "stop_sequence": None,
                        "stop_details": None,
                        "usage": usage,
                    },
                },
            ]
            if not effective_empty:
                events.extend(
                    [
                        {
                            "type": "content_block_start",
                            "index": 0,
                            "content_block": {"type": "text", "text": "", "citations": None},
                        },
                        {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {"type": "text_delta", "text": answer_text},
                        },
                    ]
                )
                if docs:
                    events.append(
                        {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {
                                "type": "citations_delta",
                                "citation": {
                                    "type": "content_block_location",
                                    "cited_text": "Lighthouse keepers begin here.",
                                    "document_index": doc_index,
                                    "document_title": "Field Notes",
                                    "start_block_index": block_index,
                                    "end_block_index": block_index + 1,
                                },
                            },
                        }
                    )
                events.append({"type": "content_block_stop", "index": 0})
            events.extend(
                [
                    {
                        "type": "message_delta",
                        "delta": {"stop_reason": "end_turn", "stop_sequence": None, "stop_details": None},
                        "usage": usage,
                    },
                    {"type": "message_stop"},
                ]
            )

            for idx, ev in enumerate(events):
                if await request.is_disconnected():
                    entry["aborted"] = True
                    stub.aborted_count += 1
                    return
                yield _sse_frame(str(ev["type"]), ev)
                if truncate and idx == 2:
                    return
                if chunk_delay_ms > 0 and await _sleep_or_disconnect(request, chunk_delay_ms):
                    entry["aborted"] = True
                    stub.aborted_count += 1
                    return

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={"cache-control": "no-store"},
        )

    def _github_headers() -> dict[str, str]:
        return {
            "x-ratelimit-limit": "60",
            "x-ratelimit-remaining": "59",
            "x-ratelimit-reset": str(int(time.time()) + 3600),
        }

    async def github_repo(request: Request) -> JSONResponse:
        owner = request.path_params["owner"]
        repo = request.path_params["repo"]
        repo_id = _github_repo_id(owner, repo)
        stub.record(
            provider="github",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        return JSONResponse(
            {
                "id": repo_id,
                "name": repo,
                "full_name": f"{owner}/{repo}",
                "private": False,
                "visibility": "public",
                "default_branch": "main",
                "description": "Stub repository for AI quality harness",
                "owner": {"login": owner, "id": repo_id * 10, "type": "Organization"},
            },
            headers=_github_headers(),
        )

    async def github_commit(request: Request) -> Response:
        owner = request.path_params["owner"]
        repo = request.path_params["repo"]
        commit_sha = _github_commit_sha(owner, repo, stub.github_files)
        stub.record(
            provider="github",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        if request.headers.get("accept") == "application/vnd.github.sha":
            return PlainTextResponse(commit_sha, headers=_github_headers())
        return JSONResponse({"sha": commit_sha}, headers=_github_headers())

    async def github_tree(request: Request) -> JSONResponse:
        sha = request.path_params["sha"]
        stub.record(
            provider="github",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        tree_entries: list[dict[str, Any]] = []
        seen_dirs: set[str] = set()
        for path, content in sorted(stub.github_files.items()):
            parts = path.split("/")
            for i in range(1, len(parts)):
                folder = "/".join(parts[:i])
                if folder not in seen_dirs:
                    seen_dirs.add(folder)
                    tree_entries.append(
                        {
                            "path": folder,
                            "mode": "040000",
                            "type": "tree",
                            "sha": _sha1_hex(f"tree:{sha}:{folder}"),
                        }
                    )
            raw_bytes = _github_file_bytes(content)
            tree_entries.append(
                {
                    "path": path,
                    "mode": "100644",
                    "type": "blob",
                    "sha": _sha1_hex(raw_bytes),
                    "size": len(raw_bytes),
                }
            )
        return JSONResponse(
            {
                "sha": sha,
                "url": f"https://api.github.com/repos/x/y/git/trees/{sha}",
                "truncated": False,
                "tree": tree_entries,
            },
            headers=_github_headers(),
        )

    async def github_raw_file(request: Request) -> Response:
        file_path = request.path_params["file_path"]
        stub.record(
            provider="github",
            method=request.method,
            path=request.url.path,
            headers=dict(request.headers),
            body=None,
        )
        content = stub.github_files.get(file_path)
        if content is None:
            return PlainTextResponse("404: Not Found", status_code=404)
        if isinstance(content, bytes):
            return Response(content=content, status_code=200, media_type="application/octet-stream")
        return PlainTextResponse(content, status_code=200)

    async def webhook_receiver(request: Request) -> JSONResponse:
        raw_body = (await request.body()).decode("utf-8", errors="replace")
        raw_headers = dict(request.headers)
        stub.requests.append(
            {
                "provider": "webhook",
                "method": request.method,
                "path": request.url.path,
                "headers": raw_headers,
                "body": raw_body,
                "aborted": False,
                "timestamp": time.time(),
            }
        )
        status = stub.faults.webhook_status_queue.pop(0) if stub.faults.webhook_status_queue else 200
        return JSONResponse({"received": status < 400, "status": status}, status_code=status)

    routes = [
        Route("/healthz", healthz, methods=["GET"]),
        Route("/__faults/set", faults_set, methods=["POST"]),
        Route("/__faults/reset", faults_reset, methods=["POST"]),
        Route("/__requests", get_requests, methods=["GET"]),
        Route("/__requests", clear_requests, methods=["DELETE"]),
        Route("/__requests/clear", clear_requests, methods=["POST"]),
        Route("/__github/files", github_files_set, methods=["POST"]),
        Route("/__github/files", github_files_reset, methods=["DELETE"]),
        Route("/gemini/v1/models", gemini_models, methods=["GET"]),
        Route("/gemini/v1beta/models", gemini_models, methods=["GET"]),
        Route("/gemini/v1/interactions", gemini_interactions, methods=["POST"]),
        Route("/gemini/v1beta/interactions", gemini_interactions, methods=["POST"]),
        Route("/anthropic/v1/models", anthropic_models, methods=["GET"]),
        Route("/anthropic/v1/messages", anthropic_messages, methods=["POST"]),
        Route("/github/repos/{owner}/{repo}", github_repo, methods=["GET"]),
        Route("/github/repos/{owner}/{repo}/commits/{ref:path}", github_commit, methods=["GET"]),
        Route("/github/repos/{owner}/{repo}/git/trees/{sha}", github_tree, methods=["GET"]),
        Route("/github-raw/{owner}/{repo}/{sha}/{file_path:path}", github_raw_file, methods=["GET"]),
        Route("/github/raw/{owner}/{repo}/{sha}/{file_path:path}", github_raw_file, methods=["GET"]),
        Route("/webhook", webhook_receiver, methods=["POST"]),
        Route("/webhook/{hook_path:path}", webhook_receiver, methods=["POST"]),
    ]
    return Starlette(routes=routes)


def _free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class StubServerHandle:
    """Runs the Starlette fault-injectable stub server in a background thread on 127.0.0.1."""

    def __init__(self) -> None:
        self.port = _free_loopback_port()
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.state = StubState()
        self._app = create_stub_app(self.state)
        self._server: uvicorn.Server | None = None
        self._thread: threading.Thread | None = None

    def start(self, timeout_s: float = 10.0) -> None:
        config = uvicorn.Config(
            self._app,
            host="127.0.0.1",
            port=self.port,
            log_level="warning",
            access_log=False,
        )
        server = uvicorn.Server(config)
        self._server = server

        def _run() -> None:
            server.run()

        thread = threading.Thread(target=_run, name="ai-quality-stub-server", daemon=True)
        self._thread = thread
        thread.start()

        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            try:
                resp = httpx.get(f"{self.base_url}/healthz", timeout=1.0)
                if resp.status_code == 200:
                    return
            except httpx.HTTPError:
                time.sleep(0.05)
        raise RuntimeError(f"Stub server failed to start on {self.base_url} within {timeout_s}s")

    def stop(self) -> None:
        if self._server is not None:
            self._server.should_exit = True
        if self._thread is not None:
            self._thread.join(timeout=5.0)

    def set_faults(self, **kwargs: Any) -> dict[str, Any]:
        resp = httpx.post(f"{self.base_url}/__faults/set", json=kwargs, timeout=5.0)
        resp.raise_for_status()
        data: dict[str, Any] = resp.json()
        return data

    def reset_faults(self) -> None:
        resp = httpx.post(f"{self.base_url}/__faults/reset", timeout=5.0)
        resp.raise_for_status()

    def set_github_files(self, files: Mapping[str, str | bytes]) -> None:
        encoded: dict[str, Any] = {}
        for path, content in files.items():
            if isinstance(content, bytes):
                encoded[path] = {"base64": base64.b64encode(content).decode("ascii")}
            else:
                encoded[path] = content
        resp = httpx.post(f"{self.base_url}/__github/files", json={"files": encoded}, timeout=5.0)
        resp.raise_for_status()

    def reset_github_files(self) -> None:
        resp = httpx.delete(f"{self.base_url}/__github/files", timeout=5.0)
        resp.raise_for_status()

    def get_requests(self, *, provider: str | None = None) -> dict[str, Any]:
        params = {"provider": provider} if provider else None
        resp = httpx.get(f"{self.base_url}/__requests", params=params, timeout=5.0)
        resp.raise_for_status()
        data: dict[str, Any] = resp.json()
        return data

    def clear_requests(self) -> None:
        resp = httpx.post(f"{self.base_url}/__requests/clear", timeout=5.0)
        resp.raise_for_status()
