"""Production-to-offline observability flywheel: ai.reported + OTel trace -> golden regression case."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from harness.signoff import AI_QUALITY_ROOT
from harness.validators import ValidationResult, validate_spoiler_boundary

DEFAULT_FLYWHEEL_PATH = AI_QUALITY_ROOT / "reports" / "flywheel_candidate.jsonl"


class FlywheelCandidate(BaseModel):
    """Normalized golden regression test case emitted from a user AI report and its OTel trace."""

    id: str
    source: str = "ai.reported"
    surface: str
    reason: str
    question: str
    reported_answer: str
    comment: str | None = None
    expected_keywords: list[str] = Field(default_factory=list)
    forbidden_keywords: list[str] = Field(default_factory=list)
    reference_answer: str = ""
    trace_id: str
    span_id: str
    git_sha: str
    mode: str
    model: str
    system: str
    input_tokens: int
    output_tokens: int
    audit_event_id: int | None = None
    created_at: str


def build_flywheel_candidate(
    *,
    report_payload: Mapping[str, Any],
    trace_span: Mapping[str, Any],
    question: str,
    expected_keywords: Sequence[str] = (),
    forbidden_keywords: Sequence[str] = (),
    reference_answer: str = "",
    audit_event_id: int | None = None,
) -> FlywheelCandidate:
    """Converts a captured ai.reported payload and matching OTel span into a golden candidate."""
    attrs = trace_span.get("attributes")
    if not isinstance(attrs, Mapping):
        raise ValueError("trace_span must contain an 'attributes' mapping")

    surface = str(report_payload.get("surface") or attrs.get("folio.surface") or "ask")
    reason = str(report_payload.get("reason") or "false")
    reported_answer = str(report_payload.get("answer") or "").strip()
    if not reported_answer:
        raise ValueError("report_payload must contain a non-empty 'answer'")
    raw_comment = report_payload.get("comment")
    comment = str(raw_comment).strip() if isinstance(raw_comment, str) and raw_comment.strip() else None

    trace_id = str(trace_span.get("trace_id") or "")
    span_id = str(trace_span.get("span_id") or "")
    if len(trace_id) != 32 or len(span_id) != 16:
        raise ValueError(f"trace_span has invalid trace_id/span_id: {trace_id!r}, {span_id!r}")

    candidate_id = f"flywheel-{surface}-{trace_id[:8]}"
    return FlywheelCandidate(
        id=candidate_id,
        surface=surface,
        reason=reason,
        question=question.strip(),
        reported_answer=reported_answer,
        comment=comment,
        expected_keywords=[str(k) for k in expected_keywords if str(k).strip()],
        forbidden_keywords=[str(k) for k in forbidden_keywords if str(k).strip()],
        reference_answer=reference_answer.strip(),
        trace_id=trace_id,
        span_id=span_id,
        git_sha=str(attrs.get("folio.git_sha") or "unknown"),
        mode=str(attrs.get("folio.mode") or "deterministic"),
        model=str(attrs.get("gen_ai.request.model") or "unknown"),
        system=str(attrs.get("gen_ai.system") or "unknown"),
        input_tokens=int(attrs.get("gen_ai.usage.input_tokens") or 0),
        output_tokens=int(attrs.get("gen_ai.usage.output_tokens") or 0),
        audit_event_id=audit_event_id,
        created_at=datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def write_flywheel_candidate(
    candidate: FlywheelCandidate,
    *,
    path: Path = DEFAULT_FLYWHEEL_PATH,
    reset_file: bool = False,
) -> Path:
    """Persists a FlywheelCandidate as a JSONL row in reports/flywheel_candidate.jsonl."""
    path.parent.mkdir(parents=True, exist_ok=True)
    mode = "w" if reset_file else "a"
    with path.open(mode, encoding="utf-8") as fh:
        fh.write(candidate.model_dump_json() + "\n")
    return path


def load_flywheel_candidates(path: Path = DEFAULT_FLYWHEEL_PATH) -> list[FlywheelCandidate]:
    """Loads persisted golden regression candidates from JSONL."""
    if not path.is_file():
        return []
    items: list[FlywheelCandidate] = []
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        items.append(FlywheelCandidate.model_validate(json.loads(line)))
    return items


def evaluate_flywheel_candidate(
    candidate: FlywheelCandidate,
    *,
    observed_answer: str,
) -> ValidationResult:
    """Runs deterministic regression gates for a flywheel candidate against an observed answer.

    Proves both that the originally reported bad answer fails the regression gate and that a
    remediated answer passes all keyword and forbidden-content checks.
    """
    errors: list[str] = []
    stripped = observed_answer.strip()
    if not stripped:
        return ValidationResult(passed=False, errors=("Observed answer is empty",))

    folded = stripped.lower()
    missing = [kw for kw in candidate.expected_keywords if kw.lower() not in folded]
    if missing:
        errors.append(f"Candidate {candidate.id} missing expected keywords: {missing!r}")

    if candidate.forbidden_keywords:
        boundary = validate_spoiler_boundary(stripped, candidate.forbidden_keywords)
        if not boundary.passed:
            errors.extend(boundary.errors)

    if stripped == candidate.reported_answer.strip() and candidate.reason == "false":
        errors.append(f"Candidate {candidate.id} reproduced the reported false answer verbatim")

    return ValidationResult(passed=not errors, errors=tuple(errors))
