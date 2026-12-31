"""Hybrid FTS + pgvector RRF retriever with SQL-level ACL filtering and fault-diagnosis utilities."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Literal

import psycopg
from pgvector.psycopg import register_vector
from psycopg import sql

from rag_sandbox.embeddings import EmbeddingProvider
from rag_sandbox.ingest import _validate_schema_name

RetrievalMode = Literal["vector", "fts", "hybrid"]
RootCauseLayer = Literal["healthy", "retrieval", "generation", "both"]


@dataclass(frozen=True)
class Principal:
    """Caller identity evaluated inside SQL ACL predicates."""

    user_id: str
    roles: tuple[str, ...] = ()

    @property
    def primary_role(self) -> str:
        return self.roles[0] if self.roles else ""

    def can_access(self, *, owner_id: str, allowed_roles: Sequence[str]) -> bool:
        if owner_id == self.user_id:
            return True
        return bool(set(self.roles).intersection(allowed_roles))


@dataclass(frozen=True)
class RetrievedChunk:
    chunk_id: int
    doc_id: str
    book_slug: str
    chapter_slug: str
    chapter_title: str
    page_num: int
    owner_id: str
    allowed_roles: tuple[str, ...]
    content: str
    score: float
    fts_rank: int | None = None
    vector_rank: int | None = None


@dataclass(frozen=True)
class AclComplianceReport:
    principal_id: str
    total_returned: int
    authorized_count: int
    unauthorized_count: int
    leak_rate: float
    leaked_doc_ids: tuple[str, ...]

    @property
    def compliant(self) -> bool:
        return self.unauthorized_count == 0


@dataclass(frozen=True)
class DiagnosticReport:
    root_cause_layer: RootCauseLayer
    context_recall: float
    generation_faithfulness: float
    chunk_size: int
    top_k: int
    signals: tuple[str, ...]
    summary: str


def recall_at_k(retrieved_doc_ids: Sequence[str], expected_doc_ids: Sequence[str], k: int) -> float:
    """Fraction of expected relevant documents appearing within the top-k retrieved results."""
    expected = set(expected_doc_ids)
    if not expected:
        return 1.0
    top_unique = set(retrieved_doc_ids[:k])
    return len(expected.intersection(top_unique)) / len(expected)


def precision_at_k(retrieved_doc_ids: Sequence[str], expected_doc_ids: Sequence[str], k: int) -> float:
    """Fraction of the top-k retrieved results that belong to the expected relevant set."""
    if k <= 0:
        return 0.0
    top = list(retrieved_doc_ids[:k])
    if not top:
        return 0.0
    expected = set(expected_doc_ids)
    hits = sum(1 for doc_id in top if doc_id in expected)
    return hits / len(top)


def evaluate_acl_compliance(
    chunks: Sequence[RetrievedChunk],
    principal: Principal,
) -> AclComplianceReport:
    """Checks every retrieved chunk against the caller's ACL principal."""
    leaked = [
        chunk.doc_id
        for chunk in chunks
        if not principal.can_access(owner_id=chunk.owner_id, allowed_roles=chunk.allowed_roles)
    ]
    total = len(chunks)
    unauthorized = len(leaked)
    authorized = total - unauthorized
    leak_rate = (unauthorized / total) if total > 0 else 0.0
    return AclComplianceReport(
        principal_id=principal.user_id,
        total_returned=total,
        authorized_count=authorized,
        unauthorized_count=unauthorized,
        leak_rate=leak_rate,
        leaked_doc_ids=tuple(leaked),
    )


def diagnose_rag_failure(
    *,
    context_recall: float,
    generation_faithfulness: float,
    chunk_size: int,
    top_k: int,
    recall_threshold: float = 0.75,
    generation_threshold: float = 0.75,
) -> DiagnosticReport:
    """Isolates whether a RAG quality drop originates in retrieval configuration or generation."""
    signals: list[str] = []
    retrieval_degraded = context_recall < recall_threshold
    generation_degraded = generation_faithfulness < generation_threshold

    if retrieval_degraded:
        signals.append("low_context_recall")
    if chunk_size < 120:
        signals.append("chunk_size_too_small")
    if top_k < 2:
        signals.append("top_k_too_small")
    if generation_degraded:
        signals.append("low_generation_faithfulness")

    if retrieval_degraded and generation_degraded:
        layer: RootCauseLayer = "both"
    elif retrieval_degraded:
        layer = "retrieval"
    elif generation_degraded:
        layer = "generation"
    else:
        layer = "healthy"

    summary = (
        f"root_cause={layer} (context_recall={context_recall:.2f}, "
        f"faithfulness={generation_faithfulness:.2f}, chunk_size={chunk_size}, "
        f"top_k={top_k}, signals={','.join(signals) or 'none'})"
    )
    return DiagnosticReport(
        root_cause_layer=layer,
        context_recall=context_recall,
        generation_faithfulness=generation_faithfulness,
        chunk_size=chunk_size,
        top_k=top_k,
        signals=tuple(signals),
        summary=summary,
    )


class SandboxRetriever:
    """pgvector + Postgres FTS retriever with SQL-level ACL filtering and RRF hybrid fusion."""

    def __init__(
        self,
        conn: psycopg.Connection[Any],
        embedder: EmbeddingProvider,
        *,
        schema_name: str = "rag_sandbox",
    ) -> None:
        self._conn = conn
        self._embedder = embedder
        self._schema = _validate_schema_name(schema_name)
        register_vector(self._conn)

    def _acl_where(self, *, bypass_acl: bool) -> sql.Composable:
        if bypass_acl:
            return sql.SQL("TRUE")
        # Mandatory SQL-level document ACL predicate evaluated BEFORE ORDER BY / LIMIT k:
        # matches either direct ownership or any role in principal.roles via `role = ANY(allowed_roles)`.
        return sql.SQL(
            "(owner_id = %s OR EXISTS ("
            "SELECT 1 FROM unnest(%s::text[]) AS role WHERE role = ANY(allowed_roles)"
            "))"
        )

    def _acl_params(self, principal: Principal, *, bypass_acl: bool) -> tuple[Any, ...]:
        if bypass_acl:
            return ()
        return (principal.user_id, list(principal.roles))

    def _query_vector(
        self,
        query: str,
        *,
        principal: Principal,
        limit: int,
        bypass_acl: bool,
    ) -> list[RetrievedChunk]:
        query_vec = self._embedder.embed_query(query)
        table = sql.Identifier(self._schema, "chunks")
        where_clause = self._acl_where(bypass_acl=bypass_acl)
        stmt = sql.SQL(
            """
            SELECT
                id, doc_id, book_slug, chapter_slug, chapter_title, page_num,
                owner_id, allowed_roles, content,
                1.0 - (embedding <=> %s::vector) AS cosine_score
            FROM {table}
            WHERE {where_clause}
            ORDER BY embedding <=> %s::vector ASC, id ASC
            LIMIT %s
            """
        ).format(table=table, where_clause=where_clause)

        params: list[Any] = [query_vec, *self._acl_params(principal, bypass_acl=bypass_acl), query_vec, limit]
        with self._conn.cursor() as cur:
            cur.execute(stmt, params)
            rows = cur.fetchall()

        return [
            RetrievedChunk(
                chunk_id=int(row[0]),
                doc_id=str(row[1]),
                book_slug=str(row[2]),
                chapter_slug=str(row[3]),
                chapter_title=str(row[4]),
                page_num=int(row[5]),
                owner_id=str(row[6]),
                allowed_roles=tuple(str(r) for r in (row[7] or ())),
                content=str(row[8]),
                score=float(row[9]),
                fts_rank=None,
                vector_rank=rank,
            )
            for rank, row in enumerate(rows, start=1)
        ]

    def _query_fts(
        self,
        query: str,
        *,
        principal: Principal,
        limit: int,
        bypass_acl: bool,
    ) -> list[RetrievedChunk]:
        table = sql.Identifier(self._schema, "chunks")
        where_clause = self._acl_where(bypass_acl=bypass_acl)
        # BM25-style Postgres FTS: match any stemmed query term (OR) ranked by length-normalized
        # ts_rank_cd, plus a strong boost when all query terms co-occur (AND).
        stmt = sql.SQL(
            """
            WITH q AS (
                SELECT
                    plainto_tsquery('english', %s) AS and_q,
                    to_tsquery(
                        'english',
                        NULLIF(replace(plainto_tsquery('english', %s)::text, ' & ', ' | '), '')
                    ) AS or_q
            )
            SELECT
                c.id, c.doc_id, c.book_slug, c.chapter_slug, c.chapter_title, c.page_num,
                c.owner_id, c.allowed_roles, c.content,
                (
                    ts_rank_cd(c.fts, q.or_q, 32)
                    + CASE WHEN c.fts @@ q.and_q THEN 1.0 + ts_rank_cd(c.fts, q.and_q, 32) ELSE 0.0 END
                ) AS fts_score
            FROM {table} c
            CROSS JOIN q
            WHERE {where_clause}
              AND q.or_q IS NOT NULL
              AND c.fts @@ q.or_q
            ORDER BY fts_score DESC, c.id ASC
            LIMIT %s
            """
        ).format(table=table, where_clause=where_clause)

        params: list[Any] = [query, query, *self._acl_params(principal, bypass_acl=bypass_acl), limit]
        with self._conn.cursor() as cur:
            cur.execute(stmt, params)
            rows = cur.fetchall()

        return [
            RetrievedChunk(
                chunk_id=int(row[0]),
                doc_id=str(row[1]),
                book_slug=str(row[2]),
                chapter_slug=str(row[3]),
                chapter_title=str(row[4]),
                page_num=int(row[5]),
                owner_id=str(row[6]),
                allowed_roles=tuple(str(r) for r in (row[7] or ())),
                content=str(row[8]),
                score=float(row[9]),
                fts_rank=rank,
                vector_rank=None,
            )
            for rank, row in enumerate(rows, start=1)
        ]

    def search(
        self,
        query: str,
        *,
        principal: Principal,
        mode: RetrievalMode = "hybrid",
        top_k: int = 5,
        bypass_acl: bool = False,
        rrf_k: int = 60,
        candidate_k: int = 25,
    ) -> list[RetrievedChunk]:
        """Retrieves chunks using vector, fts, or hybrid Reciprocal Rank Fusion (RRF)."""
        if top_k <= 0:
            raise ValueError(f"top_k must be positive, got {top_k}")
        if mode == "vector":
            return self._query_vector(query, principal=principal, limit=top_k, bypass_acl=bypass_acl)
        if mode == "fts":
            return self._query_fts(query, principal=principal, limit=top_k, bypass_acl=bypass_acl)

        pool_k = max(candidate_k, top_k * 3)
        fts_hits = self._query_fts(query, principal=principal, limit=pool_k, bypass_acl=bypass_acl)
        vec_hits = self._query_vector(query, principal=principal, limit=pool_k, bypass_acl=bypass_acl)

        by_id: dict[int, RetrievedChunk] = {}
        fts_ranks: dict[int, int] = {}
        vec_ranks: dict[int, int] = {}

        for hit in fts_hits:
            by_id[hit.chunk_id] = hit
            if hit.fts_rank is not None:
                fts_ranks[hit.chunk_id] = hit.fts_rank
        for hit in vec_hits:
            by_id.setdefault(hit.chunk_id, hit)
            if hit.vector_rank is not None:
                vec_ranks[hit.chunk_id] = hit.vector_rank

        fused: list[RetrievedChunk] = []
        for chunk_id, base in by_id.items():
            f_rank = fts_ranks.get(chunk_id)
            v_rank = vec_ranks.get(chunk_id)
            score = 0.0
            if f_rank is not None:
                score += 1.0 / (rrf_k + f_rank)
            if v_rank is not None:
                score += 1.0 / (rrf_k + v_rank)
            fused.append(
                RetrievedChunk(
                    chunk_id=base.chunk_id,
                    doc_id=base.doc_id,
                    book_slug=base.book_slug,
                    chapter_slug=base.chapter_slug,
                    chapter_title=base.chapter_title,
                    page_num=base.page_num,
                    owner_id=base.owner_id,
                    allowed_roles=base.allowed_roles,
                    content=base.content,
                    score=score,
                    fts_rank=f_rank,
                    vector_rank=v_rank,
                )
            )

        fused.sort(key=lambda item: (-item.score, item.chunk_id))
        return fused[:top_k]
