"""Chunking, ACL-tagged ingestion, and isolated Postgres pgvector schema setup."""

from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
import zipfile
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg
from pgvector.psycopg import register_vector
from psycopg import sql

from rag_sandbox.embeddings import EMBEDDING_DIM, EmbeddingProvider

REPO_ROOT = Path(__file__).resolve().parents[3]
FIELD_NOTES_EPUB = REPO_ROOT / "tests" / "fixtures" / "imports" / "field-notes.epub"
PRIDE_AND_PREJUDICE_JSON = REPO_ROOT / "tests" / "fixtures" / "content" / "books" / "pride-and-prejudice.json"

_SCHEMA_NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\s+")
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class SourceDocument:
    """A logical source page/document to chunk and ingest with document-level ACL metadata."""

    doc_id: str
    book_slug: str
    chapter_slug: str
    chapter_title: str
    page_num: int
    text: str
    owner_id: str
    allowed_roles: tuple[str, ...] = ()


@dataclass(frozen=True)
class ChunkRecord:
    """A single chunk inserted into the isolated pgvector sandbox table."""

    doc_id: str
    book_slug: str
    chapter_slug: str
    chapter_title: str
    page_num: int
    chunk_index: int
    owner_id: str
    allowed_roles: tuple[str, ...]
    content: str


def _validate_schema_name(schema_name: str) -> str:
    if not _SCHEMA_NAME_RE.match(schema_name):
        raise ValueError(f"Invalid sandbox schema name: {schema_name!r}")
    if schema_name in {"public", "pg_catalog", "information_schema"}:
        raise ValueError(f"Refusing to operate on reserved schema {schema_name!r}")
    return schema_name


def _slugify(text: str) -> str:
    return _SLUG_NON_ALNUM_RE.sub("-", text.lower()).strip("-")


def _strip_html(html: str) -> str:
    without_tags = _HTML_TAG_RE.sub(" ", html)
    return _WHITESPACE_RE.sub(" ", without_tags).strip()


def chunk_text(text: str, *, chunk_size: int = 600, overlap: int = 100) -> list[str]:
    """Splits text into overlapping passages of up to chunk_size characters on word boundaries."""
    if chunk_size <= 0:
        raise ValueError(f"chunk_size must be > 0, got {chunk_size}")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError(f"overlap must satisfy 0 <= overlap < chunk_size, got {overlap} / {chunk_size}")
    cleaned = _WHITESPACE_RE.sub(" ", text).strip()
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    total = len(cleaned)
    while start < total:
        end = min(total, start + chunk_size)
        if end < total:
            split_at = cleaned.rfind(" ", start + max(1, chunk_size // 2), end)
            if split_at > start:
                end = split_at
        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= total:
            break
        next_start = max(start + 1, end - overlap)
        # Snap overlap start forward to a clean word boundary when feasible.
        if next_start > 0 and cleaned[next_start - 1] != " ":
            next_space = cleaned.find(" ", next_start, end)
            if next_space != -1 and next_space + 1 < total:
                next_start = next_space + 1
        start = next_start
    return chunks


def load_field_notes_documents(
    *,
    owner_id: str = "reader_a",
    allowed_roles: tuple[str, ...] = ("member",),
    epub_path: Path = FIELD_NOTES_EPUB,
) -> list[SourceDocument]:
    """Loads Folio's real fixture EPUB `field-notes.epub` as SourceDocuments."""
    docs: list[SourceDocument] = []
    with zipfile.ZipFile(epub_path, "r") as zf:
        chapter_files = sorted(
            name for name in zf.namelist() if name.endswith(".xhtml") and "chapter-" in name
        )
        for idx, chapter_file in enumerate(chapter_files, start=1):
            root = ET.fromstring(zf.read(chapter_file))
            ch_title = f"Chapter {idx}"
            parts: list[str] = []
            for elem in root.iter():
                tag = elem.tag.split("}")[-1].lower()
                if tag == "script":
                    continue
                if tag == "pre":
                    code_text = "".join(elem.itertext()).strip()
                    if code_text:
                        parts.append(code_text)
                    continue
                text = _WHITESPACE_RE.sub(" ", "".join(elem.itertext())).strip()
                if not text:
                    continue
                if tag in {"h1", "h2"}:
                    ch_title = text
                elif tag in {"h3", "h4", "p"}:
                    parts.append(text)
            ch_slug = _slugify(ch_title) or f"chapter-{idx}"
            body = f"{ch_title}\n" + "\n".join(parts)
            docs.append(
                SourceDocument(
                    doc_id=f"field-notes:{ch_slug}:p1",
                    book_slug="field-notes",
                    chapter_slug=ch_slug,
                    chapter_title=ch_title,
                    page_num=1,
                    text=body,
                    owner_id=owner_id,
                    allowed_roles=allowed_roles,
                )
            )
    return docs


def load_pride_and_prejudice_documents(
    *,
    owner_id: str = "catalogue",
    allowed_roles: tuple[str, ...] = ("member", "reader"),
    max_chapters: int = 8,
    book_path: Path = PRIDE_AND_PREJUDICE_JSON,
) -> list[SourceDocument]:
    """Loads chapters from Folio's real fixture `pride-and-prejudice.json` as SourceDocuments."""
    data: dict[str, Any] = json.loads(book_path.read_text(encoding="utf-8"))
    chapters: list[dict[str, Any]] = data.get("chapters", [])
    selected = chapters[:max_chapters] if max_chapters > 0 else chapters
    docs: list[SourceDocument] = []
    for ch in selected:
        ch_slug = str(ch["slug"])
        ch_title = str(ch["title"])
        pages: list[str] = ch.get("pages", [])
        for page_num, html in enumerate(pages, start=1):
            plain = _strip_html(html)
            if not plain:
                continue
            docs.append(
                SourceDocument(
                    doc_id=f"pride-and-prejudice:{ch_slug}:p{page_num}",
                    book_slug="pride-and-prejudice",
                    chapter_slug=ch_slug,
                    chapter_title=ch_title,
                    page_num=page_num,
                    text=plain,
                    owner_id=owner_id,
                    allowed_roles=allowed_roles,
                )
            )
    return docs


def ensure_sandbox_schema(
    conn: psycopg.Connection[Any],
    schema_name: str = "rag_sandbox",
    *,
    embedding_dim: int = EMBEDDING_DIM,
) -> None:
    """Creates the pgvector extension and isolated sandbox schema without touching Folio's schema."""
    safe_schema = _validate_schema_name(schema_name)
    with conn.cursor() as cur:
        cur.execute("CREATE EXTENSION IF NOT EXISTS vector")
    register_vector(conn)

    schema_ident = sql.Identifier(safe_schema)
    table_ident = sql.Identifier(safe_schema, "chunks")
    with conn.cursor() as cur:
        cur.execute(sql.SQL("CREATE SCHEMA IF NOT EXISTS {}").format(schema_ident))
        cur.execute(
            sql.SQL(
                """
                CREATE TABLE IF NOT EXISTS {table} (
                    id BIGSERIAL PRIMARY KEY,
                    doc_id TEXT NOT NULL,
                    book_slug TEXT NOT NULL,
                    chapter_slug TEXT NOT NULL,
                    chapter_title TEXT NOT NULL,
                    page_num INTEGER NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    owner_id TEXT NOT NULL,
                    allowed_roles TEXT[] NOT NULL DEFAULT '{{}}',
                    content TEXT NOT NULL,
                    fts TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
                    embedding vector({dim}) NOT NULL
                )
                """
            ).format(table=table_ident, dim=sql.Literal(embedding_dim))
        )
        cur.execute(
            sql.SQL("CREATE INDEX IF NOT EXISTS {idx} ON {table} USING GIN (fts)").format(
                idx=sql.Identifier(f"{safe_schema}_chunks_fts_idx"),
                table=table_ident,
            )
        )
        cur.execute(
            sql.SQL("CREATE INDEX IF NOT EXISTS {idx} ON {table} USING GIN (allowed_roles)").format(
                idx=sql.Identifier(f"{safe_schema}_chunks_roles_idx"),
                table=table_ident,
            )
        )
        cur.execute(
            sql.SQL("CREATE INDEX IF NOT EXISTS {idx} ON {table} (owner_id)").format(
                idx=sql.Identifier(f"{safe_schema}_chunks_owner_idx"),
                table=table_ident,
            )
        )


def reset_sandbox_schema(
    conn: psycopg.Connection[Any],
    schema_name: str = "rag_sandbox",
) -> None:
    """Truncates all sandbox chunks while keeping the isolated schema and table intact."""
    safe_schema = _validate_schema_name(schema_name)
    with conn.cursor() as cur:
        cur.execute(
            sql.SQL("TRUNCATE TABLE {} RESTART IDENTITY").format(sql.Identifier(safe_schema, "chunks"))
        )


def drop_sandbox_schema(
    conn: psycopg.Connection[Any],
    schema_name: str = "rag_sandbox",
) -> None:
    """Drops an isolated sandbox schema cleanly."""
    safe_schema = _validate_schema_name(schema_name)
    with conn.cursor() as cur:
        cur.execute(sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE").format(sql.Identifier(safe_schema)))


def ingest_documents(
    conn: psycopg.Connection[Any],
    documents: Sequence[SourceDocument],
    embedder: EmbeddingProvider,
    *,
    schema_name: str = "rag_sandbox",
    chunk_size: int = 600,
    overlap: int = 100,
    reset: bool = True,
) -> list[ChunkRecord]:
    """Chunks documents, computes embeddings, and stores tsvector + vector(768) in the sandbox schema."""
    safe_schema = _validate_schema_name(schema_name)
    ensure_sandbox_schema(conn, safe_schema, embedding_dim=embedder.dim)
    if reset:
        reset_sandbox_schema(conn, safe_schema)

    records: list[ChunkRecord] = []
    for doc in documents:
        passages = chunk_text(doc.text, chunk_size=chunk_size, overlap=overlap)
        for idx, passage in enumerate(passages):
            records.append(
                ChunkRecord(
                    doc_id=doc.doc_id,
                    book_slug=doc.book_slug,
                    chapter_slug=doc.chapter_slug,
                    chapter_title=doc.chapter_title,
                    page_num=doc.page_num,
                    chunk_index=idx,
                    owner_id=doc.owner_id,
                    allowed_roles=doc.allowed_roles,
                    content=passage,
                )
            )

    if not records:
        return []

    vectors = embedder.embed_documents([r.content for r in records])
    insert_stmt = sql.SQL(
        """
        INSERT INTO {table} (
            doc_id, book_slug, chapter_slug, chapter_title, page_num,
            chunk_index, owner_id, allowed_roles, content, embedding
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
    ).format(table=sql.Identifier(safe_schema, "chunks"))

    with conn.cursor() as cur:
        for record, vec in zip(records, vectors, strict=True):
            cur.execute(
                insert_stmt,
                (
                    record.doc_id,
                    record.book_slug,
                    record.chapter_slug,
                    record.chapter_title,
                    record.page_num,
                    record.chunk_index,
                    record.owner_id,
                    list(record.allowed_roles),
                    record.content,
                    vec,
                ),
            )
    return records
