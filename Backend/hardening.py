"""
Security hardening for the CineVerse API.

- Security headers on every response
- Request body size limit (protects against memory-exhaustion uploads)
- Global per-IP rate limit (first line of defence against floods; real
  volumetric DDoS protection has to happen at the edge, e.g. Render/Cloudflare)
- SSRF-safe URL fetching for the agent's web scraper tool
"""
import ipaddress
import os
import socket
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from Backend import security


def client_ip(request: Request) -> str:
    # uvicorn's proxy-headers handling resolves the real client address from
    # X-Forwarded-For set by Render's proxy, ignoring values the client spoofs.
    return request.client.host if request.client else "unknown"


# ---------------------------------------------------------------------------
# Security headers
# ---------------------------------------------------------------------------
SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    # JSON API: nothing should ever be rendered or executed from a response
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; frame-ancestors 'none'",
}


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        path = scope.get("path", "")

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                existing = {k.lower() for k, _ in headers}
                for k, v in SECURITY_HEADERS.items():
                    if k.lower().encode() not in existing:
                        headers.append((k.lower().encode(), v.encode()))
                if not path.startswith("/uploads") and b"cache-control" not in existing:
                    headers.append((b"cache-control", b"no-store"))
                headers = [(k, v) for k, v in headers if k.lower() != b"server"]
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_wrapper)


# ---------------------------------------------------------------------------
# Body size limit
# ---------------------------------------------------------------------------
class BodySizeLimitMiddleware:
    """Rejects bodies over the limit, whether or not Content-Length is sent."""

    def __init__(self, app: ASGIApp, default_max: int, upload_max: int, upload_paths: tuple[str, ...]):
        self.app = app
        self.default_max = default_max
        self.upload_max = upload_max
        self.upload_paths = upload_paths

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        limit = self.upload_max if scope.get("path", "").startswith(self.upload_paths) else self.default_max
        for k, v in scope.get("headers", []):
            if k == b"content-length":
                try:
                    if int(v) > limit:
                        return await _too_large(scope, receive, send)
                except ValueError:
                    return await JSONResponse({"detail": "Bad Content-Length"}, status_code=400)(scope, receive, send)

        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise _BodyTooLarge()
            return message

        try:
            await self.app(scope, limited_receive, send)
        except _BodyTooLarge:
            await _too_large(scope, receive, send)


class _BodyTooLarge(Exception):
    pass


async def _too_large(scope, receive, send):
    await JSONResponse({"detail": "Request body too large"}, status_code=413)(scope, receive, send)


# ---------------------------------------------------------------------------
# Global per-IP rate limit
# ---------------------------------------------------------------------------
class IPRateLimitMiddleware:
    def __init__(self, app: ASGIApp, max_requests: int, window_seconds: int, exempt: tuple[str, ...] = ()):
        self.app = app
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.exempt = exempt

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http" or scope.get("path") in self.exempt or scope.get("method") == "OPTIONS":
            return await self.app(scope, receive, send)
        ip = client_ip(Request(scope))
        if not security.rate_limit_ok(f"ip:{ip}", self.max_requests, self.window_seconds):
            response = JSONResponse(
                {"detail": "Too many requests. Please slow down."},
                status_code=429,
                headers={"Retry-After": str(self.window_seconds)},
            )
            return await response(scope, receive, send)
        await self.app(scope, receive, send)


# ---------------------------------------------------------------------------
# SSRF-safe fetch for the agent's web scraper
# ---------------------------------------------------------------------------
_FETCH_TIMEOUT = 10
_FETCH_MAX_BYTES = 2 * 1024 * 1024
_FETCH_MAX_REDIRECTS = 3
_FETCH_MAX_TEXT = 20_000
_USER_AGENT = os.getenv(
    "USER_AGENT",
    "Mozilla/5.0 (compatible; CineVerseBot/1.0; +https://cineverseai-backend.onrender.com)",
)


class UnsafeURLError(ValueError):
    pass


def _assert_public_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise UnsafeURLError("Only http(s) URLs are allowed")
    if parsed.username or parsed.password:
        raise UnsafeURLError("Credentials in URLs are not allowed")
    host = parsed.hostname
    if not host:
        raise UnsafeURLError("URL has no host")
    if parsed.port not in (None, 80, 443):
        raise UnsafeURLError("Non-standard ports are not allowed")
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror:
        raise UnsafeURLError("Host could not be resolved")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global or ip.is_multicast:
            raise UnsafeURLError("URL points to a private or reserved address")


def safe_fetch_text(url: str) -> str:
    """Fetch a public web page and return its visible text.

    Blocks internal/private addresses (cloud metadata, localhost, the
    private network) on every redirect hop, and caps size and time.
    """
    current = url
    for _ in range(_FETCH_MAX_REDIRECTS + 1):
        _assert_public_url(current)
        with requests.get(
            current,
            headers={"User-Agent": _USER_AGENT},
            timeout=_FETCH_TIMEOUT,
            allow_redirects=False,
            stream=True,
        ) as resp:
            if resp.is_redirect or resp.is_permanent_redirect:
                location = resp.headers.get("Location")
                if not location:
                    raise UnsafeURLError("Redirect without location")
                current = urljoin(current, location)
                continue
            content_type = resp.headers.get("Content-Type", "")
            if "html" not in content_type and "text" not in content_type:
                raise UnsafeURLError("Only text/html pages can be read")
            chunks, total = [], 0
            for chunk in resp.iter_content(64 * 1024):
                total += len(chunk)
                if total > _FETCH_MAX_BYTES:
                    break
                chunks.append(chunk)
            html = b"".join(chunks).decode(resp.encoding or "utf-8", errors="replace")
        soup = BeautifulSoup(html, "html.parser")
        for tag in soup(["script", "style", "noscript"]):
            tag.decompose()
        text = " ".join(soup.get_text(" ").split())
        return text[:_FETCH_MAX_TEXT]
    raise UnsafeURLError("Too many redirects")
