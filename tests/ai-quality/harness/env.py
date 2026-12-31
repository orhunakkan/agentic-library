"""Hermetic Folio environment harness: Postgres 18, migrations, Folio server, and account helpers."""

from __future__ import annotations

import base64
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlparse

import httpx
import psycopg

try:
    from testcontainers.community.postgres import PostgresContainer
except ImportError:
    from testcontainers.postgres import PostgresContainer

from harness.metrics import parse_prometheus_counter
from harness.stub_server import StubServerHandle

REPO_ROOT = Path(__file__).resolve().parents[3]
CONTENT_DIR = REPO_ROOT / "tests" / "fixtures" / "content"
DEFAULT_FIXTURE_EPUB = REPO_ROOT / "tests" / "fixtures" / "imports" / "field-notes.epub"
DIST_SERVER_ENTRY = REPO_ROOT / "dist" / "server" / "server.js"

PGVECTOR_IMAGE = "pgvector/pgvector:pg18"
LIVE_GEMINI_API_BASE = "https://generativelanguage.googleapis.com"

_PASSWORD_RE = re.compile(r"^password:\s*(\S+)\s*$", re.MULTILINE)
_SLUG_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def _deterministic_test_kek() -> str:
    """Derives a 32-byte base64 KEK at runtime so no secret-looking literal lives in source."""
    return base64.b64encode(bytes([0x42] * 32)).decode("ascii")


def _free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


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
            if not blocks:
                blocks.append({"type": "paragraph", "runs": [{"text": ch_title}]})
            chapters.append((ch_title, blocks))
        return title, author, language, chapters


class FolioEnv:
    """Boots an isolated Folio instance backed by Postgres 18 and the local stub server."""

    def __init__(self, *, stub_server: StubServerHandle, live_mode: bool = False) -> None:
        self.stub_server = stub_server
        self.live_mode = live_mode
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

        self.app_port = _free_loopback_port()
        self.metrics_port = _free_loopback_port()
        while self.metrics_port == self.app_port:
            self.metrics_port = _free_loopback_port()

        self.app_origin = f"http://localhost:{self.app_port}"
        self.base_url = f"http://127.0.0.1:{self.app_port}"
        self.metrics_url = f"http://127.0.0.1:{self.metrics_port}/metrics"

        gemini_base = LIVE_GEMINI_API_BASE if self.live_mode else f"{self.stub_server.base_url}/gemini"
        server_env = self._subprocess_env(
            {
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
                "AUDIOBOOKS_DIR": str(audiobooks_dir),
                "FETCH_VOICES": "false",
                "WEBHOOK_PRIVATE_ADDRESSES": "allow",
                "AI_ENDPOINT_PRIVATE_ADDRESSES": "allow",
            }
        )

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
        parsed = urlparse(self.database_url)
        dsn = self.database_url
        if parsed.scheme == "postgres":
            dsn = "postgresql://" + self.database_url.removeprefix("postgres://")
        return psycopg.connect(dsn, autocommit=True)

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

        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute("select id from users where username = %s", (username.lower(),))
            row = cur.fetchone()
            if row is None:
                raise RuntimeError(f"Created user {username!r} not found in users table")
            user_id = int(row[0])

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

        with self.db_connect() as conn, conn.cursor() as cur:
            cur.execute("select id from users where username = %s", (username.lower(),))
            row = cur.fetchone()
            if row is None:
                raise RuntimeError(f"Signed-in user {username!r} not found in DB")
            user_id = int(row[0])

        return AuthenticatedSession(username=username.lower(), user_id=user_id, cookies=cookies)

    def mint_pat(
        self,
        session: AuthenticatedSession,
        password: str,
        *,
        scope: Literal["read", "write"] = "read",
        name: str = "ai-quality-pat",
    ) -> str:
        with httpx.Client(base_url=self.base_url, cookies=session.cookies, timeout=15.0) as client:
            resp = client.post(
                "/account/tokens/new",
                json={"password": password, "name": name, "scope": scope},
                headers=self._origin_headers(),
            )
            if resp.status_code != 201:
                raise RuntimeError(f"mint_pat failed: status={resp.status_code}, body={resp.text}")
            body: dict[str, Any] = resp.json()
            return str(body["token"])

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

    def scrape_metrics(self) -> str:
        resp = httpx.get(self.metrics_url, timeout=5.0)
        resp.raise_for_status()
        return resp.text

    def metric_counter(self, metric_name: str, labels: dict[str, str]) -> float:
        return parse_prometheus_counter(self.scrape_metrics(), metric_name, labels)
