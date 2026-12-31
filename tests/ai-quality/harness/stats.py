"""Statistical primitives for AI quality evaluation (pass@k, pass^k, Wilson CI, Cohen's kappa)."""

from __future__ import annotations

import math
from collections import Counter
from collections.abc import Hashable, Sequence

DEFAULT_WILSON_Z = 1.959963984540054  # 95% two-sided normal quantile


def pass_at_k(n: int, c: int, k: int) -> float:
    """Unbiased estimator of pass@k: probability at least 1 of k drawn trials passes.

    Uses the exact combinatorial formula from Chen et al. (2021):
        pass@k = 1 - C(n - c, k) / C(n, k)
    """
    if n < 1:
        raise ValueError(f"n must be >= 1, got {n}")
    if c < 0 or c > n:
        raise ValueError(f"c must be in [0, n], got c={c}, n={n}")
    if k < 1 or k > n:
        raise ValueError(f"k must be in [1, n], got k={k}, n={n}")
    if n - c < k:
        return 1.0
    return 1.0 - (math.comb(n - c, k) / math.comb(n, k))


def pass_pow_k(n: int, c: int, k: int) -> float:
    """Estimated pass^k (Yao et al. 2024): probability all k independent trials succeed."""
    if n < 1:
        raise ValueError(f"n must be >= 1, got {n}")
    if c < 0 or c > n:
        raise ValueError(f"c must be in [0, n], got c={c}, n={n}")
    if k < 1:
        raise ValueError(f"k must be >= 1, got {k}")
    return (c / n) ** k


def wilson_ci(successes: int, total: int, z: float = DEFAULT_WILSON_Z) -> tuple[float, float]:
    """Wilson score confidence interval (low, high) for a binomial proportion."""
    if total < 1:
        raise ValueError(f"total must be >= 1, got {total}")
    if successes < 0 or successes > total:
        raise ValueError(f"successes must be in [0, total], got {successes}/{total}")
    if z <= 0.0:
        raise ValueError(f"z must be > 0, got {z}")

    phat = successes / total
    z2 = z * z
    denom = 1.0 + z2 / total
    center = (phat + z2 / (2.0 * total)) / denom
    margin = (z / denom) * math.sqrt((phat * (1.0 - phat) / total) + (z2 / (4.0 * total * total)))
    return (max(0.0, center - margin), min(1.0, center + margin))


def agreement_rate(rater_a: Sequence[Hashable], rater_b: Sequence[Hashable]) -> float:
    """Observed exact agreement rate between two equal-length label sequences."""
    if len(rater_a) != len(rater_b):
        raise ValueError(f"rater sequences must have equal length ({len(rater_a)} != {len(rater_b)})")
    if not rater_a:
        raise ValueError("rater sequences must be non-empty")
    matches = sum(1 for a, b in zip(rater_a, rater_b, strict=True) if a == b)
    return matches / len(rater_a)


def cohens_kappa(rater_a: Sequence[Hashable], rater_b: Sequence[Hashable]) -> float:
    """Cohen's kappa inter-rater reliability adjusted for chance agreement."""
    observed = agreement_rate(rater_a, rater_b)
    total = len(rater_a)
    counts_a = Counter(rater_a)
    counts_b = Counter(rater_b)
    labels = set(counts_a) | set(counts_b)
    expected = sum((counts_a[label] / total) * (counts_b[label] / total) for label in labels)
    if math.isclose(1.0 - expected, 0.0, abs_tol=1e-12):
        return 1.0 if math.isclose(observed, 1.0, abs_tol=1e-12) else 0.0
    return (observed - expected) / (1.0 - expected)
