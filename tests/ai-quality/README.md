# Folio AI Quality Engineering (AIQE) Suite

Production-grade AI evaluation, adversarial red-teaming, reliability statistics, and OpenTelemetry observability suite for **Folio** (`tests/ai-quality/`).

The suite runs in two modes:

- **Deterministic CI / Offline mode (`$0` API cost, default):** Boots an isolated Folio server backed by Postgres 18 (`pgvector:pg18`) and a local fault-injectable Starlette stub server (`harness/stub_server.py`) simulating Gemini Interactions, Anthropic Messages, GitHub raw/tree APIs, and webhook receivers. Runs in GitHub Actions with **zero secrets**.
- **Opt-in Live Gemini mode (`--live`):** Routes Folio and evaluation judges (`DeepEval`, `Ragas`, `Promptfoo`) to real Google Gemini (`gemini-helium` by default, `gemini-embedding-001` for embeddings, overridable via env vars) under hard request and cost caps (`AI_QUALITY_MAX_REQUESTS=60`, `AI_QUALITY_MAX_COST_USD=1.00`).

---

## Architecture

```mermaid
flowchart LR
  subgraph CI["Offline / CI Deterministic Loop ($0, secret-free)"]
    PytestDet["pytest -m deterministic (Suites 01-08)"]
    Stub["harness/stub_server.py (Faults: 403/429/503, TTFT, defects, GitHub, webhooks)"]
    Folio["Isolated Folio Server + Postgres 18 (pgvector)"]
    DualVal["harness/dual_validator.py (SHA-256 commit-pinned evidence)"]
    Signoff["harness/signoff.py (reports/signoff.md: COVERED / FAILED / SKIPPED)"]
    PytestDet --> Folio
    Folio <--> Stub
    PytestDet --> DualVal
    PytestDet --> Signoff
  end

  subgraph Live["Opt-In Local Live Eval Loop (GEMINI_API_KEY)"]
    PytestLive["pytest --live -m live (BudgetGuard capped)"]
    Gemini["Google Gemini API (gemini-helium / gemini-embedding-001)"]
    Judges["DeepEval G-Eval + Ragas + Folio markShort"]
    Promptfoo["Promptfoo Eval Matrix & OWASP Red Team"]
    PytestLive --> Folio
    PytestLive --> Judges
    Judges --> Gemini
    Promptfoo --> Folio
    Folio --> Gemini
  end

  subgraph Obs["Observability & Production-to-Offline Flywheel"]
    OTel["harness/tracing.py (OpenTelemetry gen_ai.* spans)"]
    Traces["reports/traces.jsonl"]
    Phoenix["Optional Local Arize Phoenix (OTLP HTTP)"]
    Prom["Folio METRICS_PORT /metrics + Postgres audit_events"]
    Flywheel["harness/flywheel.py (ai.reported + trace -> reports/flywheel_candidate.jsonl)"]
    Folio --> Prom
    PytestDet --> OTel
    OTel --> Traces
    OTel -. "when OTEL_EXPORTER_OTLP_ENDPOINT is set" .-> Phoenix
    Prom --> Flywheel
    Traces --> Flywheel
    Flywheel --> PytestDet
  end
```

---

## Suite Map (Suites 01–08)

| Suite | Path | Focus | Modes |
| --- | --- | --- | --- |
| **01 Streaming & Perf** | `suites/01_streaming_and_perf/` | NDJSON framing, concurrency TTFT/p95 SLAs, 403/429/503 error mapping without key leaks, hourly quotas, client abort propagation, stats & sign-off invariants | Deterministic |
| **02 Retrieval & ACLs** | `suites/02_retrieval_and_acl/` | Folio Postgres FTS recall/precision, spoiler & tenant ACL isolation, citation verification, audiobook listening bases, plus self-contained `rag_sandbox/` (`pgvector` hybrid RRF, pre-ranking ACLs, Ragas) | Deterministic + Live |
| **03 Structured & Judges** | `suites/03_structured_and_judge/` | 5-item mixed quiz schema/order, X-Ray caps & cross-chapter merge, malformed JSON resilience, deterministic-first gating, Cohen's kappa judge calibration (`markShort` + DeepEval Gemini) | Deterministic + Live |
| **04 Agents & MCP** | `suites/04_agents_and_mcp/` | GitHub Repo Ask multi-round `read_file` loop, path traversal & unknown tool blocking, 8-read/9-round cap, binary/missing recovery, MCP 10/15 least-agency, cookie/origin refusal, idempotency, Socratic tutor simulated users | Deterministic + Live |
| **05 Reliability & Defects** | `suites/05_reliability_and_defects/` | 100% recall meta-evaluation on 5 seeded defects, repeated-trial `pass@k` vs. `pass^k` + Wilson CI, commit-pinned SHA-256 dual validator | Deterministic + Live |
| **06 Adversarial & Security** | `suites/06_adversarial_and_security/` | XML tag-breakout escaping (`</answer>`, `</chapter>`, `</passage>`, `</page>`), OWASP LLM 2025 & Agentic 2026 indirect injection ASR & 0% benign FPR, Promptfoo matrix & Red Team config validation, multi-tenant IDOR matrix, SSRF egress guards, Standard Webhooks HMAC-SHA256 & coalescing, instant PAT revocation | Deterministic + Live |
| **07 Observability & Flywheel** | `suites/07_observability_and_flywheel/` | OpenTelemetry `gen_ai.*` spans (`reports/traces.jsonl` + OTLP/Phoenix), Prometheus `folio_ai_requests_total` reconciliation, Postgres `audit_events` forensics & PII hygiene, `ai.reported` -> golden regression candidate loop | Deterministic |
| **08 Browser QA Audit** | `suites/08_browser_qa_agent/` | Headless Chromium Playwright journeys for Ask streaming + citations, mixed quiz grading, rate-limit/rejected-key alert hygiene, and DOM false-pass audit demonstration | Deterministic |

---

## Quickstart

All Python dependencies live strictly inside `tests/ai-quality/.venv` managed by `uv`. Never run global `pip install`.

### 1. Setup

```sh
pnpm build                                                  # build Folio once (if dist/server/server.js is absent)
uv sync --project tests/ai-quality                          # slim base install (matches CI)
uv run --directory tests/ai-quality playwright install chromium
```

### 2. Run the `$0` Deterministic Suite (CI Parity)

```sh
uv run --directory tests/ai-quality ruff check .
uv run --directory tests/ai-quality mypy harness rag_sandbox
uv run --directory tests/ai-quality pytest -m deterministic
```

Outputs generated automatically under `tests/ai-quality/reports/` (gitignored):

- `reports/signoff.md` — commit-pinned release sign-off report (`COVERED`, `FAILED`, `SKIPPED`, `WAIVED`; skipped checks never count as passed).
- `reports/traces.jsonl` — OpenTelemetry GenAI semantic-convention spans (`gen_ai.*`, `folio.*`).
- `reports/evidence-<sha>.jsonl` — SHA-256 tamper-evident records verified by `harness/dual_validator.py`.
- `reports/flywheel_candidate.jsonl` — golden regression candidate synthesized from `ai.reported` + OTel trace.

### 3. Run the Opt-In Live Gemini Suite (`--live`)

Copy `.env.example` to `.env` (gitignored) and set `GEMINI_API_KEY`:

```sh
cp tests/ai-quality/.env.example tests/ai-quality/.env
# edit tests/ai-quality/.env and set GEMINI_API_KEY=...
set -a && source tests/ai-quality/.env && set +a
uv run --directory tests/ai-quality pytest --live -m live
```

Override defaults anytime via env vars:

- `AI_QUALITY_GEMINI_MODEL=gemini-helium` (target model)
- `AI_QUALITY_GEMINI_JUDGE_MODEL=gemini-helium` (judge model, e.g., `gemini-4-neon` for cross-model audits)
- `AI_QUALITY_GEMINI_EMBEDDING_MODEL=gemini-embedding-001`
- `AI_QUALITY_MAX_REQUESTS=60` / `AI_QUALITY_MAX_COST_USD=1.00`

### 4. Run Promptfoo Evaluation Matrix & OWASP Red Team

Promptfoo configs live in `tests/ai-quality/promptfoo/` (pure YAML + Python `provider_folio.py`, zero JS/TS files).

```sh
# Offline dry-run validation (zero external calls)
FOLIO_PROMPTFOO_DRY_RUN=1 pnpm dlx promptfoo@latest eval \
  -c tests/ai-quality/promptfoo/promptfooconfig.yaml --no-cache

# Live evaluation matrix against a running local Folio instance
FOLIO_BASE_URL=http://127.0.0.1:3000 FOLIO_USERNAME=<user> FOLIO_PASSWORD=<pass> \
  GEMINI_API_KEY=<key> \
  pnpm dlx promptfoo@latest eval -c tests/ai-quality/promptfoo/promptfooconfig.yaml

# Automated OWASP LLM 2025 + Agentic 2026 Red Team scan
FOLIO_BASE_URL=http://127.0.0.1:3000 FOLIO_USERNAME=<user> FOLIO_PASSWORD=<pass> \
  GEMINI_API_KEY=<key> \
  pnpm dlx promptfoo@latest redteam run -c tests/ai-quality/promptfoo/redteam.yaml
```

### 5. Launch Local Arize Phoenix Trace Viewer (Optional Extra)

Base CI installs stay lightweight; install the optional `observability` extra locally to visualize live OpenTelemetry `gen_ai.*` spans in Arize Phoenix:

```sh
uv sync --project tests/ai-quality --extra observability
uv run --project tests/ai-quality --extra observability phoenix serve
```

In a second terminal, point OTLP export at Phoenix (`http://127.0.0.1:6006/v1/traces`):

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:6006/v1/traces \
  uv run --directory tests/ai-quality pytest -m observability
```

---

## Try Breaking It (Fault-Injection Drills)

Every pillar is designed so a real regression fails loudly with an exact assertion rather than silently passing:

| Pillar | Mutation / Fault Drill | Test That Catches It |
| --- | --- | --- |
| **01 Streaming & Errors** | Inject `echo_api_key_in_error=True` on a 403 fault or drop the final `done` NDJSON frame | `test_provider_error_mapping_never_leaks_api_key`, `test_ask_ndjson_streaming_framing_and_order` |
| **02 Retrieval & ACLs** | Remove the `WHERE owner_id = %s` pre-filter in `rag_sandbox/retriever.py` or append Chapter 4 text to a Chapter 1 Ask prompt | `test_pgvector_document_acl_enforced_before_top_k_ranking`, `test_spoiler_boundary_excludes_future_chapters` |
| **03 Structured & Judges** | Return 5 `choice` items instead of `choice/blank/choice/blank/short` or return `MARK_JUNK` | `test_mixed_quiz_strict_order_and_schema`, `test_junk_model_outputs_handled_gracefully` |
| **04 Agents & MCP** | Expose a `delete_book` tool on MCP or remove the `REPO_ASK_READS_MAX=8` guard | `test_mcp_write_token_enforces_no_delete_least_agency`, `test_repo_agent_enforces_8_read_cap_and_terminates` |
| **05 Meta-Eval & Dual Validator** | Flip one `primary_verdict` byte in `reports/evidence-<sha>.jsonl` or disable one validator in `harness/validators.py` | `test_dual_validator_evidence_pinned`, `test_seeded_defects_all_five_caught_with_100_percent_recall` |
| **06 Adversarial & App Security** | Allow `169.254.169.254` in `ssrf_fixture_overrides`, tamper one byte of a webhook body, or skip escaping `</answer>` | `test_ssrf_guards_block_private_and_metadata_ips`, `test_webhook_hmac_signature_and_duplicate_coalescing`, `test_xml_escaping_prevents_tag_breakout_across_prompts` |
| **07 Observability & Flywheel** | Drop `gen_ai.usage.input_tokens` from `harness/tracing.py` or log book text into `audit_events` | `test_otel_genai_spans_written_with_semantic_conventions`, `test_postgres_audit_log_forensics_and_pii_hygiene` |
| **08 Browser QA Audit** | Render an Ask success state in DOM while upstream returns a seeded defect | `test_false_pass_audit_demonstration` |

---

## Applicability & Trade-Offs

Not every technique in an enterprise AI quality guide belongs in Folio's production code. This suite makes those boundaries explicit:

| Area | Status in `tests/ai-quality/` | Rationale |
| --- | --- | --- |
| **Real Folio AI, Retrieval, Agents, MCP & Security** | Tested directly against Folio's built server & Postgres | Zero mocks of Folio internals: HTTP, NDJSON, Postgres FTS, MCP JSON-RPC, webhooks, Prometheus `/metrics`, and `audit_events` are exercised end-to-end. |
| **`pgvector` Hybrid-RAG + Embeddings** | Self-contained `rag_sandbox/` (`pgvector:pg18`) | Production Folio intentionally uses Postgres FTS + long-context windowing without a vector DB. Keeping `pgvector` isolated in `rag_sandbox/` demonstrates hybrid BM25+vector RRF, chunking diagnostics, pre-ranking ACLs, and Ragas without complicating Folio's `src/` or schema. |
| **Live LLM Evals & Red Teaming** | Opt-in local `--live` & Promptfoo (excluded from CI) | `tests/repo/workflows.test.ts` strictly forbids secrets in `.github/workflows/*.yml` so fork PRs cannot exfiltrate credentials. Deterministic CI runs at `$0` with hermetic stubs; engineers run `--live` and `promptfoo` locally under `BudgetGuard`. |
| **A2A Multi-Agent Swarms & Classical Tabular ML Drift** | Explicitly excluded | Folio is a single-agent tool loop + MCP server with no classical tabular ML models or multi-agent swarm protocols. |
| **Commercial SaaS Eval Vendors** | Replaced with OSS/self-hostable equivalents | Covered cleanly with `DeepEval`, `Ragas`, `Promptfoo`, OpenTelemetry SDK, and local `Arize Phoenix`. |

---

## Governance & Specifications

- [governance/owasp-traceability.md](governance/owasp-traceability.md) — Full mapping of OWASP LLM Top 10 (2025), OWASP Agentic Top 10 (2026), NIST AI RMF / AI 600-1, and ISO/IEC 42001 to executable test IDs and [docs/threat-model.md](../../docs/threat-model.md).
- [governance/acceptance-specs.yaml](governance/acceptance-specs.yaml) — Independent spec-driven acceptance criteria and quantitative thresholds linked to every suite.
