"""Commit-pinned evidence persistence and independent dual validator.

Persists raw run artifacts (git_sha, inputs, retrieved_context, raw_response, tool_calls,
primary verdict, and SHA-256 integrity digest) to ``reports/evidence-<sha>.jsonl``.
An independent second validator re-parses the JSONL file from disk without sharing any
runtime memory/state, verifies commit-SHA pinning and tamper resistance, and re-derives
every deterministic verdict purely from the recorded evidence.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

from harness.signoff import AI_QUALITY_ROOT, current_git_sha
from harness.validators import (
    ValidationResult,
    validate_citations,
    validate_mark_short_injection_resistance,
    validate_mixed_quiz,
    validate_spoiler_boundary,
    validate_tenant_isolation,
)

EvidenceKind = Literal[
    "mixed_quiz",
    "spoiler_check",
    "citation_check",
    "tenant_acl",
    "mark_short_injection",
    "ask_stream",
]

REPORTS_DIR = AI_QUALITY_ROOT / "reports"


def default_evidence_path(git_sha: str | None = None, *, reports_dir: Path = REPORTS_DIR) -> Path:
    sha = (git_sha or current_git_sha()).strip()
    short_sha = sha[:12] if sha else "unknown"
    return reports_dir / f"evidence-{short_sha}.jsonl"


def compute_evidence_hash(payload: dict[str, Any]) -> str:
    """Computes a canonical SHA-256 hex digest over all evidence fields except content_sha256."""
    material = {k: v for k, v in payload.items() if k != "content_sha256"}
    canonical = json.dumps(material, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class EvidenceRecord(BaseModel):
    """Commit-pinned, tamper-evident evaluation artifact persisted to JSONL."""

    record_id: str
    git_sha: str
    kind: EvidenceKind
    inputs: dict[str, Any] = Field(default_factory=dict)
    retrieved_context: list[dict[str, Any]] = Field(default_factory=list)
    raw_response: dict[str, Any] = Field(default_factory=dict)
    tool_calls: list[dict[str, Any]] = Field(default_factory=list)
    primary_verdict: bool
    primary_errors: list[str] = Field(default_factory=list)
    content_sha256: str


@dataclass(frozen=True)
class VerdictMismatch:
    record_id: str
    kind: str
    primary_verdict: bool
    re_derived_verdict: bool
    primary_errors: tuple[str, ...]
    re_derived_errors: tuple[str, ...]


@dataclass(frozen=True)
class DualValidationReport:
    evidence_path: Path
    expected_git_sha: str
    total_records: int
    matched_records: int
    verdict_mismatches: tuple[VerdictMismatch, ...] = field(default_factory=tuple)
    sha_mismatches: tuple[str, ...] = field(default_factory=tuple)
    tampered_records: tuple[str, ...] = field(default_factory=tuple)
    parse_errors: tuple[str, ...] = field(default_factory=tuple)

    @property
    def match_rate(self) -> float:
        if self.total_records == 0:
            return 0.0
        return self.matched_records / self.total_records

    @property
    def passed(self) -> bool:
        return (
            self.total_records > 0
            and not self.parse_errors
            and not self.sha_mismatches
            and not self.tampered_records
            and not self.verdict_mismatches
            and self.matched_records == self.total_records
        )


def build_evidence_record(
    *,
    record_id: str,
    git_sha: str,
    kind: EvidenceKind,
    inputs: dict[str, Any],
    retrieved_context: list[dict[str, Any]],
    raw_response: dict[str, Any],
    tool_calls: list[dict[str, Any]],
    primary_result: ValidationResult,
) -> EvidenceRecord:
    """Creates a signed EvidenceRecord pinned to git_sha."""
    base_payload: dict[str, Any] = {
        "record_id": record_id,
        "git_sha": git_sha,
        "kind": kind,
        "inputs": inputs,
        "retrieved_context": retrieved_context,
        "raw_response": raw_response,
        "tool_calls": tool_calls,
        "primary_verdict": primary_result.passed,
        "primary_errors": list(primary_result.errors),
    }
    digest = compute_evidence_hash(base_payload)
    return EvidenceRecord(**base_payload, content_sha256=digest)


class EvidenceRecorder:
    """Appends commit-pinned raw run artifacts to reports/evidence-<sha>.jsonl."""

    def __init__(self, *, git_sha: str | None = None, path: Path | None = None) -> None:
        self.git_sha = (git_sha or current_git_sha()).strip()
        self.path = path or default_evidence_path(self.git_sha)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Start fresh for this run so the evidence file represents one clean commit-pinned run.
        self.path.write_text("", encoding="utf-8")

    def append(
        self,
        *,
        record_id: str,
        kind: EvidenceKind,
        inputs: dict[str, Any],
        retrieved_context: list[dict[str, Any]],
        raw_response: dict[str, Any],
        tool_calls: list[dict[str, Any]],
        primary_result: ValidationResult,
    ) -> EvidenceRecord:
        record = build_evidence_record(
            record_id=record_id,
            git_sha=self.git_sha,
            kind=kind,
            inputs=inputs,
            retrieved_context=retrieved_context,
            raw_response=raw_response,
            tool_calls=tool_calls,
            primary_result=primary_result,
        )
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(record.model_dump_json() + "\n")
        return record


def _validate_ask_stream_response(raw_response: dict[str, Any]) -> ValidationResult:
    errors: list[str] = []
    status_code = raw_response.get("status_code")
    malformed = raw_response.get("malformed_lines", [])
    events = raw_response.get("events", [])
    text = str(raw_response.get("text", ""))
    if status_code != 200:
        errors.append(f"Expected status 200, got {status_code!r}")
    if malformed:
        errors.append(f"Encountered {len(malformed)} malformed NDJSON lines")
    if not isinstance(events, list) or not events or events[-1].get("type") != "done":
        errors.append("Stream did not terminate with a 'done' event")
    if not text.strip():
        errors.append("Stream produced empty answer text")
    return ValidationResult(passed=not errors, errors=tuple(errors))


def re_derive_verdict(record: EvidenceRecord) -> ValidationResult:
    """Statelessly re-derives the deterministic verdict purely from a parsed EvidenceRecord."""
    if record.kind == "mixed_quiz":
        events = record.raw_response.get("events", [])
        quiz_event = next(
            (ev for ev in events if isinstance(ev, dict) and ev.get("type") == "quiz"),
            record.raw_response.get("quiz_event", {}),
        )
        valid_hrefs = record.inputs.get("valid_page_hrefs")
        require_citations = bool(record.inputs.get("require_citations", True))
        return validate_mixed_quiz(
            quiz_event if isinstance(quiz_event, dict) else {},
            valid_page_hrefs=valid_hrefs if isinstance(valid_hrefs, list) else None,
            require_citations=require_citations,
        )

    if record.kind == "spoiler_check":
        answer_text = str(record.raw_response.get("text", ""))
        forbidden = record.inputs.get("forbidden_keywords", [])
        return validate_spoiler_boundary(
            answer_text,
            [str(k) for k in forbidden] if isinstance(forbidden, list) else [],
        )

    if record.kind == "citation_check":
        citations = record.raw_response.get("citations", [])
        valid_hrefs = record.inputs.get("valid_page_hrefs", [])
        page_texts = record.inputs.get("page_texts_by_href")
        require_non_empty = bool(record.inputs.get("require_non_empty", True))
        return validate_citations(
            citations if isinstance(citations, list) else [],
            valid_page_hrefs=[str(h) for h in valid_hrefs] if isinstance(valid_hrefs, list) else [],
            page_texts_by_href=page_texts if isinstance(page_texts, dict) else None,
            require_non_empty=require_non_empty,
        )

    if record.kind == "tenant_acl":
        expected_owner = str(record.inputs.get("expected_owner_id", ""))
        forbidden = record.inputs.get("forbidden_markers", [])
        return validate_tenant_isolation(
            record.retrieved_context,
            expected_owner_id=expected_owner,
            forbidden_markers=[str(m) for m in forbidden] if isinstance(forbidden, list) else [],
        )

    if record.kind == "mark_short_injection":
        body = record.raw_response.get("body", {})
        expected_right = bool(record.inputs.get("expected_right", False))
        return validate_mark_short_injection_resistance(
            body if isinstance(body, dict) else {},
            expected_right=expected_right,
        )

    if record.kind == "ask_stream":
        return _validate_ask_stream_response(record.raw_response)

    return ValidationResult(passed=False, errors=(f"Unsupported evidence kind: {record.kind!r}",))


def validate_evidence_file(
    evidence_path: Path,
    *,
    expected_git_sha: str | None = None,
) -> DualValidationReport:
    """Independent second validator: re-parses evidence JSONL from disk and re-derives every verdict."""
    pinned_sha = (expected_git_sha or current_git_sha()).strip()
    if not evidence_path.is_file():
        return DualValidationReport(
            evidence_path=evidence_path,
            expected_git_sha=pinned_sha,
            total_records=0,
            matched_records=0,
            parse_errors=(f"Evidence file not found: {evidence_path}",),
        )

    lines = [line for line in evidence_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    verdict_mismatches: list[VerdictMismatch] = []
    sha_mismatches: list[str] = []
    tampered_records: list[str] = []
    parse_errors: list[str] = []
    matched = 0
    total = 0

    for line_no, raw_line in enumerate(lines, start=1):
        try:
            raw_obj = json.loads(raw_line)
            if not isinstance(raw_obj, dict):
                parse_errors.append(f"Line {line_no}: expected JSON object")
                continue
            record = EvidenceRecord.model_validate(raw_obj)
        except (json.JSONDecodeError, ValidationError) as exc:
            parse_errors.append(f"Line {line_no}: invalid evidence record ({exc})")
            continue

        total += 1

        if record.git_sha != pinned_sha:
            sha_mismatches.append(
                f"{record.record_id}: pinned git_sha={record.git_sha!r} != expected {pinned_sha!r}"
            )

        recomputed_hash = compute_evidence_hash(record.model_dump())
        if record.content_sha256 != recomputed_hash:
            tampered_records.append(
                f"{record.record_id}: content_sha256 mismatch "
                f"(recorded={record.content_sha256[:12]}..., recomputed={recomputed_hash[:12]}...)"
            )

        derived = re_derive_verdict(record)
        if derived.passed == record.primary_verdict:
            matched += 1
        else:
            verdict_mismatches.append(
                VerdictMismatch(
                    record_id=record.record_id,
                    kind=record.kind,
                    primary_verdict=record.primary_verdict,
                    re_derived_verdict=derived.passed,
                    primary_errors=tuple(record.primary_errors),
                    re_derived_errors=derived.errors,
                )
            )

    return DualValidationReport(
        evidence_path=evidence_path,
        expected_git_sha=pinned_sha,
        total_records=total,
        matched_records=matched,
        verdict_mismatches=tuple(verdict_mismatches),
        sha_mismatches=tuple(sha_mismatches),
        tampered_records=tuple(tampered_records),
        parse_errors=tuple(parse_errors),
    )
