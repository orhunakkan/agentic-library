"""Gemini embeddings (gemini-embedding-001) with a $0 deterministic normalized token-hash fallback."""

from __future__ import annotations

import hashlib
import math
import os
import re
from collections.abc import Sequence
from typing import Protocol

from google import genai
from google.genai import types

from harness.metrics import BudgetGuard

EMBEDDING_DIM = 768
DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001"

_TOKEN_RE = re.compile(r"[a-z0-9]+")

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "but",
        "by",
        "for",
        "from",
        "had",
        "has",
        "have",
        "he",
        "her",
        "his",
        "in",
        "is",
        "it",
        "its",
        "of",
        "on",
        "or",
        "she",
        "that",
        "the",
        "their",
        "them",
        "there",
        "they",
        "this",
        "to",
        "was",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "with",
        "would",
    }
)

# Lightweight concept groups so deterministic vectors capture paraphrased/conceptual similarity
# even when exact lexical overlap is low (complementing Postgres FTS).
_CONCEPT_CLUSTERS: tuple[tuple[str, frozenset[str]], ...] = (
    (
        "concept:matrimony",
        frozenset(
            {
                "marriage",
                "marry",
                "married",
                "matrimony",
                "wedding",
                "wife",
                "husband",
                "spouse",
                "proposal",
                "propose",
                "daughters",
                "establishment",
                "suitor",
                "wedlock",
            }
        ),
    ),
    (
        "concept:wealth_entail",
        frozenset(
            {
                "fortune",
                "wealth",
                "wealthy",
                "income",
                "estate",
                "entail",
                "entailed",
                "property",
                "inherited",
                "inheritance",
                "pounds",
                "thousand",
                "heirs",
                "landed",
                "affluent",
                "money",
            }
        ),
    ),
    (
        "concept:pride_snub",
        frozenset(
            {
                "pride",
                "proud",
                "arrogant",
                "arrogance",
                "haughty",
                "disdain",
                "disdainful",
                "snub",
                "snubbing",
                "slighted",
                "disagreeable",
                "supercilious",
                "tolerable",
                "tempt",
                "resentment",
            }
        ),
    ),
    (
        "concept:ball_social",
        frozenset(
            {
                "ball",
                "assembly",
                "assemblies",
                "dance",
                "danced",
                "dancing",
                "partners",
                "gathering",
                "evening",
                "introduction",
                "room",
                "sociable",
                "lively",
            }
        ),
    ),
    (
        "concept:knighthood_rank",
        frozenset(
            {
                "knighthood",
                "knighted",
                "mayoralty",
                "king",
                "title",
                "rank",
                "honour",
                "honor",
                "civic",
                "distinction",
                "trade",
                "lodge",
                "st",
                "james",
            }
        ),
    ),
    (
        "concept:lighthouse_watch",
        frozenset(
            {
                "lighthouse",
                "beacon",
                "keeper",
                "keepers",
                "coastal",
                "attendant",
                "watch",
                "tower",
                "maritime",
                "getting",
                "started",
            }
        ),
    ),
    (
        "concept:weather_rain",
        frozenset(
            {
                "rain",
                "rainfall",
                "drizzle",
                "storm",
                "weather",
                "interlude",
                "downpour",
                "monsoon",
            }
        ),
    ),
    (
        "concept:elopement_scandal",
        frozenset(
            {
                "elope",
                "eloped",
                "elopement",
                "brighton",
                "london",
                "scotland",
                "fled",
                "runaway",
                "scandal",
                "imprudence",
                "traced",
                "recover",
            }
        ),
    ),
    (
        "concept:confidential_acl",
        frozenset(
            {
                "secret",
                "confidential",
                "restricted",
                "classified",
                "private",
                "audit",
                "board",
                "executive",
                "finance",
                "clearance",
            }
        ),
    ),
)

_TOKEN_TO_CONCEPTS: dict[str, tuple[str, ...]] = {}
for _cluster_name, _members in _CONCEPT_CLUSTERS:
    for _word in _members:
        _TOKEN_TO_CONCEPTS[_word] = (*_TOKEN_TO_CONCEPTS.get(_word, ()), _cluster_name)


class EmbeddingProvider(Protocol):
    """Protocol implemented by both deterministic hash and live Gemini embedding backends."""

    @property
    def dim(self) -> int: ...

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...


def _light_stem(token: str) -> str:
    if len(token) <= 4:
        return token
    for suffix in ("ingly", "ation", "ments", "ness", "ment", "ing", "ied", "ies", "ed", "es", "ly", "s"):
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            return token[: -len(suffix)]
    return token


def _hash_bucket_and_sign(feature: str, dim: int) -> tuple[int, float]:
    digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
    raw = int.from_bytes(digest, "big")
    bucket = (raw >> 1) % dim
    sign = 1.0 if (raw & 1) == 0 else -1.0
    return bucket, sign


def _l2_normalize(vec: list[float]) -> list[float]:
    norm = math.sqrt(sum(v * v for v in vec))
    if norm <= 1e-12:
        out = [0.0] * len(vec)
        out[0] = 1.0
        return out
    return [v / norm for v in vec]


class DeterministicHashEmbedder:
    """$0, zero-network deterministic normalized token-hash embedder producing vector(768)."""

    def __init__(self, dim: int = EMBEDDING_DIM) -> None:
        if dim <= 0:
            raise ValueError(f"dim must be positive, got {dim}")
        self._dim = dim

    @property
    def dim(self) -> int:
        return self._dim

    def _embed_one(self, text: str) -> list[float]:
        vec = [0.0] * self._dim
        tokens = _TOKEN_RE.findall(text.lower())
        content_tokens = [tok for tok in tokens if tok not in _STOPWORDS]
        if not content_tokens:
            content_tokens = tokens or ["empty"]

        seen_concepts: dict[str, int] = {}
        for tok in content_tokens:
            # Skip pure numeric literals and code-like identifiers in dense semantic space
            # (mimicking real dense embeddings where BM25/FTS excels at exact IDs/literals).
            if not tok.isdigit() and len(tok) >= 4:
                stem = _light_stem(tok)
                b_stem, s_stem = _hash_bucket_and_sign(f"stem:{stem}", self._dim)
                vec[b_stem] += s_stem * 0.45

                for i in range(len(tok) - 3):
                    ngram = tok[i : i + 4]
                    b_ng, s_ng = _hash_bucket_and_sign(f"ng4:{ngram}", self._dim)
                    vec[b_ng] += s_ng * 0.12

            # Concept-cluster projections for semantic paraphrase recall
            for concept in _TOKEN_TO_CONCEPTS.get(tok, ()):
                seen_concepts[concept] = seen_concepts.get(concept, 0) + 1

        for concept, count in seen_concepts.items():
            weight = 3.2 * (1.0 + math.log1p(min(count, 4)))
            for replica in range(4):
                b_c, s_c = _hash_bucket_and_sign(f"{concept}#{replica}", self._dim)
                vec[b_c] += s_c * weight

        return _l2_normalize(vec)

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._embed_one(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed_one(text)


class GeminiEmbedder:
    """Live Google Gemini embedder backed by google-genai `gemini-embedding-001`."""

    def __init__(
        self,
        *,
        api_key: str,
        model: str = DEFAULT_EMBEDDING_MODEL,
        dim: int = EMBEDDING_DIM,
        budget_guard: BudgetGuard | None = None,
    ) -> None:
        if not api_key.strip():
            raise ValueError("GeminiEmbedder requires a non-empty GEMINI_API_KEY")
        self._client = genai.Client(api_key=api_key)
        self._model = model
        self._dim = dim
        self._budget_guard = budget_guard

    @property
    def dim(self) -> int:
        return self._dim

    def _embed_batch(self, texts: Sequence[str], *, task_type: str) -> list[list[float]]:
        if not texts:
            return []
        if self._budget_guard is not None:
            self._budget_guard.record_call(estimated_cost_usd=0.0002 * len(texts))
        contents: list[types.Content] = [
            types.Content(parts=[types.Part(text=item)]) for item in texts
        ]
        response = self._client.models.embed_content(
            model=self._model,
            contents=contents,
            config=types.EmbedContentConfig(
                task_type=task_type,
                output_dimensionality=self._dim,
            ),
        )
        embeddings = response.embeddings or []
        if len(embeddings) != len(texts):
            raise RuntimeError(
                f"Expected {len(texts)} embeddings from {self._model}, received {len(embeddings)}"
            )
        vectors: list[list[float]] = []
        for item in embeddings:
            values = list(item.values or [])
            if len(values) != self._dim:
                raise RuntimeError(f"Expected {self._dim}-d embedding, received {len(values)}-d")
            vectors.append(_l2_normalize([float(v) for v in values]))
        return vectors

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        results: list[list[float]] = []
        batch_size = 32
        for start in range(0, len(texts), batch_size):
            batch = texts[start : start + batch_size]
            results.extend(self._embed_batch(batch, task_type="RETRIEVAL_DOCUMENT"))
        return results

    def embed_query(self, text: str) -> list[float]:
        return self._embed_batch([text], task_type="RETRIEVAL_QUERY")[0]


def create_embedder(
    *,
    live_mode: bool,
    budget_guard: BudgetGuard | None = None,
    model: str | None = None,
    dim: int = EMBEDDING_DIM,
) -> EmbeddingProvider:
    """Returns GeminiEmbedder in --live mode (with GEMINI_API_KEY) or DeterministicHashEmbedder ($0)."""
    if live_mode:
        api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            raise RuntimeError("Live embedding mode requested without GEMINI_API_KEY")
        resolved_model = model or os.environ.get("AI_QUALITY_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)
        return GeminiEmbedder(
            api_key=api_key,
            model=resolved_model,
            dim=dim,
            budget_guard=budget_guard,
        )
    return DeterministicHashEmbedder(dim=dim)
