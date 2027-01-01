"""Hermetic Folio environment harness: Postgres 18, migrations, Folio server, and account helpers."""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import httpx
import psycopg

try:
    from testcontainers.community.postgres import PostgresContainer
except ImportError:
    from testcontainers.postgres import PostgresContainer

from harness.folio_ai import FolioAIClient
from harness.metrics import BudgetGuard, parse_prometheus_counter
from harness.stub_server import StubServerHandle, free_loopback_port
from harness.tracing import GenAITracer

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTENT_DIR = REPO_ROOT / "tests" / "fixtures" / "content"
DEFAULT_FIXTURE_EPUB = REPO_ROOT / "tests" / "fixtures" / "imports" / "field-notes.epub"
DIST_SERVER_ENTRY = REPO_ROOT / "dist" / "server" / "server.js"

PGVECTOR_IMAGE = "pgvector/pgvector:pg18"
LIVE_GEMINI_API_BASE = "https://generativelanguage.googleapis.com"

_PASSWORD_RE = re.compile(r"^password:\s*(\S+)\s*$", re.MULTILINE)
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def unique_username(prefix: str) -> str:
    """Generates a collision-free username for isolated per-test accounts."""
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


def load_jsonl(path: Path) -> list[dict[str, Any]]:
    """Loads non-empty JSON object rows from a UTF-8 JSONL dataset file."""
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def _deterministic_test_kek() -> str:
    """Derives a 32-byte base64 KEK at runtime so no secret-looking literal lives in source."""
    return base64.b64encode(bytes([0x42] * 32)).decode("ascii")


def _normalize_postgres_url(url: str) -> str:
    if url.startswith("postgresql+psycopg2://"):
        return "postgres://" + url.removeprefix("postgresql+psycopg2://")
    if url.startswith("postgresql://"):
        return "postgres://" + url.removeprefix("postgresql://")
    return url


def _slugify(text: str) -> str:
    return _SLUG_NON_ALNUM_RE.sub("-", text.lower()).strip("-")


def _resolve_binary(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    mise_shim = Path.home() / ".local" / "share" / "mise" / "shims" / name
    if mise_shim.is_file():
        return str(mise_shim)
    mise_bin = shutil.which("mise") or str(Path.home() / ".local" / "bin" / "mise")
    if Path(mise_bin).is_file():
        try:
            out = subprocess.run(
                [mise_bin, "which", name],
                check=True,
                capture_output=True,
                text=True,
                timeout=5,
            )
            resolved = out.stdout.strip()
            if resolved:
                return resolved
        except (OSError, subprocess.SubprocessError):
            pass
    return name


@dataclass(frozen=True)
class SeededUser:
    user_id: int
    username: str
    password: str
    role: str


@dataclass(frozen=True)
class AuthenticatedSession:
    username: str
    user_id: int
    cookies: dict[str, str]


@dataclass(frozen=True)
class ImportedBook:
    book_id: str
    slug: str
    title: str
    author: str
    chapter_slugs: tuple[str, ...]

    @property
    def first_chapter_slug(self) -> str:
        return self.chapter_slugs[0]


@dataclass(frozen=True)
class AddedRepo:
    repo_id: str
    owner: str
    name: str
    commit_sha: str
    default_branch: str


def _parse_epub_chapters(epub_path: Path) -> tuple[str, str, str, list[tuple[str, list[dict[str, Any]]]]]:
    """Extracts title, author, language, and Folio BookBlock chapters from a fixture EPUB."""
    with zipfile.ZipFile(epub_path, "r") as zf:
        opf_name = next(name for name in zf.namelist() if name.endswith(".opf"))
        opf_root = ET.fromstring(zf.read(opf_name))
        ns_dc = {"dc": "http://purl.org/dc/elements/1.1/"}
        title_el = opf_root.find(".//dc:title", ns_dc)
        author_el = opf_root.find(".//dc:creator", ns_dc)
        lang_el = opf_root.find(".//dc:language", ns_dc)
        title = (title_el.text or "Field Notes").strip() if title_el is not None else "Field Notes"
        author = (author_el.text or "Ada Tester").strip() if author_el is not None else "Ada Tester"
        language = (lang_el.text or "en").strip() if lang_el is not None else "en"

        chapter_files = sorted(
            name for name in zf.namelist() if name.endswith(".xhtml") and "chapter-" in name
        )
        chapters: list[tuple[str, list[dict[str, Any]]]] = []
        for idx, chapter_file in enumerate(chapter_files, start=1):
            root = ET.fromstring(zf.read(chapter_file))
            ch_title = f"Chapter {idx}"
            blocks: list[dict[str, Any]] = []
            for elem in root.iter():
                tag = elem.tag.split("}")[-1].lower()
                text = " ".join("".join(elem.itertext()).split())
                if not text:
                    continue
                if tag in {"h1", "h2"}:
                    ch_title = text
                elif tag in {"h3", "h4"}:
                    blocks.append({"type": "heading", "level": int(tag[1]), "runs": [{"text": text}]})
                elif tag == "p":
                    blocks.append({"type": "paragraph", "runs": [{"text": text}]})
                elif tag == "pre":
                    raw_code = "".join(elem.itertext()).strip()
                    if raw_code:
                        blocks.append({"type": "code", "text": raw_code})
            if not blocks:
                blocks.append({"type": "paragraph", "runs": [{"text": ch_title}]})
            chapters.append((ch_title, blocks))
        return title, author, language, chapters


class FolioEnv:
    """Boots an isolated Folio instance backed by Postgres 18 and the local stub server."""

    def __init__(
        self,
        *,
        stub_server: StubServerHandle,
        live_mode: bool = False,
        allow_private_addresses: bool = True,
        database_url: str | None = None,
    ) -> None:
        self.stub_server = stub_server
        self.live_mode = live_mode
        self.allow_private_addresses = allow_private_addresses
        self._supplied_database_url = database_url
        self._container: PostgresContainer | None = None
        self._server_proc: subprocess.Popen[str] | None = None
        self._temp_dir: Path | None = None
        self.database_url: str = ""
        self.app_port: int = 0
        self.metrics_port: int = 0
        self.app_origin: str = ""
        self.base_url: str = ""
        self.metrics_url: str = ""
        self._kek: str = _deterministic_test_kek()
        self._node_bin: str = _resolve_binary("node")
        self._pnpm_bin: str = _resolve_binary("pnpm")

    def _subprocess_env(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        allowlist = ("PATH", "HOME", "TZ", "LANG", "LC_ALL", "NODE_OPTIONS", "CI")
        env = {k: os.environ[k] for k in allowlist if k in os.environ}
        mise_shims = str(Path.home() / ".local" / "share" / "mise" / "shims")
        node_dir = str(Path(self._node_bin).parent)
        path_parts = [p for p in [node_dir, mise_shims, env.get("PATH", "")] if p]
        env["PATH"] = os.pathsep.join(dict.fromkeys(path_parts))
        env["DATABASE_URL"] = self.database_url
        env["KEK"] = self._kek
        if extra:
            env.update(extra)
        return env

    def _ensure_postgres(self) -> str:
        if self._supplied_database_url:
            return _normalize_postgres_url(self._supplied_database_url)
        supplied = os.environ.get("DATABASE_URL", "").strip()
        if supplied:
            return _normalize_postgres_url(supplied)
        container = PostgresContainer(PGVECTOR_IMAGE)
        container.start()
        self._container = container
        return _normalize_postgres_url(container.get_connection_url())

    def _ensure_build(self) -> None:
        if DIST_SERVER_ENTRY.exists():
            return
        subprocess.run(
            [self._pnpm_bin, "build"],
            cwd=REPO_ROOT,
            env=self._subprocess_env(),
            check=True,
            timeout=300,
        )

    def _run_migrations(self) -> None:
        subprocess.run(
            [self._node_bin, str(REPO_ROOT / "scripts" / "db" / "migrate.ts")],
            cwd=REPO_ROOT,
            env=self._subprocess_env(),
            check=True,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def start(self, health_timeout_s: float = 30.0) -> None:
        self.database_url = self._ensure_postgres()
        self._ensure_build()
        self._run_migrations()

        temp_dir = Path(tempfile.mkdtemp(prefix="folio-ai-quality-"))
        self._temp_dir = temp_dir
        mail_dir = temp_dir / "mail"
        audiobooks_dir = temp_dir / "audiobooks"
        mail_dir.mkdir(parents=True, exist_ok=True)
        audiobooks_dir.mkdir(parents=True, exist_ok=True)

        self.app_port = free_loopback_port()
        self.metrics_port = free_loopback_port()
        while self.metrics_port == self.app_port:
            self.metrics_port = free_loopback_port()

        self.app_origin = f"http://localhost:{self.app_port}"
        self.base_url = f"http://127.0.0.1:{self.app_port}"
        self.metrics_url = f"http://127.0.0.1:{self.metrics_port}/metrics"

        gemini_base = LIVE_GEMINI_API_BASE if self.live_mode else f"{self.stub_server.base_url}/gemini"
        env_overrides: dict[str, str] = {
            "NODE_ENV": "test",
            "HOST": "127.0.0.1",
            "PORT": str(self.app_port),
            "APP_ORIGIN": self.app_origin,
            "COOKIE_SECURE": "false",
            "CONTENT_DIR": str(CONTENT_DIR),
            "GEMINI_API_BASE": gemini_base,
            "ANTHROPIC_API_BASE": f"{self.stub_server.base_url}/anthropic",
            "GITHUB_API_BASE": f"{self.stub_server.base_url}/github",
            "GITHUB_RAW_BASE": f"{self.stub_server.base_url}/github-raw",
            "METRICS_PORT": str(self.metrics_port),
            "METRICS_HOST": "127.0.0.1",
            "MAIL_TRANSPORT": "capture",
            "MAIL_FROM": "folio@folio.localhost",
            "MAIL_CAPTURE_DIR": str(mail_dir),
            "SITE_CONTACT": "ops@folio.example",
            "AUDIOBOOKS_DIR": str(audiobooks_dir),
            "FETCH_VOICES": "false",
        }
        if self.allow_private_addresses:
            env_overrides["WEBHOOK_PRIVATE_ADDRESSES"] = "allow"
            env_overrides["AI_ENDPOINT_PRIVATE_ADDRESSES"] = "allow"
        server_env = self._subprocess_env(env_overrides)

        self._server_proc = subprocess.Popen(
            [self._node_bin, str(REPO_ROOT / "scripts" / "serve.ts")],
            cwd=REPO_ROOT,
            env=server_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )

        deadline = time.monotonic() + health_timeout_s
        while time.monotonic() < deadline:
            if self._server_proc.poll() is not None:
                _, stderr_text = self._server_proc.communicate(timeout=5)
                raise RuntimeError(
                    f"Folio server exited early with code {self._server_proc.returncode}:\n{stderr_text}"
                )
            try:
                resp = httpx.get(f"{self.base_url}/healthz", timeout=1.0)
                if resp.status_code == 200:
                    return
            except httpx.HTTPError:
                time.sleep(0.1)

        self.stop()
        raise RuntimeError(f"Folio server did not become healthy at {self.base_url}/healthz")

    def stop(self) -> None:
        if self._server_proc is not None and self._server_proc.poll() is None:
            self._server_proc.terminate()
            try:
                self._server_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._server_proc.kill()
                self._server_proc.wait(timeout=5)
        self._server_proc = None

        if self._temp_dir is not None:
            shutil.rmtree(self._temp_dir, ignore_errors=True)
            self._temp_dir = None

        if self._container is not None:
            self._container.stop()
            self._container = None

    def db_connect(self) -> psycopg.Connection[Any]:
        dsn = self.database_url
        if dsn.startswith("postgres://"):
            dsn = "postgresql://" + dsn.removeprefix("postgres://")
        return psycopg.connect(dsn, autocommit=True)

    def _lookup_user_id(self, username: str) -> int:
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute("select id from users where username = %s", (username.lower(),))
            row = cur.fetchone()
            if row is None:
                raise RuntimeError(f"User {username!r} not found in users table")
            return int(row[0])

    def seed_user(
        self,
        username: str,
        role: Literal["admin", "auditor", "member"] = "member",
    ) -> SeededUser:
        cmd = [
            self._node_bin,
            str(REPO_ROOT / "scripts" / "db" / "users.ts"),
            "create",
            username,
            "--role",
            role,
        ]
        proc = subprocess.run(
            cmd,
            cwd=REPO_ROOT,
            env=self._subprocess_env(),
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        match = _PASSWORD_RE.search(proc.stdout)
        if not match:
            raise RuntimeError(f"Could not parse generated password from users.ts output:\n{proc.stdout}")
        password = match.group(1)
        user_id = self._lookup_user_id(username)
        return SeededUser(user_id=user_id, username=username.lower(), password=password, role=role)

    def _origin_headers(self) -> dict[str, str]:
        return {"Origin": self.app_origin, "Sec-Fetch-Site": "same-origin"}

    def sign_in_session(self, username: str, password: str) -> AuthenticatedSession:
        with httpx.Client(base_url=self.base_url, follow_redirects=False, timeout=15.0) as client:
            resp = client.post(
                "/login",
                data={"username": username, "password": password, "next": "/"},
                headers=self._origin_headers(),
            )
            if resp.status_code not in (302, 303) or not client.cookies:
                raise RuntimeError(
                    f"Sign-in failed for {username!r}: status={resp.status_code}, "
                    f"location={resp.headers.get('location')}"
                )
            cookies = dict(client.cookies)

        user_id = self._lookup_user_id(username)
        return AuthenticatedSession(username=username.lower(), user_id=user_id, cookies=cookies)

    def create_authenticated_user(
        self,
        prefix: str,
        *,
        role: Literal["admin", "auditor", "member"] = "member",
    ) -> tuple[SeededUser, AuthenticatedSession]:
        """Seeds a fresh uniquely named account and returns (user, authenticated_session)."""
        user = self.seed_user(unique_username(prefix), role=role)
        session = self.sign_in_session(user.username, user.password)
        return user, session

    def client_for(
        self,
        session: AuthenticatedSession,
        *,
        bearer_token: str | None = None,
        budget_guard: BudgetGuard | None = None,
        tracer: GenAITracer | None = None,
        ai_system: str = "gemini",
        ai_model: str = "gemini-helium",
        timeout_s: float = 30.0,
    ) -> FolioAIClient:
        """Builds a FolioAIClient authenticated with the given session and optional PAT/tracer."""
        return FolioAIClient(
            base_url=self.base_url,
            app_origin=self.app_origin,
            cookies=session.cookies,
            bearer_token=bearer_token,
            budget_guard=budget_guard,
            tracer=tracer,
            ai_system=ai_system,
            ai_model=ai_model,
            timeout_s=timeout_s,
        )

    def wait_for_audit_event(
        self,
        *,
        user_id: int,
        event: str,
        require_key: str | None = None,
        timeout_s: float = 4.0,
    ) -> tuple[int, dict[str, Any]]:
        """Polls audit_events until the latest matching row arrives (optionally requiring a detail key)."""
        deadline = time.monotonic() + timeout_s
        while time.monotonic() < deadline:
            with self.db_connect() as conn, conn.cursor() as cur:
                cur.execute(
                    """
                    select id, detail
                    from audit_events
                    where user_id = %s and event = %s
                    order by id desc
                    limit 1
                    """,
                    (user_id, event),
                )
                row = cur.fetchone()
            if row is not None:
                event_id = int(row[0])
                detail = dict(row[1]) if isinstance(row[1], dict) else {}
                if require_key is None or require_key in detail:
                    return event_id, detail
            time.sleep(0.05)
        raise AssertionError(
            f"Timed out waiting for audit_events row event={event!r} user_id={user_id} "
            f"(require_key={require_key!r})"
        )

    def mint_pat_with_id(
        self,
        session: AuthenticatedSession,
        password: str,
        *,
        scope: Literal["read", "write"] = "read",
        name: str = "ai-quality-pat",
    ) -> tuple[str, str]:
        with httpx.Client(base_url=self.base_url, cookies=session.cookies, timeout=15.0) as client:
            resp = client.post(
                "/account/tokens/new",
                json={"password": password, "name": name, "scope": scope},
                headers=self._origin_headers(),
            )
            if resp.status_code != 201:
                raise RuntimeError(f"mint_pat failed: status={resp.status_code}, body={resp.text}")
            body: dict[str, Any] = resp.json()
            return str(body["id"]), str(body["token"])

    def mint_pat(
        self,
        session: AuthenticatedSession,
        password: str,
        *,
        scope: Literal["read", "write"] = "read",
        name: str = "ai-quality-pat",
    ) -> str:
        _, token = self.mint_pat_with_id(session, password, scope=scope, name=name)
        return token

    def save_gemini_key(
        self,
        session: AuthenticatedSession,
        api_key: str,
        *,
        model: str = "gemini-helium",
    ) -> None:
        self._save_provider_key(session, provider="gemini", api_key=api_key, model=model)

    def save_anthropic_key(
        self,
        session: AuthenticatedSession,
        api_key: str,
        *,
        model: str = "claude-haiku-5-5",
    ) -> None:
        self._save_provider_key(session, provider="anthropic", api_key=api_key, model=model)

    def _save_provider_key(
        self,
        session: AuthenticatedSession,
        *,
        provider: Literal["gemini", "anthropic"],
        api_key: str,
        model: str,
    ) -> None:
        with httpx.Client(
            base_url=self.base_url,
            cookies=session.cookies,
            follow_redirects=False,
            timeout=15.0,
        ) as client:
            save_resp = client.post(
                "/account/api-keys",
                data={"intent": "save", "provider": provider, "key": api_key},
                headers=self._origin_headers(),
            )
            save_loc = save_resp.headers.get("location", "")
            if save_resp.status_code != 303 or "status=saved" not in save_loc:
                raise RuntimeError(
                    f"Saving {provider} API key failed: status={save_resp.status_code}, location={save_loc}"
                )

            model_resp = client.post(
                "/account/api-keys",
                data={"intent": "model", "model": model},
                headers=self._origin_headers(),
            )
            model_loc = model_resp.headers.get("location", "")
            if model_resp.status_code != 303 or "status=model-saved" not in model_loc:
                raise RuntimeError(
                    f"Setting AI model {model!r} failed: "
                    f"status={model_resp.status_code}, location={model_loc}"
                )

    def import_fixture_book(
        self,
        session: AuthenticatedSession,
        epub_path: Path = DEFAULT_FIXTURE_EPUB,
    ) -> ImportedBook:
        title, author, language, chapters = _parse_epub_chapters(epub_path)
        return self.import_custom_book(
            session,
            title=title,
            author=author,
            language=language,
            chapters=chapters,
        )

    def import_custom_book(
        self,
        session: AuthenticatedSession,
        *,
        title: str,
        author: str,
        chapters: list[tuple[str, list[dict[str, Any]]]],
        language: str = "en",
    ) -> ImportedBook:
        with httpx.Client(base_url=self.base_url, cookies=session.cookies, timeout=20.0) as client:
            start_resp = client.post(
                "/account/books/new",
                json={
                    "title": title,
                    "author": author,
                    "language": language,
                    "chapterCount": len(chapters),
                },
                headers=self._origin_headers(),
            )
            if start_resp.status_code != 201:
                raise RuntimeError(
                    f"Book import start failed: status={start_resp.status_code}, body={start_resp.text}"
                )
            book_id = str(start_resp.json()["id"])

            chapter_slugs: list[str] = []
            for pos, (ch_title, blocks) in enumerate(chapters):
                ch_resp = client.post(
                    f"/account/books/{book_id}/chapters/{pos}",
                    json={"title": ch_title, "blocks": blocks},
                    headers=self._origin_headers(),
                )
                if ch_resp.status_code != 200:
                    raise RuntimeError(
                        f"Book chapter {pos} upload failed: status={ch_resp.status_code}, body={ch_resp.text}"
                    )
                chapter_slugs.append(_slugify(ch_title) or f"chapter-{pos + 1}")

            finish_resp = client.post(
                f"/account/books/{book_id}/finish",
                headers=self._origin_headers(),
            )
            if finish_resp.status_code != 200:
                raise RuntimeError(
                    f"Book import finish failed: status={finish_resp.status_code}, body={finish_resp.text}"
                )

        return ImportedBook(
            book_id=book_id,
            slug=f"u-{book_id}",
            title=title,
            author=author,
            chapter_slugs=tuple(chapter_slugs),
        )

    def add_repo(self, session: AuthenticatedSession, url: str) -> AddedRepo:
        """Adds a GitHub repository through POST /account/repos/new."""
        with httpx.Client(base_url=self.base_url, cookies=session.cookies, timeout=20.0) as client:
            resp = client.post(
                "/account/repos/new",
                json={"url": url},
                headers=self._origin_headers(),
            )
            if resp.status_code != 201:
                raise RuntimeError(
                    f"add_repo failed for {url!r}: status={resp.status_code}, body={resp.text}"
                )
            body: dict[str, Any] = resp.json()
            repo = body["repo"]
            return AddedRepo(
                repo_id=str(repo["id"]),
                owner=str(repo["owner"]),
                name=str(repo["name"]),
                commit_sha=str(repo["commit"]),
                default_branch=str(repo.get("defaultBranch", "main")),
            )

    def seed_reading_place(
        self,
        user_id: int,
        book_slug: str,
        *,
        chapter: str,
        page: int = 1,
        device: str = "ai-quality-harness",
    ) -> None:
        """Records a reader's saved reading place so MCP ask_book can read up to that page."""
        with self.db_connect() as conn, conn.cursor() as cur:
            if book_slug.startswith("u-"):
                user_book_id = book_slug.removeprefix("u-")
                cur.execute(
                    """
                    insert into reading_places (user_id, user_book_id, chapter, page, at, device)
                    values (%s, %s::uuid, %s, %s, now(), %s)
                    on conflict (user_id, user_book_id) where user_book_id is not null
                    do update set chapter = excluded.chapter, page = excluded.page, at = excluded.at
                    """,
                    (user_id, user_book_id, chapter, page, device),
                )
            else:
                cur.execute(
                    """
                    insert into reading_places (user_id, book_slug, chapter, page, at, device)
                    values (%s, %s, %s, %s, now(), %s)
                    on conflict (user_id, book_slug) where book_slug is not null
                    do update set chapter = excluded.chapter, page = excluded.page, at = excluded.at
                    """,
                    (user_id, book_slug, chapter, page, device),
                )

    def seed_note(
        self,
        user_id: int,
        *,
        title: str,
        text: str,
        model: str = "gemini-helium",
    ) -> str:
        """Seeds a handwritten note with read handwriting text for MCP search_library tests."""
        note_id, _ = self.seed_inked_note(user_id, title=title, text=text, model=model, inked=False)
        return note_id

    def seed_inked_note(
        self,
        user_id: int,
        *,
        title: str,
        text: str | None = None,
        model: str = "gemini-helium",
        inked: bool = True,
    ) -> tuple[str, str]:
        """Seeds a note page (optionally inked and with read text), returning (note_id, page_id)."""
        if inked:
            page_json = (
                '{"version": 1, "strokes": ['
                '{"tool": "pen", "color": "ink", "width": "medium", "points": [120, 140, 50, 240, 140, 50]}'
                "]}"
            )
        else:
            page_json = '{"version": 1, "strokes": []}'
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                "insert into notes (user_id, title) values (%s, %s) returning id::text",
                (user_id, title),
            )
            note_row = cur.fetchone()
            if note_row is None:
                raise RuntimeError("Failed to insert note")
            note_id = str(note_row[0])

            cur.execute(
                """
                insert into note_pages (note_id, position, page)
                values (%s::uuid, 0, %s::jsonb)
                returning id::text, md5(page::text)
                """,
                (note_id, page_json),
            )
            page_row = cur.fetchone()
            if page_row is None:
                raise RuntimeError("Failed to insert note_page")
            page_id, page_md5 = str(page_row[0]), str(page_row[1])

            if text is not None:
                cur.execute(
                    """
                    insert into note_page_texts (page_id, text, page_md5, model)
                    values (%s::uuid, %s, %s, %s)
                    """,
                    (page_id, text, page_md5, model),
                )
        return note_id, page_id

    def seed_audiobook(
        self,
        user_id: int,
        *,
        title: str,
        chapter_titles: list[str],
        chapter_durations_ms: list[int],
        author: str = "Ada Tester",
        language: str = "en",
    ) -> str:
        """Seeds a ready audiobook with audio file and chapters matching Folio's audio schema."""
        if len(chapter_titles) != len(chapter_durations_ms) or not chapter_titles:
            raise ValueError("chapter_titles and chapter_durations_ms must be non-empty and equal length")
        total_ms = sum(chapter_durations_ms)
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                """
                insert into user_books (
                    user_id, title, author, language, status, chapter_count, ready_at,
                    format, audio_ms, audio_bytes
                )
                values (%s, %s, %s, %s, 'ready', %s, now(), 'audio', %s, 1000)
                returning id::text
                """,
                (user_id, title, author, language, len(chapter_titles), total_ms),
            )
            row = cur.fetchone()
            if row is None:
                raise RuntimeError("Failed to seed audiobook")
            audiobook_id = str(row[0])

            cur.execute(
                """
                insert into user_book_audio_files (book_id, n, media_type, bytes, received, duration_ms)
                values (%s::uuid, 1, 'audio/mp4', 1000, 1000, %s)
                """,
                (audiobook_id, max(1000, total_ms)),
            )
            start_ms = 0
            for pos, (ch_title, dur_ms) in enumerate(
                zip(chapter_titles, chapter_durations_ms, strict=True), start=1
            ):
                cur.execute(
                    """
                    insert into user_book_audio_chapters (
                        book_id, position, title, file_n, start_ms, duration_ms
                    )
                    values (%s::uuid, %s, %s, 1, %s, %s)
                    """,
                    (audiobook_id, pos, ch_title, start_ms, dur_ms),
                )
                start_ms += dur_ms
        return audiobook_id

    def pair_audiobook_with_ebook(
        self,
        audiobook_id: str,
        ebook_id: str,
        *,
        chapter_map: list[int | None],
    ) -> None:
        """Pairs a ready audiobook with a ready ebook and writes its chapter map."""
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                "update user_books set ebook_id = %s::uuid where id = %s::uuid",
                (ebook_id, audiobook_id),
            )
            for pos, ebook_chapter in enumerate(chapter_map, start=1):
                cur.execute(
                    """
                    update user_book_audio_chapters
                    set ebook_chapter = %s
                    where book_id = %s::uuid and position = %s
                    """,
                    (ebook_chapter, audiobook_id, pos),
                )

    def seed_overlay_clips(
        self,
        audiobook_id: str,
        clips: list[dict[str, Any]],
    ) -> None:
        """Seeds sentence-aligned overlay clips on a paired audiobook for sentence-basis listening Ask."""
        with self.db_connect() as conn, conn.cursor() as cur:
            for seq, clip in enumerate(clips):
                cur.execute(
                    """
                    insert into user_book_overlay_clips (
                        book_id, seq, file_n, start_ms, end_ms, text,
                        ebook_chapter, page, start_offset, end_offset, aligned
                    )
                    values (%s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        audiobook_id,
                        seq,
                        int(clip.get("file_n", 1)),
                        int(clip["start_ms"]),
                        int(clip["end_ms"]),
                        str(clip["text"]),
                        int(clip["ebook_chapter"]),
                        int(clip["page"]),
                        int(clip["start_offset"]),
                        int(clip["end_offset"]),
                        bool(clip.get("aligned", True)),
                    ),
                )

    def seed_transcript_pieces(
        self,
        audiobook_id: str,
        pieces: list[str | None],
        *,
        state: Literal["done", "waiting", "stopped"] = "done",
        piece_ms: int = 300_000,
    ) -> None:
        """Seeds 5-minute transcript pieces (500ms per word) matching Folio's audio_transcripts schema."""
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                """
                insert into audio_transcripts (book_id, source, model, state)
                values (%s::uuid, 'server', 'base', %s)
                """,
                (audiobook_id, state),
            )
            for seq, text in enumerate(pieces):
                words = [w for w in (text or "").split(" ") if w]
                starts = [seq * piece_ms + idx * 500 for idx in range(len(words))]
                ends = [ms + 400 for ms in starts]
                cur.execute(
                    """
                    insert into audio_transcript_pieces (
                        book_id, seq, file_n, start_ms, end_ms, done_at,
                        words, starts_ms, ends_ms
                    )
                    values (
                        %s::uuid, %s, 1, %s, %s,
                        case when %s then now() else null end,
                        %s::text[], %s::int[], %s::int[]
                    )
                    """,
                    (
                        audiobook_id,
                        seq,
                        seq * piece_ms,
                        (seq + 1) * piece_ms,
                        text is not None,
                        words,
                        starts,
                        ends,
                    ),
                )

    def get_indexed_page_body(self, book_id: str, chapter_slug: str, page: int) -> str | None:
        """Returns the indexed plain-text body of a private book's page from Postgres."""
        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute(
                """
                select p.body
                from user_book_pages p
                join user_book_chapters c
                  on c.book_id = p.book_id and c.position = p.position
                where p.book_id = %s::uuid and c.slug = %s and p.page = %s
                """,
                (book_id, chapter_slug, page),
            )
            row = cur.fetchone()
            return str(row[0]) if row is not None else None

    def scrape_metrics(self) -> str:
        resp = httpx.get(self.metrics_url, timeout=5.0)
        resp.raise_for_status()
        return resp.text

    def metric_counter(self, metric_name: str, labels: dict[str, str]) -> float:
        return parse_prometheus_counter(self.scrape_metrics(), metric_name, labels)
