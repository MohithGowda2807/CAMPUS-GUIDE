from __future__ import annotations

"""
RVCE Campus Navigator — Anti-DDoS, Automated Script Flood Shield & Hot-Read Cache Middleware.

Protects the FastAPI backend and MySQL database against:
1. Automated Python / curl / k6 / locust / aiohttp flood scripts (strict bot bucket + 10-min auto-jail).
2. Per-IP burst & sliding-window request flooding across public, routing, AI RAG, and auth endpoints.
3. Oversized payload bombs (> 64 KB) and abusive query strings.
4. High concurrent student traffic spikes (caches hot read-only GeoJSON & building directory responses
   in RAM for 120 seconds so 1,000 simultaneous students hit MySQL only ONCE).
"""

from collections import defaultdict, deque
import time
from typing import Any

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from starlette.middleware.base import BaseHTTPMiddleware

# Automated script / load-testing tool User-Agent signatures
_SCRIPT_BOT_SIGNATURES = (
    "python-requests",
    "python-urllib",
    "aiohttp",
    "httpx",
    "scrapy",
    "locust",
    "k6/",
    "wrk",
    "apachebench",
    "siege",
    "hey/",
    "go-http-client",
    "postmanruntime",
    "curl/",
    "wget/",
    "sqlmap",
    "nikto",
    "gobuster",
    "ffuf",
    "dirbuster",
)

# Public read-only endpoints safe to serve from in-memory TTL cache under heavy load
_CACHEABLE_READ_PATHS = {
    "/api/v1/map/config": 180,
    "/api/v1/buildings": 120,
    "/api/v1/facilities": 120,
    "/api/v1/departments": 180,
}

MAX_BODY_BYTES = 64 * 1024  # 64 KB max JSON payload
JAIL_DURATION_SECONDS = 600  # 10-minute auto-ban after 3 rate-limit strikes
STRIKE_WINDOW_SECONDS = 300


def _extract_client_ip(request: Request) -> str:
    # Prefer Cloudflare real client IP, then reverse-proxy X-Forwarded-For, then direct socket IP
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip:
        return cf_ip.strip()
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class AntiDDoSAndCacheMiddleware(BaseHTTPMiddleware):
    def __init__(self, app: Any) -> None:
        super().__init__(app)
        self._ip_windows: dict[str, deque[float]] = defaultdict(deque)
        self._ip_burst: dict[str, deque[float]] = defaultdict(deque)
        self._ip_strikes: dict[str, deque[float]] = defaultdict(deque)
        self._jailed_until: dict[str, float] = {}
        self._read_cache: dict[str, tuple[float, bytes, int, str]] = {}

    def _record_strike_and_check_jail(self, ip: str, now: float) -> bool:
        strikes = self._ip_strikes[ip]
        while strikes and now - strikes[0] > STRIKE_WINDOW_SECONDS:
            strikes.popleft()
        strikes.append(now)
        if len(strikes) >= 3:
            self._jailed_until[ip] = now + JAIL_DURATION_SECONDS
            strikes.clear()
            return True
        return False

    async def dispatch(self, request: Request, call_next: Any) -> Response:
        path = request.url.path
        method = request.method.upper()

        # Only enforce strict API rate-limiting on /api/v1/* (static JS/CSS/images stay instant)
        if not path.startswith("/api/v1/") or path == "/api/v1/health":
            return await call_next(request)

        now = time.monotonic()
        ip = _extract_client_ip(request)

        # 1. Check active auto-jail ban (instant O(1) rejection before touching FastAPI or MySQL)
        jail_exp = self._jailed_until.get(ip)
        if jail_exp:
            if now < jail_exp:
                retry_after = max(1, int(jail_exp - now))
                return JSONResponse(
                    status_code=429,
                    headers={"Retry-After": str(retry_after)},
                    content={
                        "detail": "Automated flooding detected. This IP is temporarily blocked.",
                        "retry_after_seconds": retry_after,
                    },
                )
            else:
                self._jailed_until.pop(ip, None)

        # 2. Reject oversized request body bombs
        content_len = request.headers.get("content-length")
        if content_len and content_len.isdigit() and int(content_len) > MAX_BODY_BYTES:
            return JSONResponse(
                status_code=413,
                content={"detail": "Request payload too large."},
            )

        # 3. Classify client (real browser vs automated Python/curl script) & endpoint weight
        ua = (request.headers.get("user-agent") or "").lower()
        is_script_agent = (not ua) or any(sig in ua for sig in _SCRIPT_BOT_SIGNATURES)

        if path.startswith("/api/v1/auth/"):
            tier = "auth"
            per_min_limit = 10 if is_script_agent else 40
            burst_5s_limit = 4 if is_script_agent else 15
        elif path in ("/api/v1/assistant/ask", "/api/v1/navigation/route", "/api/v1/search"):
            tier = "heavy"
            per_min_limit = 10 if is_script_agent else 60
            burst_5s_limit = 4 if is_script_agent else 18
        else:
            tier = "std"
            per_min_limit = 15 if is_script_agent else 180
            burst_5s_limit = 6 if is_script_agent else 50

        # 4. Per-tier sliding 5-second burst check + 60-second window check
        # Separating burst buckets by tier ensures initial SPA page-load GETs never trip
        # the auth or AI assistant burst limits for legitimate students/visitors on shared Wi-Fi.
        burst_key = f"{ip}:{tier}"
        burst_q = self._ip_burst[burst_key]
        while burst_q and now - burst_q[0] > 5.0:
            burst_q.popleft()
        if len(burst_q) >= burst_5s_limit:
            jailed = self._record_strike_and_check_jail(ip, now) if is_script_agent else False
            return JSONResponse(
                status_code=429,
                headers={"Retry-After": str(JAIL_DURATION_SECONDS if jailed else 5)},
                content={
                    "detail": (
                        "Repeated burst flooding detected. IP temporarily blocked for 10 minutes."
                        if jailed
                        else "Too many requests in a short burst. Please wait a few seconds."
                    )
                },
            )
        burst_q.append(now)

        bucket_key = f"{ip}:{tier}"
        win_q = self._ip_windows[bucket_key]
        while win_q and now - win_q[0] > 60.0:
            win_q.popleft()
        if len(win_q) >= per_min_limit:
            jailed = self._record_strike_and_check_jail(ip, now)
            return JSONResponse(
                status_code=429,
                headers={"Retry-After": str(JAIL_DURATION_SECONDS if jailed else 20)},
                content={
                    "detail": (
                        "Rate limit exceeded repeatedly. IP temporarily blocked for 10 minutes."
                        if jailed
                        else "Rate limit exceeded. Please wait a moment and try again."
                    )
                },
            )
        win_q.append(now)

        # 5. Serve hot read-only public campus endpoints from RAM cache (absorbs 1,000+ concurrent users!)
        cache_ttl = _CACHEABLE_READ_PATHS.get(path) if method == "GET" and not request.url.query else None
        if cache_ttl:
            cached = self._read_cache.get(path)
            if cached and now < cached[0]:
                return Response(
                    content=cached[1],
                    status_code=cached[2],
                    media_type=cached[3],
                    headers={"X-RVCE-Cache": "HIT"},
                )

        response = await call_next(request)

        # Populate hot-read cache on HTTP 200
        if cache_ttl and response.status_code == 200:
            body_chunks: list[bytes] = []
            async for chunk in response.body_iterator:
                body_chunks.append(chunk)
            full_body = b"".join(body_chunks)
            media_type = response.headers.get("content-type", "application/json")
            self._read_cache[path] = (now + cache_ttl, full_body, response.status_code, media_type)
            return Response(
                content=full_body,
                status_code=response.status_code,
                media_type=media_type,
                headers={
                    **{k: v for k, v in response.headers.items() if k.lower() != "content-length"},
                    "X-RVCE-Cache": "MISS",
                },
            )

        return response
