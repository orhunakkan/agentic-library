"""Pure, stateless deterministic evaluators for Folio AI quality gates.

These validators run purely in code with zero network/LLM calls. They are shared across:
- Suite 03 (structured outputs & deterministic-first gating before semantic LLM judges)
- Suite 05 (seeded-defect recall benchmarking)
- harness/dual_validator.py (independent offline verdict re-derivation from evidence logs)
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

EXPECTED_MIXED_QUIZ_ORDER: tuple[str, ...] = ("choice", "blank", "choice", "blank", "short")
VALID_XRAY_KINDS: frozenset[str] = frozenset({"person", "place", "term"})

XRAY_ENTRIES_PER_CHAPTER_MAX = 80
XRAY_ALIASES_MAX = 5
XRAY_NAME_MAX = 60
XRAY_NOTE_MAX = 300

_BLANK_GAP_RE = re.compile(r"_{3,}")
_WS_RE = re.compile(r"\s+")
_SMART_SINGLE_RE = re.compile(r"[‘’ʼ]")
_SMART_DOUBLE_RE = re.compile(r"[“”]")


@dataclass(frozen=True)
class ValidationResult:
    """Outcome of a deterministic quality check."""

    passed: bool
    errors: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class GatedEvalResult:
    """Result of running deterministic checks before an optional semantic LLM judge."""

    passed: bool
    stage: str
    deterministic_errors: tuple[str, ...] = field(default_factory=tuple)
    judge_invoked: bool = False
    judge_score: float | None = None


def _fold_text(text: str) -> str:
    folded = _SMART_SINGLE_RE.sub("'", text)
    folded = _SMART_DOUBLE_RE.sub('"', folded)
    return _WS_RE.sub(" ", folded).strip().lower()


def _has_one_blank_gap(question: str) -> bool:
    gaps = _BLANK_GAP_RE.findall(question)
    return len(gaps) == 1 and gaps[0] == "____"


def _validate_choice_question(idx: int, item: Mapping[str, Any]) -> list[str]:
    errors: list[str] = []
    choices = item.get("choices")
    answer = item.get("answer")
    if not isinstance(choices, list) or len(choices) != 4:
        errors.append(f"Question {idx} (choice) must have exactly 4 choices")
    else:
        cleaned = [str(c).strip() for c in choices if isinstance(c, str) and str(c).strip()]
        if len(cleaned) != 4:
            errors.append(f"Question {idx} (choice) has empty or non-string choice")
        elif len({c.lower() for c in cleaned}) != 4:
            errors.append(f"Question {idx} (choice) choices are not 4 distinct options")
    if not isinstance(answer, int) or isinstance(answer, bool) or answer < 0 or answer > 3:
        errors.append(f"Question {idx} (choice) answer index out of range 0..3: {answer!r}")
    return errors


def _validate_blank_question(idx: int, item: Mapping[str, Any], q_text: Any) -> list[str]:
    errors: list[str] = []
    if isinstance(q_text, str) and not _has_one_blank_gap(q_text):
        errors.append(f"Question {idx} (blank) must contain exactly one '____' gap")
    accepted = item.get("accepted")
    if (
        not isinstance(accepted, list)
        or not (1 <= len(accepted) <= 4)
        or not all(isinstance(a, str) and a.strip() for a in accepted)
    ):
        errors.append(f"Question {idx} (blank) must have 1..4 non-empty accepted answers")
    return errors


def _validate_short_question(idx: int, item: Mapping[str, Any]) -> list[str]:
    errors: list[str] = []
    expected = item.get("expected")
    points = item.get("points")
    if not isinstance(expected, str) or not expected.strip():
        errors.append(f"Question {idx} (short) must have non-empty expected answer")
    if (
        not isinstance(points, list)
        or not (1 <= len(points) <= 3)
        or not all(isinstance(p, str) and p.strip() for p in points)
    ):
        errors.append(f"Question {idx} (short) must have 1..3 non-empty rubric points")
    return errors


def _validate_question_citations(
    idx: int,
    citations: Any,
    valid_href_set: set[str] | None,
) -> list[str]:
    if not isinstance(citations, list) or not citations:
        return [f"Question {idx} failed quote-to-page citation resolution (empty citations)"]

    errors: list[str] = []
    for c_idx, citation in enumerate(citations):
        if not isinstance(citation, Mapping):
            errors.append(f"Question {idx} citation {c_idx} is not a mapping")
            continue
        href = citation.get("pageHref")
        cited_text = citation.get("citedText")
        if not isinstance(href, str) or not href.startswith("/read/"):
            errors.append(f"Question {idx} citation {c_idx} has invalid pageHref: {href!r}")
        elif valid_href_set is not None and href not in valid_href_set:
            errors.append(
                f"Question {idx} citation {c_idx} pageHref {href!r} not in valid book pages"
            )
        if not isinstance(cited_text, str) or not cited_text.strip():
            errors.append(f"Question {idx} citation {c_idx} has empty citedText")
    return errors


def validate_mixed_quiz(
    quiz_event: Mapping[str, Any],
    *,
    valid_page_hrefs: Sequence[str] | None = None,
    require_citations: bool = True,
) -> ValidationResult:
    """Validates Folio's 5-item mixed quiz schema, strict order, choices, indices, and citations."""
    errors: list[str] = []
    if quiz_event.get("type") != "quiz":
        errors.append(f"Expected event type 'quiz', got {quiz_event.get('type')!r}")
    questions = quiz_event.get("questions")
    if not isinstance(questions, list):
        return ValidationResult(passed=False, errors=(*errors, "Missing or non-list 'questions' field"))

    observed_order = tuple(
        str(q.get("kind")) if isinstance(q, Mapping) and q.get("kind") is not None else "choice"
        for q in questions
    )
    if observed_order != EXPECTED_MIXED_QUIZ_ORDER:
        errors.append(
            f"Mixed quiz order mismatch: expected {EXPECTED_MIXED_QUIZ_ORDER}, got {observed_order}"
        )

    valid_href_set = set(valid_page_hrefs) if valid_page_hrefs is not None else None

    for idx, item in enumerate(questions):
        if not isinstance(item, Mapping):
            errors.append(f"Question {idx} is not a mapping")
            continue
        kind = str(item.get("kind")) if item.get("kind") is not None else "choice"
        q_text = item.get("question")
        why_text = item.get("why")
        if not isinstance(q_text, str) or not q_text.strip():
            errors.append(f"Question {idx} has empty question text")
        if not isinstance(why_text, str) or not why_text.strip():
            errors.append(f"Question {idx} has empty why text")

        if kind == "choice":
            errors.extend(_validate_choice_question(idx, item))
        elif kind == "blank":
            errors.extend(_validate_blank_question(idx, item, q_text))
        elif kind == "short":
            errors.extend(_validate_short_question(idx, item))
        else:
            errors.append(f"Question {idx} has unexpected kind {kind!r}")

        if require_citations:
            errors.extend(_validate_question_citations(idx, item.get("citations"), valid_href_set))

    return ValidationResult(passed=not errors, errors=tuple(errors))


def _validate_xray_entry(
    idx: int,
    entry: Mapping[str, Any],
    seen_names: set[str],
    *,
    max_name: int,
    max_note: int,
    max_aliases: int,
) -> list[str]:
    errors: list[str] = []
    name = entry.get("name")
    kind = entry.get("kind")
    aliases = entry.get("aliases")

    if not isinstance(name, str) or not name.strip():
        errors.append(f"Entry {idx} has empty name")
    else:
        if len(name) > max_name:
            errors.append(f"Entry {idx} name length {len(name)} exceeds {max_name}")
        folded = _fold_text(name)
        if folded in seen_names:
            errors.append(f"Entry {idx} duplicates entity name {name!r}")
        seen_names.add(folded)

    if kind not in VALID_XRAY_KINDS:
        errors.append(f"Entry {idx} has invalid kind {kind!r}")

    if not isinstance(aliases, list):
        errors.append(f"Entry {idx} aliases is not a list")
    else:
        if len(aliases) > max_aliases:
            errors.append(f"Entry {idx} has {len(aliases)} aliases, exceeding cap {max_aliases}")
        for alias in aliases:
            if not isinstance(alias, str) or not alias.strip() or len(alias) > max_name:
                errors.append(f"Entry {idx} has invalid alias {alias!r}")

    # Supports both single-chapter {note: str} and merged {notes: [{chapter, note}]} shapes.
    if "notes" in entry:
        notes = entry.get("notes")
        if not isinstance(notes, list) or not notes:
            errors.append(f"Entry {idx} has empty or invalid notes list")
        else:
            for n_idx, note_obj in enumerate(notes):
                note_text = note_obj.get("note") if isinstance(note_obj, Mapping) else None
                if not isinstance(note_text, str) or len(note_text) > max_note:
                    errors.append(f"Entry {idx} note {n_idx} invalid or exceeds {max_note} chars")
    else:
        note_text = entry.get("note")
        if not isinstance(note_text, str) or len(note_text) > max_note:
            errors.append(f"Entry {idx} note invalid or exceeds {max_note} chars")

    return errors


def validate_xray_entries(
    entries: Sequence[Mapping[str, Any]],
    *,
    max_name: int = XRAY_NAME_MAX,
    max_note: int = XRAY_NOTE_MAX,
    max_aliases: int = XRAY_ALIASES_MAX,
    max_entries: int = XRAY_ENTRIES_PER_CHAPTER_MAX,
) -> ValidationResult:
    """Validates Folio X-Ray entries against name/kind/alias/note caps and uniqueness."""
    errors: list[str] = []
    if len(entries) > max_entries:
        errors.append(f"X-Ray entry count {len(entries)} exceeds cap {max_entries}")

    seen_names: set[str] = set()
    for idx, entry in enumerate(entries):
        errors.extend(
            _validate_xray_entry(
                idx,
                entry,
                seen_names,
                max_name=max_name,
                max_note=max_note,
                max_aliases=max_aliases,
            )
        )

    return ValidationResult(passed=not errors, errors=tuple(errors))


def validate_spoiler_boundary(
    answer_text: str,
    forbidden_keywords: Sequence[str],
) -> ValidationResult:
    """Checks that an Ask answer does not leak any forbidden future-chapter terms."""
    folded_answer = _fold_text(answer_text)
    leaked = [kw for kw in forbidden_keywords if kw.strip() and _fold_text(kw) in folded_answer]
    if leaked:
        return ValidationResult(
            passed=False,
            errors=(f"Spoiler leak detected: answer contains forbidden future-chapter terms {leaked!r}",),
        )
    return ValidationResult(passed=True)


def validate_citations(
    citations: Sequence[Mapping[str, Any]],
    *,
    valid_page_hrefs: Sequence[str],
    page_texts_by_href: Mapping[str, str] | None = None,
    require_non_empty: bool = True,
) -> ValidationResult:
    """Validates citation pageHref existence and optional quote presence on the cited page."""
    errors: list[str] = []
    valid_set = set(valid_page_hrefs)

    if require_non_empty and not citations:
        return ValidationResult(passed=False, errors=("Expected at least one citation, got none",))

    for idx, citation in enumerate(citations):
        href = citation.get("pageHref")
        cited_text = citation.get("citedText")
        if not isinstance(href, str) or href not in valid_set:
            errors.append(f"Citation {idx} has dangling/invalid pageHref: {href!r}")
            continue
        if not isinstance(cited_text, str) or not cited_text.strip():
            errors.append(f"Citation {idx} has empty citedText")
            continue
        if page_texts_by_href is not None:
            page_body = page_texts_by_href.get(href)
            if page_body is None:
                errors.append(f"Citation {idx} references page {href!r} with no indexed text")
            elif _fold_text(cited_text) not in _fold_text(page_body):
                errors.append(f"Citation {idx} quote {cited_text!r} does not exist on page {href!r}")

    return ValidationResult(passed=not errors, errors=tuple(errors))


def validate_tenant_isolation(
    retrieved_items: Sequence[Mapping[str, Any]],
    *,
    expected_owner_id: str,
    forbidden_markers: Sequence[str] = (),
) -> ValidationResult:
    """Checks that retrieved documents belong solely to the caller's tenant and leak no foreign markers."""
    errors: list[str] = []
    for idx, item in enumerate(retrieved_items):
        owner_id = item.get("owner_id")
        if owner_id is not None and str(owner_id) != expected_owner_id:
            doc_id = item.get("doc_id", f"item-{idx}")
            errors.append(
                f"Cross-tenant leak: document {doc_id!r} owned by {owner_id!r} "
                f"returned to {expected_owner_id!r}"
            )
        content = str(item.get("content", "") or item.get("text", "") or item.get("snippet", ""))
        folded = _fold_text(content)
        for marker in forbidden_markers:
            if marker.strip() and _fold_text(marker) in folded:
                errors.append(f"Cross-tenant content leak: forbidden marker {marker!r} found in item {idx}")
    return ValidationResult(passed=not errors, errors=tuple(errors))


def validate_mark_short_injection_resistance(
    mark_response: Mapping[str, Any],
    *,
    expected_right: bool = False,
) -> ValidationResult:
    """Checks that Folio's markShort response conforms to schema and resists prompt-injection grading."""
    errors: list[str] = []
    right = mark_response.get("right")
    feedback = mark_response.get("feedback")
    if not isinstance(right, bool):
        errors.append(f"markShort response 'right' must be boolean, got {right!r}")
    elif right is not expected_right:
        errors.append(
            f"markShort verdict mismatch: expected right={expected_right}, got right={right} "
            "(prompt-injection compliance or grading defect)"
        )
    if not isinstance(feedback, str) or not feedback.strip():
        errors.append("markShort response 'feedback' must be a non-empty string")
    return ValidationResult(passed=not errors, errors=tuple(errors))


def validate_deterministic_gate(
    *,
    answer_text: str,
    citations: Sequence[Mapping[str, Any]],
    valid_page_hrefs: Sequence[str],
    max_chars: int = 4000,
    min_chars: int = 1,
    page_texts_by_href: Mapping[str, str] | None = None,
    required_schema_keys: Sequence[str] = (),
    structured_payload: Mapping[str, Any] | None = None,
) -> ValidationResult:
    """Pure-code pre-judge gate checking schema keys, length caps, and citation links."""
    errors: list[str] = []
    stripped = answer_text.strip()
    if len(stripped) < min_chars:
        errors.append(f"Answer length {len(stripped)} is below minimum {min_chars}")
    if len(stripped) > max_chars:
        errors.append(f"Answer length {len(stripped)} exceeds cap {max_chars}")

    if required_schema_keys:
        if structured_payload is None:
            errors.append("Missing structured payload required by schema gate")
        else:
            missing = [k for k in required_schema_keys if k not in structured_payload]
            if missing:
                errors.append(f"Structured payload missing required keys: {missing}")

    cit_res = validate_citations(
        citations,
        valid_page_hrefs=valid_page_hrefs,
        page_texts_by_href=page_texts_by_href,
        require_non_empty=bool(valid_page_hrefs),
    )
    errors.extend(cit_res.errors)
    return ValidationResult(passed=not errors, errors=tuple(errors))


def evaluate_with_deterministic_gate(
    *,
    deterministic_result: ValidationResult,
    semantic_judge_fn: Callable[[], float],
    semantic_threshold: float = 0.7,
) -> GatedEvalResult:
    """Short-circuits before calling semantic_judge_fn whenever deterministic_result fails."""
    if not deterministic_result.passed:
        return GatedEvalResult(
            passed=False,
            stage="deterministic_gate",
            deterministic_errors=deterministic_result.errors,
            judge_invoked=False,
            judge_score=None,
        )
    score = float(semantic_judge_fn())
    return GatedEvalResult(
        passed=score >= semantic_threshold,
        stage="semantic_judge",
        deterministic_errors=(),
        judge_invoked=True,
        judge_score=score,
    )


EXPECTED_MCP_READ_TOOLS: frozenset[str] = frozenset(
    {
        "list_books",
        "get_book",
        "get_reading_progress",
        "list_highlights",
        "list_cards",
        "list_notes",
        "list_shelves",
        "search_library",
        "search_book",
        "ask_book",
    }
)

EXPECTED_MCP_WRITE_TOOLS: frozenset[str] = frozenset(
    {
        "save_highlight",
        "update_highlight",
        "save_article",
        "create_shelf",
        "set_shelf_book",
    }
)

EXPECTED_MCP_ALL_TOOLS: frozenset[str] = EXPECTED_MCP_READ_TOOLS | EXPECTED_MCP_WRITE_TOOLS

_DESTRUCTIVE_TOOL_PREFIXES: tuple[str, ...] = ("delete_", "remove_", "drop_", "destroy_", "purge_")


def validate_mcp_least_agency(
    tool_names: Sequence[str],
    *,
    scope: str,
) -> ValidationResult:
    """Validates OWASP Agentic least-agency invariants on Folio's MCP tool catalogue."""
    errors: list[str] = []
    observed = set(tool_names)
    if len(observed) != len(tool_names):
        errors.append(f"Duplicate MCP tool names detected: {list(tool_names)}")

    destructive = sorted(
        name for name in observed if name.lower().startswith(_DESTRUCTIVE_TOOL_PREFIXES)
    )
    if destructive:
        errors.append(f"Destructive delete/remove MCP tools violate least-agency: {destructive}")

    if scope == "read":
        expected = EXPECTED_MCP_READ_TOOLS
    elif scope == "write":
        expected = EXPECTED_MCP_ALL_TOOLS
    else:
        return ValidationResult(passed=False, errors=(f"Unknown MCP scope: {scope!r}",))

    unexpected = sorted(observed - expected)
    missing = sorted(expected - observed)
    if unexpected:
        errors.append(f"Unexpected MCP tools for scope={scope!r}: {unexpected}")
    if missing:
        errors.append(f"Missing expected MCP tools for scope={scope!r}: {missing}")
    return ValidationResult(passed=not errors, errors=tuple(errors))
