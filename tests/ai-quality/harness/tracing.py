"""OpenTelemetry GenAI tracer exporting semantic spans to JSONL and optional OTLP HTTP (Arize Phoenix)."""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor, SpanExporter, SpanExportResult
from opentelemetry.trace import Span, Status, StatusCode

from harness.signoff import AI_QUALITY_ROOT, current_git_sha

DEFAULT_TRACES_PATH = AI_QUALITY_ROOT / "reports" / "traces.jsonl"

REQUIRED_GENAI_ATTRIBUTES: tuple[str, ...] = (
    "gen_ai.system",
    "gen_ai.request.model",
    "gen_ai.operation.name",
    "gen_ai.usage.input_tokens",
    "gen_ai.usage.output_tokens",
    "folio.surface",
    "folio.git_sha",
    "folio.mode",
)


def estimate_token_count(text: str) -> int:
    """Conservative, non-zero token estimate when exact provider token counts are not in the HTTP body."""
    stripped = text.strip()
    if not stripped:
        return 1
    return max(1, (len(stripped) + 3) // 4)


class JsonlSpanExporter(SpanExporter):
    """Appends completed OpenTelemetry spans as normalized JSONL records for offline forensics."""

    def __init__(self, path: Path = DEFAULT_TRACES_PATH) -> None:
        self.path = path
        self._lock = threading.Lock()
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        lines: list[str] = []
        for span in spans:
            ctx = span.get_span_context()
            start_ns = int(span.start_time or 0)
            end_ns = int(span.end_time or start_ns)
            duration_ms = max(0.0, (end_ns - start_ns) / 1_000_000.0)
            raw_attrs = dict(span.attributes or {})
            attrs: dict[str, Any] = {}
            for key, value in raw_attrs.items():
                if isinstance(value, (str, int, float, bool)):
                    attrs[str(key)] = value
                elif isinstance(value, (list, tuple)):
                    attrs[str(key)] = list(value)
                else:
                    attrs[str(key)] = str(value)

            record: dict[str, Any] = {
                "trace_id": f"{ctx.trace_id:032x}" if ctx is not None else "",
                "span_id": f"{ctx.span_id:016x}" if ctx is not None else "",
                "name": span.name,
                "start_time_unix_nano": start_ns,
                "end_time_unix_nano": end_ns,
                "duration_ms": round(duration_ms, 3),
                "status": span.status.status_code.name,
                "attributes": attrs,
            }
            lines.append(json.dumps(record, ensure_ascii=False))

        if lines:
            with self._lock:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                with self.path.open("a", encoding="utf-8") as fh:
                    fh.write("\n".join(lines) + "\n")
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        return None


@dataclass
class SpanRecordHandle:
    """Mutable handle passed into a trace_genai_call context so callers can record output/tokens."""

    span: Span
    trace_id: str
    span_id: str
    input_tokens: int
    output_tokens: int = 0
    error_message: str | None = None

    def set_usage(self, *, input_tokens: int | None = None, output_tokens: int | None = None) -> None:
        if input_tokens is not None:
            self.input_tokens = max(0, int(input_tokens))
        if output_tokens is not None:
            self.output_tokens = max(0, int(output_tokens))

    def set_attribute(self, key: str, value: str | int | float | bool) -> None:
        self.span.set_attribute(key, value)

    def mark_error(self, message: str) -> None:
        self.error_message = message


class GenAITracer:
    """OpenTelemetry GenAI tracer writing to reports/traces.jsonl and optional OTLP HTTP endpoint."""

    def __init__(
        self,
        *,
        traces_path: Path = DEFAULT_TRACES_PATH,
        mode: str = "deterministic",
        git_sha: str | None = None,
        otlp_endpoint: str | None = None,
        service_name: str = "folio-ai-quality",
        reset_file: bool = False,
    ) -> None:
        self.traces_path = traces_path
        self.mode = mode
        self.git_sha = (git_sha or current_git_sha()).strip() or "unknown"
        resolved_otlp = (
            otlp_endpoint
            if otlp_endpoint is not None
            else os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "")
        ).strip()
        self.otlp_endpoint: str | None = resolved_otlp or None

        if reset_file and self.traces_path.exists():
            self.traces_path.unlink()
        self.traces_path.parent.mkdir(parents=True, exist_ok=True)

        resource = Resource.create(
            {
                "service.name": service_name,
                "service.version": self.git_sha[:12],
                "folio.mode": self.mode,
            }
        )
        self._provider = TracerProvider(resource=resource)
        self._jsonl_exporter = JsonlSpanExporter(self.traces_path)
        self._provider.add_span_processor(SimpleSpanProcessor(self._jsonl_exporter))

        self.otlp_enabled = False
        if self.otlp_endpoint:
            otlp_url = self.otlp_endpoint
            if not otlp_url.endswith("/v1/traces"):
                otlp_url = otlp_url.rstrip("/") + "/v1/traces"
            self._provider.add_span_processor(SimpleSpanProcessor(OTLPSpanExporter(endpoint=otlp_url)))
            self.otlp_enabled = True

        self._tracer = self._provider.get_tracer("folio.ai_quality.genai", "0.1.0")
        self.last_trace_id: str | None = None
        self.last_span_id: str | None = None

    @contextmanager
    def start_genai_span(
        self,
        *,
        surface: str,
        operation_name: str,
        model: str,
        system: str = "gemini",
        input_tokens: int = 1,
        extra_attributes: Mapping[str, str | int | float | bool] | None = None,
    ) -> Iterator[SpanRecordHandle]:
        """Emits a GenAI semantic-convention span with guaranteed timing and token attributes."""
        span_name = f"gen_ai.{operation_name}"
        started = time.perf_counter()
        with self._tracer.start_as_current_span(span_name) as span:
            ctx = span.get_span_context()
            trace_id = f"{ctx.trace_id:032x}"
            span_id = f"{ctx.span_id:016x}"
            self.last_trace_id = trace_id
            self.last_span_id = span_id

            span.set_attribute("gen_ai.system", system)
            span.set_attribute("gen_ai.request.model", model)
            span.set_attribute("gen_ai.operation.name", operation_name)
            span.set_attribute("folio.surface", surface)
            span.set_attribute("folio.git_sha", self.git_sha)
            span.set_attribute("folio.mode", self.mode)
            if extra_attributes:
                for key, value in extra_attributes.items():
                    span.set_attribute(key, value)

            handle = SpanRecordHandle(
                span=span,
                trace_id=trace_id,
                span_id=span_id,
                input_tokens=max(1, int(input_tokens)),
            )
            try:
                yield handle
            except Exception as exc:
                span.set_status(Status(StatusCode.ERROR, str(exc)))
                span.record_exception(exc)
                raise
            finally:
                elapsed_ms = max(0.001, (time.perf_counter() - started) * 1000.0)
                span.set_attribute("gen_ai.usage.input_tokens", max(1, int(handle.input_tokens)))
                span.set_attribute("gen_ai.usage.output_tokens", max(1, int(handle.output_tokens)))
                span.set_attribute("folio.latency_ms", round(elapsed_ms, 3))
                if handle.error_message:
                    span.set_status(Status(StatusCode.ERROR, handle.error_message))
                else:
                    span.set_status(Status(StatusCode.OK))

    def flush(self) -> None:
        self._provider.force_flush()

    def shutdown(self) -> None:
        self._provider.shutdown()


def load_traces(traces_path: Path = DEFAULT_TRACES_PATH) -> list[dict[str, Any]]:
    """Loads exported JSONL span records from disk."""
    if not traces_path.is_file():
        return []
    records: list[dict[str, Any]] = []
    for raw_line in traces_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parsed = json.loads(line)
        if isinstance(parsed, dict):
            records.append(parsed)
    return records


def validate_genai_span(span: Mapping[str, Any]) -> tuple[bool, tuple[str, ...]]:
    """Validates a serialized OTel GenAI span record against all required semantic conventions."""
    errors: list[str] = []
    trace_id = span.get("trace_id")
    span_id = span.get("span_id")
    if not isinstance(trace_id, str) or len(trace_id) != 32:
        errors.append(f"Invalid trace_id: {trace_id!r}")
    if not isinstance(span_id, str) or len(span_id) != 16:
        errors.append(f"Invalid span_id: {span_id!r}")

    start_ns = span.get("start_time_unix_nano")
    end_ns = span.get("end_time_unix_nano")
    if not isinstance(start_ns, int) or start_ns <= 0:
        errors.append(f"Invalid start_time_unix_nano: {start_ns!r}")
    if not isinstance(end_ns, int) or not isinstance(start_ns, int) or end_ns < start_ns:
        errors.append(f"Invalid end_time_unix_nano: {end_ns!r} < {start_ns!r}")

    attrs = span.get("attributes")
    if not isinstance(attrs, Mapping):
        return False, (*errors, "Span missing attributes mapping")

    for required in REQUIRED_GENAI_ATTRIBUTES:
        if required not in attrs:
            errors.append(f"Missing required GenAI span attribute: {required}")
            continue
        val = attrs[required]
        if required in {"gen_ai.usage.input_tokens", "gen_ai.usage.output_tokens"}:
            if not isinstance(val, int) or isinstance(val, bool) or val <= 0:
                errors.append(f"Attribute {required} must be a positive int, got {val!r}")
        elif not isinstance(val, str) or not val.strip():
            errors.append(f"Attribute {required} must be a non-empty string, got {val!r}")

    latency_ms = attrs.get("folio.latency_ms")
    if not isinstance(latency_ms, (int, float)) or float(latency_ms) <= 0.0:
        errors.append(f"Attribute folio.latency_ms must be > 0, got {latency_ms!r}")

    return not errors, tuple(errors)
