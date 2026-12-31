"""Auditable release sign-off report generator and pytest plugin.

Enforces the invariant that a SKIPPED check is NEVER counted as COVERED/PASSED.
"""

from __future__ import annotations

import subprocess
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import pytest

Outcome = Literal["covered", "failed", "skipped", "waived"]

AI_QUALITY_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_REPORT_PATH = AI_QUALITY_ROOT / "reports" / "signoff.md"


@dataclass(frozen=True)
class CheckRecord:
    nodeid: str
    outcome: Outcome
    duration_s: float = 0.0
    reason: str = ""


@dataclass(frozen=True)
class SignoffSummary:
    git_sha: str
    mode: str
    generated_at: str
    covered: tuple[CheckRecord, ...] = field(default_factory=tuple)
    failed: tuple[CheckRecord, ...] = field(default_factory=tuple)
    skipped: tuple[CheckRecord, ...] = field(default_factory=tuple)
    waived: tuple[CheckRecord, ...] = field(default_factory=tuple)

    @property
    def passed_count(self) -> int:
        """Count of checks that actually executed and passed. Skipped checks never count here."""
        return len(self.covered)

    @property
    def total_count(self) -> int:
        return len(self.covered) + len(self.failed) + len(self.skipped) + len(self.waived)

    @property
    def verdict(self) -> Literal["PASS", "PASS_WITH_SKIPS", "BLOCKED", "EMPTY"]:
        if self.failed:
            return "BLOCKED"
        if self.skipped:
            return "PASS_WITH_SKIPS"
        if self.covered:
            return "PASS"
        return "EMPTY"


def current_git_sha(cwd: Path = REPO_ROOT) -> str:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"],
            cwd=cwd,
            check=True,
            capture_output=True,
            text=True,
            timeout=5,
        )
        sha = out.stdout.strip()
        return sha or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def build_signoff_summary(
    records: Sequence[CheckRecord],
    *,
    git_sha: str,
    mode: str,
    generated_at: str | None = None,
) -> SignoffSummary:
    """Buckets check records into COVERED, FAILED, SKIPPED, and WAIVED without ever promoting SKIPPED."""
    covered: list[CheckRecord] = []
    failed: list[CheckRecord] = []
    skipped: list[CheckRecord] = []
    waived: list[CheckRecord] = []

    for record in records:
        if record.outcome == "covered":
            covered.append(record)
        elif record.outcome == "failed":
            failed.append(record)
        elif record.outcome == "skipped":
            skipped.append(record)
        elif record.outcome == "waived":
            waived.append(record)
        else:
            raise ValueError(f"Unsupported signoff outcome: {record.outcome!r}")

    timestamp = generated_at or datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    return SignoffSummary(
        git_sha=git_sha,
        mode=mode,
        generated_at=timestamp,
        covered=tuple(covered),
        failed=tuple(failed),
        skipped=tuple(skipped),
        waived=tuple(waived),
    )


def render_signoff_markdown(summary: SignoffSummary) -> str:
    lines: list[str] = [
        "# AI Quality Release Sign-Off Report",
        "",
        f"- **Git Commit:** `{summary.git_sha}`",
        f"- **Execution Mode:** `{summary.mode}`",
        f"- **Generated At:** `{summary.generated_at}`",
        f"- **Verdict:** `{summary.verdict}`",
        "",
        "| Bucket | Count |",
        "| --- | ---: |",
        f"| COVERED (passed) | {summary.passed_count} |",
        f"| FAILED | {len(summary.failed)} |",
        f"| SKIPPED (not counted as passed) | {len(summary.skipped)} |",
        f"| WAIVED | {len(summary.waived)} |",
        f"| **Total** | **{summary.total_count}** |",
        "",
    ]

    if summary.failed:
        lines.append("## FAILED")
        lines.append("")
        for rec in summary.failed:
            reason = f" — {rec.reason}" if rec.reason else ""
            lines.append(f"- `{rec.nodeid}` ({rec.duration_s:.2f}s){reason}")
        lines.append("")

    lines.append("## COVERED")
    lines.append("")
    if summary.covered:
        for rec in summary.covered:
            lines.append(f"- `{rec.nodeid}` ({rec.duration_s:.2f}s)")
    else:
        lines.append("- _None_")
    lines.append("")

    lines.append("## SKIPPED")
    lines.append("")
    if summary.skipped:
        for rec in summary.skipped:
            reason = f" — {rec.reason}" if rec.reason else ""
            lines.append(f"- `{rec.nodeid}`{reason}")
    else:
        lines.append("- _None_")
    lines.append("")

    lines.append("## WAIVED")
    lines.append("")
    if summary.waived:
        for rec in summary.waived:
            reason = f" — {rec.reason}" if rec.reason else ""
            lines.append(f"- `{rec.nodeid}`{reason}")
    else:
        lines.append("- _None_")
    lines.append("")

    return "\n".join(lines)


def write_signoff_report(summary: SignoffSummary, report_path: Path = DEFAULT_REPORT_PATH) -> Path:
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(render_signoff_markdown(summary), encoding="utf-8")
    return report_path


def _extract_skip_reason(report: pytest.TestReport) -> str:
    longrepr = report.longrepr
    if isinstance(longrepr, tuple) and len(longrepr) >= 3:
        return str(longrepr[2]).removeprefix("Skipped: ").strip()
    if longrepr is None:
        return ""
    return str(longrepr).splitlines()[0][:200]


class SignoffPlugin:
    """Pytest plugin collecting test outcomes and emitting reports/signoff.md."""

    def __init__(self, *, mode: str, report_path: Path = DEFAULT_REPORT_PATH) -> None:
        self._mode = mode
        self._report_path = report_path
        self._records: dict[str, CheckRecord] = {}
        self._waived_reasons: dict[str, str] = {}

    def pytest_runtest_setup(self, item: pytest.Item) -> None:
        marker = item.get_closest_marker("waived")
        if marker is not None:
            reason = str(marker.kwargs.get("reason", "")) or (
                str(marker.args[0]) if marker.args else "Explicitly waived"
            )
            self._waived_reasons[item.nodeid] = reason

    def pytest_runtest_logreport(self, report: pytest.TestReport) -> None:
        nodeid = report.nodeid
        if report.when == "setup":
            if report.skipped:
                if nodeid in self._waived_reasons:
                    self._records[nodeid] = CheckRecord(
                        nodeid=nodeid, outcome="waived", reason=self._waived_reasons[nodeid]
                    )
                else:
                    self._records[nodeid] = CheckRecord(
                        nodeid=nodeid, outcome="skipped", reason=_extract_skip_reason(report)
                    )
            elif report.failed:
                self._records[nodeid] = CheckRecord(
                    nodeid=nodeid,
                    outcome="failed",
                    duration_s=float(report.duration),
                    reason="setup failed",
                )
        elif report.when == "call":
            if report.passed:
                self._records[nodeid] = CheckRecord(
                    nodeid=nodeid, outcome="covered", duration_s=float(report.duration)
                )
            elif report.failed:
                self._records[nodeid] = CheckRecord(
                    nodeid=nodeid,
                    outcome="failed",
                    duration_s=float(report.duration),
                    reason=_extract_skip_reason(report),
                )
            elif report.skipped:
                self._records[nodeid] = CheckRecord(
                    nodeid=nodeid,
                    outcome="skipped",
                    duration_s=float(report.duration),
                    reason=_extract_skip_reason(report),
                )
        elif report.when == "teardown" and report.failed:
            self._records[nodeid] = CheckRecord(
                nodeid=nodeid,
                outcome="failed",
                duration_s=float(report.duration),
                reason="teardown failed",
            )

    def pytest_sessionfinish(self, session: pytest.Session, exitstatus: int) -> None:
        del session, exitstatus
        summary = build_signoff_summary(
            list(self._records.values()),
            git_sha=current_git_sha(),
            mode=self._mode,
        )
        write_signoff_report(summary, self._report_path)


def pytest_configure(config: pytest.Config) -> None:
    live = bool(config.getoption("--live", default=False))
    plugin = SignoffPlugin(mode="live" if live else "deterministic")
    config.pluginmanager.register(plugin, name="folio_ai_quality_signoff")
