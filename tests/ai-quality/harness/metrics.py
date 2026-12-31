"""Budget guardrails, latency percentiles, and Prometheus metric parsing."""

from __future__ import annotations

import math
import os
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

_PROM_LINE_RE = re.compile(
    r"^(?P<name>[a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(?P<labels>[^}]*)\})?\s+(?P<value>[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?)"
)
_PROM_LABEL_RE = re.compile(r'([a-zA-Z_][a-zA-Z0-9_]*)="((?:\\.|[^"\\])*)"')


class BudgetExceededError(RuntimeError):
    """Raised when a --live run attempts to exceed its configured request or cost cap."""


@dataclass
class BudgetGuard:
    """Enforces AI_QUALITY_MAX_REQUESTS and AI_QUALITY_MAX_COST_USD in --live mode."""

    live_mode: bool
    max_requests: int = 60
    max_cost_usd: float = 1.00
    requests_made: int = 0
    estimated_cost_usd: float = 0.0

    @classmethod
    def from_env(cls, *, live_mode: bool) -> BudgetGuard:
        max_requests = int(os.environ.get("AI_QUALITY_MAX_REQUESTS", "60"))
        max_cost_usd = float(os.environ.get("AI_QUALITY_MAX_COST_USD", "1.00"))
        return cls(
            live_mode=live_mode,
            max_requests=max_requests,
            max_cost_usd=max_cost_usd,
        )

    def record_call(self, estimated_cost_usd: float = 0.0) -> None:
        if estimated_cost_usd < 0.0:
            raise ValueError(f"estimated_cost_usd must be >= 0, got {estimated_cost_usd}")
        next_requests = self.requests_made + 1
        next_cost = self.estimated_cost_usd + estimated_cost_usd
        if self.live_mode:
            if next_requests > self.max_requests:
                raise BudgetExceededError(
                    f"Live request cap exceeded: {next_requests} > "
                    f"AI_QUALITY_MAX_REQUESTS={self.max_requests}"
                )
            if next_cost > self.max_cost_usd + 1e-12:
                raise BudgetExceededError(
                    f"Live cost cap exceeded: ${next_cost:.4f} > "
                    f"AI_QUALITY_MAX_COST_USD=${self.max_cost_usd:.2f}"
                )
        self.requests_made = next_requests
        self.estimated_cost_usd = next_cost


def percentile(values: Sequence[float], q: float) -> float:
    """Linear-interpolated percentile q in [0, 100]."""
    if not values:
        raise ValueError("percentile requires a non-empty sequence")
    if q < 0.0 or q > 100.0:
        raise ValueError(f"percentile q must be in [0, 100], got {q}")
    ordered = sorted(float(v) for v in values)
    if len(ordered) == 1:
        return ordered[0]
    rank = (q / 100.0) * (len(ordered) - 1)
    low_idx = math.floor(rank)
    high_idx = math.ceil(rank)
    if low_idx == high_idx:
        return ordered[low_idx]
    weight = rank - low_idx
    return ordered[low_idx] * (1.0 - weight) + ordered[high_idx] * weight


def p50(values: Sequence[float]) -> float:
    return percentile(values, 50.0)


def p95(values: Sequence[float]) -> float:
    return percentile(values, 95.0)


def p99(values: Sequence[float]) -> float:
    return percentile(values, 99.0)


def parse_prometheus_counter(metrics_text: str, metric_name: str, labels: Mapping[str, str]) -> float:
    """Returns the matching Prometheus sample value (0.0 if absent), independent of label order."""
    expected = dict(labels)
    for raw_line in metrics_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        match = _PROM_LINE_RE.match(line)
        if not match or match.group("name") != metric_name:
            continue
        raw_labels = match.group("labels") or ""
        parsed_labels = {
            k: v.replace('\\"', '"').replace("\\\\", "\\")
            for k, v in _PROM_LABEL_RE.findall(raw_labels)
        }
        if parsed_labels == expected:
            return float(match.group("value"))
    return 0.0
