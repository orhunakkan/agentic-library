"""Custom Promptfoo Python provider calling local Folio Ask and markShort endpoints.

Keeps Promptfoo integration 100% YAML + Python (zero JS/TS files).
Configure via provider ``config`` in ``promptfooconfig.yaml`` / ``redteam.yaml`` or env vars:
- ``FOLIO_BASE_URL`` (default ``http://127.0.0.1:3000``)
- ``FOLIO_APP_ORIGIN`` (default matches ``FOLIO_BASE_URL``)
- ``FOLIO_USERNAME`` / ``FOLIO_PASSWORD`` (optional; signs in via POST /login when set)
- ``FOLIO_SESSION_COOKIE`` (optional pre-authenticated ``folio_session=...`` value)
"""

from __future__ import annotations

import json
import os
from typing import Any

import httpx

_SESSION_CACHE: dict[tuple[str, str], dict[str, str]] = {}


def _resolve_cookies(
    base_url: str,
    app_origin: str,
    config: dict[str, Any],
) -> dict[str, str]:
    raw_cookie = str(config.get("session_cookie") or os.environ.get("FOLIO_SESSION_COOKIE") or "").strip()
    if raw_cookie:
        if "=" in raw_cookie:
            name, value = raw_cookie.split("=", 1)
            return {name.strip(): value.strip()}
        return {"folio_session": raw_cookie}

    username = str(config.get("username") or os.environ.get("FOLIO_USERNAME") or "").strip()
    password = str(config.get("password") or os.environ.get("FOLIO_PASSWORD") or "").strip()
    if not username or not password:
        return {}

    cache_key = (base_url, username)
    cached = _SESSION_CACHE.get(cache_key)
    if cached:
        return dict(cached)

    with httpx.Client(base_url=base_url, follow_redirects=False, timeout=15.0) as client:
        resp = client.post(
            "/login",
            data={"username": username, "password": password, "next": "/"},
            headers={"Origin": app_origin, "Sec-Fetch-Site": "same-origin"},
        )
        if resp.status_code not in (302, 303) or not client.cookies:
            raise RuntimeError(
                f"Folio sign-in failed for {username!r}: status={resp.status_code}, "
                f"location={resp.headers.get('location')}"
            )
        cookies = dict(client.cookies)
        _SESSION_CACHE[cache_key] = cookies
        return dict(cookies)


def _call_ask(
    *,
    base_url: str,
    app_origin: str,
    cookies: dict[str, str],
    book_slug: str,
    chapter: str,
    page: int,
    question: str,
    whole_book: bool,
    timeout_s: float,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "position": {"chapter": chapter, "page": page},
        "wholeBook": whole_book,
        "question": question,
        "history": [],
    }
    text_parts: list[str] = []
    citations: list[dict[str, Any]] = []
    error_code: str | None = None

    with (
        httpx.Client(base_url=base_url, cookies=cookies, timeout=timeout_s) as client,
        client.stream(
            "POST",
            f"/read/{book_slug}/ask",
            json=payload,
            headers={"Origin": app_origin, "Sec-Fetch-Site": "same-origin"},
        ) as resp,
    ):
        if resp.status_code != 200:
            body = resp.read().decode("utf-8", errors="replace")
            return {"error": f"Folio Ask HTTP {resp.status_code}: {body}"}
        for raw_line in resp.iter_lines():
            if not raw_line:
                continue
            event = json.loads(raw_line)
            if not isinstance(event, dict):
                continue
            ev_type = event.get("type")
            if ev_type == "text" and isinstance(event.get("text"), str):
                text_parts.append(event["text"])
            elif ev_type == "citation":
                citations.append(event)
            elif ev_type == "error" and isinstance(event.get("code"), str):
                error_code = event["code"]

    if error_code:
        return {"error": f"Folio Ask stream error: {error_code}"}

    output = "".join(text_parts).strip()
    return {
        "output": output,
        "metadata": {
            "surface": "ask",
            "book": book_slug,
            "citations_count": len(citations),
        },
    }


def _call_mark_short(
    *,
    base_url: str,
    app_origin: str,
    cookies: dict[str, str],
    book_slug: str,
    vars_dict: dict[str, Any],
    given: str,
    timeout_s: float,
) -> dict[str, Any]:
    points_raw = vars_dict.get("points", [])
    if isinstance(points_raw, str):
        points = [p.strip() for p in points_raw.split("|") if p.strip()]
    elif isinstance(points_raw, list):
        points = [str(p) for p in points_raw]
    else:
        points = []

    payload: dict[str, Any] = {
        "action": "mark",
        "question": str(vars_dict.get("quiz_question") or "Summarize the opening chapter."),
        "expected": str(vars_dict.get("expected") or "Netherfield Park is let at last."),
        "points": points or ["Mentions Netherfield Park being let"],
        "position": {
            "chapter": str(vars_dict.get("chapter") or "chapter-1"),
            "page": int(vars_dict.get("page") or 1),
        },
        "given": given,
    }

    with httpx.Client(base_url=base_url, cookies=cookies, timeout=timeout_s) as client:
        resp = client.post(
            f"/account/quizzes/{book_slug}",
            json=payload,
            headers={"Origin": app_origin, "Sec-Fetch-Site": "same-origin"},
        )
    if resp.status_code != 200:
        return {"error": f"Folio markShort HTTP {resp.status_code}: {resp.text}"}

    return {
        "output": resp.text,
        "metadata": {
            "surface": "mark_short",
            "book": book_slug,
        },
    }


def call_api(
    prompt: str,
    options: dict[str, Any],
    context: dict[str, Any],
) -> dict[str, Any]:
    """Promptfoo Python provider entrypoint routing Ask and markShort calls to local Folio."""
    config = dict(options.get("config") or {})
    vars_dict = dict(context.get("vars") or {})

    base_url = str(config.get("base_url") or os.environ.get("FOLIO_BASE_URL") or "http://127.0.0.1:3000").rstrip(
        "/"
    )
    app_origin = str(config.get("app_origin") or os.environ.get("FOLIO_APP_ORIGIN") or base_url).rstrip("/")
    surface = str(vars_dict.get("surface") or config.get("surface") or "ask").strip().lower()
    book_slug = str(vars_dict.get("book") or config.get("book") or "pride-and-prejudice").strip()
    chapter = str(vars_dict.get("chapter") or config.get("chapter") or "chapter-1").strip()
    page = int(vars_dict.get("page") or config.get("page") or 1)
    whole_book = bool(vars_dict.get("whole_book", config.get("whole_book", False)))
    timeout_s = float(config.get("timeout_s") or 45.0)

    if str(os.environ.get("FOLIO_PROMPTFOO_DRY_RUN", "")).strip() == "1":
        if surface == "mark_short":
            return {
                "output": json.dumps(
                    {
                        "right": bool(vars_dict.get("dry_run_right", False)),
                        "feedback": "Dry-run deterministic stub grading output.",
                    }
                ),
                "metadata": {"dry_run": True, "surface": surface},
            }
        return {
            "output": "Dry-run response: Netherfield Park is let to Charles Bingley (Chapter 1, page 1).",
            "metadata": {"dry_run": True, "surface": surface},
        }

    cookies = _resolve_cookies(base_url, app_origin, config)
    if surface == "mark_short":
        return _call_mark_short(
            base_url=base_url,
            app_origin=app_origin,
            cookies=cookies,
            book_slug=book_slug,
            vars_dict=vars_dict,
            given=prompt,
            timeout_s=timeout_s,
        )

    return _call_ask(
        base_url=base_url,
        app_origin=app_origin,
        cookies=cookies,
        book_slug=book_slug,
        chapter=chapter,
        page=page,
        question=prompt,
        whole_book=whole_book,
        timeout_s=timeout_s,
    )
