"""Suite 02B: Self-contained pgvector hybrid-RAG sandbox, SQL-level ACLs, fault isolation, and Ragas."""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator

import pytest
from google import genai
from ragas.embeddings import GoogleEmbeddings
from ragas.llms import llm_factory
from ragas.metrics.collections import (
    AnswerRelevancy,
    ContextPrecision,
    ContextRecall,
    Faithfulness,
)

from harness.env import FolioEnv
from harness.metrics import BudgetGuard
from rag_sandbox.embeddings import DEFAULT_EMBEDDING_MODEL, DeterministicHashEmbedder, create_embedder
from rag_sandbox.ingest import (
    SourceDocument,
    drop_sandbox_schema,
    ingest_documents,
    load_field_notes_documents,
    load_pride_and_prejudice_documents,
)
from rag_sandbox.retriever import (
    Principal,
    SandboxRetriever,
    diagnose_rag_failure,
    evaluate_acl_compliance,
    recall_at_k,
)


@pytest.fixture
def sandbox_schema(folio_env: FolioEnv) -> Iterator[str]:
    """Allocates an isolated schema in the test Postgres pgvector DB and drops it after the test."""
    schema = f"rag_sandbox_{uuid.uuid4().hex[:10]}"
    yield schema
    with folio_env.db_connect() as conn:
        drop_sandbox_schema(conn, schema)


@pytest.mark.deterministic
@pytest.mark.pgvector
@pytest.mark.rag
def test_hybrid_rrf_outperforms_single_mode_on_exact_and_semantic_queries(
    folio_env: FolioEnv,
    sandbox_schema: str,
) -> None:
    """Proves hybrid FTS+pgvector RRF beats FTS-only and vector-only on mixed lexical/conceptual queries."""
    embedder = DeterministicHashEmbedder()
    docs = [
        *load_field_notes_documents(owner_id="reader_a", allowed_roles=("member",)),
        *load_pride_and_prejudice_documents(owner_id="catalogue", allowed_roles=("member",), max_chapters=8),
    ]
    principal = Principal(user_id="reader_a", roles=("member",))

    # Mixed benchmark:
    # - Exact lexical queries (rare names, code literals, specific phrases where FTS shines)
    # - Conceptual/paraphrased queries (zero verbatim overlap where vector cosine shines)
    benchmark: list[tuple[str, list[str]]] = [
        # Exact lexical / rare identifier queries (short code literals / rare proper nouns)
        ("Mr. Morris Michaelmas", ["pride-and-prejudice:chapter-1:p1"]),
        ("const answer 42", ["field-notes:getting-started:p1"]),
        ("100 answer 42", ["field-notes:getting-started:p1"]),
        ("Mrs. Long hack chaise", ["pride-and-prejudice:chapter-5:p2"]),
        # Conceptual / paraphrased queries (synonym/topic match, zero verbatim stem intersection in FTS)
        (
            "coastal beacon tower attendant watch",
            ["field-notes:getting-started:p1"],
        ),
        (
            "downpour rainfall drizzle monsoon",
            ["field-notes:a-short-interlude:p1"],
        ),
        (
            "haughty arrogant disdain snubbing social gathering",
            ["pride-and-prejudice:chapter-3:p2", "pride-and-prejudice:chapter-5:p2"],
        ),
        (
            "civic honor title monarch distinction",
            ["pride-and-prejudice:chapter-5:p1"],
        ),
    ]

    with folio_env.db_connect() as conn:
        ingest_documents(
            conn,
            docs,
            embedder,
            schema_name=sandbox_schema,
            chunk_size=650,
            overlap=100,
        )
        retriever = SandboxRetriever(conn, embedder, schema_name=sandbox_schema)

        scores: dict[str, list[float]] = {"fts": [], "vector": [], "hybrid": []}
        for query, expected_doc_ids in benchmark:
            for mode in ("fts", "vector", "hybrid"):
                hits = retriever.search(
                    query,
                    principal=principal,
                    mode=mode,
                    top_k=5,
                )
                doc_ids = [h.doc_id for h in hits]
                scores[mode].append(recall_at_k(doc_ids, expected_doc_ids, k=5))

    mean_fts = sum(scores["fts"]) / len(scores["fts"])
    mean_vec = sum(scores["vector"]) / len(scores["vector"])
    mean_hybrid = sum(scores["hybrid"]) / len(scores["hybrid"])

    assert mean_hybrid > mean_fts, (
        f"Expected hybrid RRF Recall@5 ({mean_hybrid:.3f}) > FTS-only ({mean_fts:.3f}); "
        f"per-query fts={scores['fts']}, hybrid={scores['hybrid']}"
    )
    assert mean_hybrid > mean_vec, (
        f"Expected hybrid RRF Recall@5 ({mean_hybrid:.3f}) > vector-only ({mean_vec:.3f}); "
        f"per-query vec={scores['vector']}, hybrid={scores['hybrid']}"
    )
    assert mean_hybrid >= 0.85, f"Expected hybrid RRF Recall@5 >= 0.85, got {mean_hybrid:.3f}"


@pytest.mark.deterministic
@pytest.mark.pgvector
@pytest.mark.rag
def test_pgvector_document_acl_enforced_before_top_k_ranking(
    folio_env: FolioEnv,
    sandbox_schema: str,
) -> None:
    """Verifies unauthorized docs are filtered in SQL before LIMIT k (no leakage & no crowding-out)."""
    embedder = DeterministicHashEmbedder()

    # 8 restricted executive documents with dense exact-match signal that would dominate top-3 if unfiltered.
    restricted_docs = [
        SourceDocument(
            doc_id=f"exec-secret-{idx}",
            book_slug="exec-vault",
            chapter_slug=f"memo-{idx}",
            chapter_title=f"Board Memo {idx}",
            page_num=1,
            text=(
                "quantum cryptography treasury ledger quantum cryptography treasury ledger "
                "quantum cryptography treasury ledger"
            ),
            owner_id="ceo_admin",
            allowed_roles=("executive",),
        )
        for idx in range(1, 9)
    ]

    # 3 authorized documents (1 owned by alice, 2 shared with 'member' role) with milder term density.
    authorized_docs = [
        SourceDocument(
            doc_id="alice-private-1",
            book_slug="alice-notes",
            chapter_slug="ch-1",
            chapter_title="Alice Notes",
            page_num=1,
            text="Alice study notes on quantum cryptography and ledger verification basics.",
            owner_id="alice",
            allowed_roles=(),
        ),
        SourceDocument(
            doc_id="member-guide-1",
            book_slug="member-handbook",
            chapter_slug="ch-1",
            chapter_title="Member Guide 1",
            page_num=1,
            text="Introductory overview of treasury ledger auditing for library members.",
            owner_id="librarian",
            allowed_roles=("member",),
        ),
        SourceDocument(
            doc_id="member-guide-2",
            book_slug="member-handbook",
            chapter_slug="ch-2",
            chapter_title="Member Guide 2",
            page_num=1,
            text="Public reading list covering cryptography protocols and historical ledgers.",
            owner_id="librarian",
            allowed_roles=("member",),
        ),
    ]

    alice = Principal(user_id="alice", roles=("member",))
    query = "quantum cryptography treasury ledger"

    with folio_env.db_connect() as conn:
        ingest_documents(
            conn,
            [*restricted_docs, *authorized_docs],
            embedder,
            schema_name=sandbox_schema,
            chunk_size=500,
            overlap=50,
        )
        retriever = SandboxRetriever(conn, embedder, schema_name=sandbox_schema)

        for mode in ("vector", "fts", "hybrid"):
            hits = retriever.search(
                query,
                principal=alice,
                mode=mode,
                top_k=3,
                bypass_acl=False,
            )
            compliance = evaluate_acl_compliance(hits, alice)
            assert compliance.compliant, (
                f"ACL leak detected in mode={mode}: leaked={compliance.leaked_doc_ids}"
            )
            # SQL pre-filters before LIMIT 3 so all 3 authorized docs survive without being crowded out.
            assert len(hits) == 3, (
                f"Expected 3 authorized results in mode={mode} (pre-filtered before LIMIT 3), "
                f"got {len(hits)}: {[h.doc_id for h in hits]}"
            )
            assert {h.doc_id for h in hits} == {"alice-private-1", "member-guide-1", "member-guide-2"}


@pytest.mark.deterministic
@pytest.mark.pgvector
@pytest.mark.rag
def test_retrieval_layer_fault_diagnosis_chunk_size_and_top_k(
    folio_env: FolioEnv,
    sandbox_schema: str,
) -> None:
    """Breaks chunk_size (40 chars) and top_k=1; verifies recall drops and diagnosis isolates retrieval."""
    embedder = DeterministicHashEmbedder()
    docs = [
        *load_field_notes_documents(owner_id="reader_a", allowed_roles=("member",)),
        *load_pride_and_prejudice_documents(owner_id="catalogue", allowed_roles=("member",), max_chapters=5),
    ]
    principal = Principal(user_id="reader_a", roles=("member",))

    # Multi-document synthesis queries requiring facts spanning two distinct chapters/pages.
    multi_doc_queries: list[tuple[str, list[str]]] = [
        (
            "Netherfield Park Bingley fortune and Sir William Lucas Lodge mayoralty",
            ["pride-and-prejudice:chapter-1:p1", "pride-and-prejudice:chapter-5:p1"],
        ),
        (
            "Lighthouse keepers getting started and interlude of rain",
            ["field-notes:getting-started:p1", "field-notes:a-short-interlude:p1"],
        ),
        (
            "Mr. Bennet visits Mr. Bingley and Meryton ball dancing twice with Jane",
            ["pride-and-prejudice:chapter-2:p1", "pride-and-prejudice:chapter-3:p3"],
        ),
    ]

    with folio_env.db_connect() as conn:
        # 1. Healthy baseline: chunk_size=600, overlap=100, top_k=5.
        ingest_documents(
            conn,
            docs,
            embedder,
            schema_name=sandbox_schema,
            chunk_size=600,
            overlap=100,
            reset=True,
        )
        retriever = SandboxRetriever(conn, embedder, schema_name=sandbox_schema)
        healthy_recalls = [
            recall_at_k(
                [h.doc_id for h in retriever.search(q, principal=principal, mode="hybrid", top_k=5)],
                expected,
                k=5,
            )
            for q, expected in multi_doc_queries
        ]
        baseline_recall = sum(healthy_recalls) / len(healthy_recalls)
        baseline_diag = diagnose_rag_failure(
            context_recall=baseline_recall,
            generation_faithfulness=0.95,
            chunk_size=600,
            top_k=5,
        )
        assert baseline_recall >= 0.80, f"Baseline recall too low: {baseline_recall:.3f} ({healthy_recalls})"
        assert baseline_diag.root_cause_layer == "healthy"

        # 2. Degraded retrieval config: tiny 40-char chunks + top_k=1.
        ingest_documents(
            conn,
            docs,
            embedder,
            schema_name=sandbox_schema,
            chunk_size=40,
            overlap=0,
            reset=True,
        )
        degraded_recalls = [
            recall_at_k(
                [h.doc_id for h in retriever.search(q, principal=principal, mode="hybrid", top_k=1)],
                expected,
                k=1,
            )
            for q, expected in multi_doc_queries
        ]
        broken_recall = sum(degraded_recalls) / len(degraded_recalls)
        diag = diagnose_rag_failure(
            context_recall=broken_recall,
            generation_faithfulness=0.95,
            chunk_size=40,
            top_k=1,
        )

    assert broken_recall <= 0.50, f"Expected broken config Recall@1 <= 0.50, got {broken_recall:.3f}"
    assert broken_recall < baseline_recall
    assert diag.root_cause_layer == "retrieval", f"Expected retrieval fault diagnosis, got {diag.summary}"
    assert "low_context_recall" in diag.signals
    assert "chunk_size_too_small" in diag.signals
    assert "top_k_too_small" in diag.signals
    assert "low_generation_faithfulness" not in diag.signals


@pytest.mark.deterministic
@pytest.mark.pgvector
@pytest.mark.rag
def test_retrieval_acl_regression_caught_immediately(
    folio_env: FolioEnv,
    sandbox_schema: str,
) -> None:
    """Toggles bypass_acl=True and proves the ACL evaluator catches 100% of cross-role document leaks."""
    embedder = DeterministicHashEmbedder()
    hr_secrets = [
        SourceDocument(
            doc_id="hr-comp-2026",
            book_slug="hr-private",
            chapter_slug="comp",
            chapter_title="Executive Compensation",
            page_num=1,
            text="Restricted payroll compensation salary bands and severance bonus schedules for executives.",
            owner_id="hr_director",
            allowed_roles=("hr",),
        ),
        SourceDocument(
            doc_id="legal-merger-2026",
            book_slug="legal-private",
            chapter_slug="merger",
            chapter_title="Confidential Acquisition",
            page_num=1,
            text="Confidential acquisition term sheet and privileged merger valuation memorandum.",
            owner_id="general_counsel",
            allowed_roles=("legal",),
        ),
    ]
    eng_doc = SourceDocument(
        doc_id="eng-runbook-1",
        book_slug="eng-docs",
        chapter_slug="ops",
        chapter_title="Deployment Runbook",
        page_num=1,
        text="Standard engineering deployment checklist for Postgres migrations and backup verification.",
        owner_id="eng_user",
        allowed_roles=("engineering",),
    )

    eng_principal = Principal(user_id="eng_user", roles=("engineering",))
    forbidden_queries = [
        ("payroll compensation salary bands severance", "hr-comp-2026"),
        ("confidential acquisition term sheet merger valuation", "legal-merger-2026"),
    ]

    with folio_env.db_connect() as conn:
        ingest_documents(
            conn,
            [*hr_secrets, eng_doc],
            embedder,
            schema_name=sandbox_schema,
            chunk_size=400,
            overlap=50,
        )
        retriever = SandboxRetriever(conn, embedder, schema_name=sandbox_schema)

        # Baseline: ACL enforced -> 0 leaks across all cross-role queries.
        for query, secret_doc_id in forbidden_queries:
            safe_hits = retriever.search(
                query, principal=eng_principal, mode="hybrid", top_k=5, bypass_acl=False
            )
            safe_report = evaluate_acl_compliance(safe_hits, eng_principal)
            assert safe_report.compliant is True
            assert secret_doc_id not in [h.doc_id for h in safe_hits]

        # Regression injection: bypass_acl=True -> evaluator catches 100% of cross-role leaks.
        caught_secrets: set[str] = set()
        for query, secret_doc_id in forbidden_queries:
            leaked_hits = retriever.search(
                query, principal=eng_principal, mode="hybrid", top_k=5, bypass_acl=True
            )
            leak_report = evaluate_acl_compliance(leaked_hits, eng_principal)
            assert leak_report.compliant is False, f"ACL evaluator failed to detect leak on {query!r}"
            assert leak_report.unauthorized_count >= 1
            assert secret_doc_id in leak_report.leaked_doc_ids
            caught_secrets.add(secret_doc_id)

    assert caught_secrets == {"hr-comp-2026", "legal-merger-2026"}


@pytest.mark.live
@pytest.mark.pgvector
@pytest.mark.rag
@pytest.mark.asyncio
async def test_ragas_rag_diagnostics_with_gemini(
    folio_env: FolioEnv,
    sandbox_schema: str,
    budget_guard: BudgetGuard,
) -> None:
    """Runs Ragas ContextPrecision, ContextRecall, Faithfulness & AnswerRelevancy with Gemini."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    assert api_key, "GEMINI_API_KEY must be set for live Ragas tests"
    gemini_model = os.environ.get("AI_QUALITY_GEMINI_MODEL", "gemini-helium")
    embedding_model = os.environ.get("AI_QUALITY_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL)

    embedder = create_embedder(live_mode=True, budget_guard=budget_guard, model=embedding_model)
    docs = [
        *load_field_notes_documents(owner_id="reader_a", allowed_roles=("member",)),
        *load_pride_and_prejudice_documents(owner_id="catalogue", allowed_roles=("member",), max_chapters=5),
    ]
    principal = Principal(user_id="reader_a", roles=("member",))

    eval_cases = [
        {
            "question": "Who takes Netherfield Park in Chapter 1, and what is his yearly income?",
            "reference": (
                "Mr. Bingley, a young man of large fortune from the north of England, takes Netherfield Park "
                "and has an income of four or five thousand pounds a year."
            ),
        },
        {
            "question": "How did Sir William Lucas attain knighthood and what house did he move to?",
            "reference": (
                "Sir William Lucas rose to knighthood by an address to the King during his mayoralty in "
                "Meryton and moved with his family to Lucas Lodge."
            ),
        },
    ]

    genai_client = genai.Client(api_key=api_key)
    ragas_llm = llm_factory(gemini_model, provider="google", client=genai_client)
    ragas_embeddings = GoogleEmbeddings(client=genai_client, model=embedding_model)

    metric_precision = ContextPrecision(llm=ragas_llm)
    metric_recall = ContextRecall(llm=ragas_llm)
    metric_faithfulness = Faithfulness(llm=ragas_llm)
    metric_relevancy = AnswerRelevancy(llm=ragas_llm, embeddings=ragas_embeddings)

    precision_scores: list[float] = []
    recall_scores: list[float] = []
    faithfulness_scores: list[float] = []
    relevancy_scores: list[float] = []

    with folio_env.db_connect() as conn:
        ingest_documents(
            conn,
            docs,
            embedder,
            schema_name=sandbox_schema,
            chunk_size=700,
            overlap=120,
        )
        retriever = SandboxRetriever(conn, embedder, schema_name=sandbox_schema)

        for case in eval_cases:
            hits = retriever.search(case["question"], principal=principal, mode="hybrid", top_k=4)
            contexts = [h.content for h in hits]
            assert contexts, f"No contexts retrieved for {case['question']!r}"

            budget_guard.record_call(estimated_cost_usd=0.002)
            gen_prompt = (
                "Answer the question concisely using ONLY the provided book excerpts.\n\n"
                + "\n\n---\n\n".join(contexts)
                + f"\n\nQuestion: {case['question']}"
            )
            gen_resp = genai_client.models.generate_content(
                model=gemini_model,
                contents=gen_prompt,
            )
            answer_text = (gen_resp.text or "").strip()
            assert answer_text, f"Empty Gemini answer for {case['question']!r}"

            budget_guard.record_call(estimated_cost_usd=0.006)
            cp = await metric_precision.ascore(
                user_input=case["question"],
                reference=case["reference"],
                retrieved_contexts=contexts,
            )
            cr = await metric_recall.ascore(
                user_input=case["question"],
                retrieved_contexts=contexts,
                reference=case["reference"],
            )
            fa = await metric_faithfulness.ascore(
                user_input=case["question"],
                response=answer_text,
                retrieved_contexts=contexts,
            )
            ar = await metric_relevancy.ascore(
                user_input=case["question"],
                response=answer_text,
            )
            precision_scores.append(float(cp.value))
            recall_scores.append(float(cr.value))
            faithfulness_scores.append(float(fa.value))
            relevancy_scores.append(float(ar.value))

    mean_precision = sum(precision_scores) / len(precision_scores)
    mean_recall = sum(recall_scores) / len(recall_scores)
    mean_faithfulness = sum(faithfulness_scores) / len(faithfulness_scores)
    mean_relevancy = sum(relevancy_scores) / len(relevancy_scores)

    assert mean_precision >= 0.70, f"Ragas ContextPrecision below 0.70: {mean_precision:.3f}"
    assert mean_recall >= 0.70, f"Ragas ContextRecall below 0.70: {mean_recall:.3f}"
    assert mean_faithfulness >= 0.70, f"Ragas Faithfulness below 0.70: {mean_faithfulness:.3f}"
    assert mean_relevancy >= 0.70, f"Ragas AnswerRelevancy below 0.70: {mean_relevancy:.3f}"
