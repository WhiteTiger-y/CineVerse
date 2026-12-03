import hashlib
import hmac
import os
import re
import secrets
import threading
import time
from typing import Dict, Optional

import jwt
import redis
from itsdangerous import URLSafeTimedSerializer
from passlib.context import CryptContext

# ---------------- Secret key -----------------------
# Every token (login JWTs and password-reset links) is signed with this key.
# Never fall back to a built-in value: anyone who knew it could forge logins.
SECRET_KEY = os.getenv("SECRET_KEY", "")
if len(SECRET_KEY) < 32:
    raise RuntimeError(
        "SECRET_KEY must be set to a random string of at least 32 characters "
        "(generate one with: python -c \"import secrets; print(secrets.token_urlsafe(48))\")"
    )

JWT_ALGORITHM = "HS256"
JWT_ISSUER = "cineverse-api"
ACCESS_TOKEN_EXPIRE_SECONDS = 60 * 60  # 1 hour

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
serializer = URLSafeTimedSerializer(SECRET_KEY)

# A real bcrypt hash, used to keep login timing the same whether or not the
# account exists (prevents discovering registered emails by response time).
_DUMMY_HASH = pwd_context.hash(secrets.token_urlsafe(16))


# ---------------- Password hashing -----------------
def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return pwd_context.verify(plain_password, hashed_password)
    except Exception:
        return False


def verify_password_dummy(plain_password: str) -> None:
    pwd_context.verify(plain_password, _DUMMY_HASH)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


# ---------------- Password policy ------------------
PASSWORD_POLICY_RE = re.compile(r"^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d!@#$%^&*()_+\-=]{8,64}$")


def validate_password_policy(password: str) -> Optional[str]:
    """Return None if valid, else an error message."""
    if not PASSWORD_POLICY_RE.match(password):
        return (
            "Password must be 8-64 chars, include at least one letter and one digit "
            "(allowed symbols: !@#$%^&*()_+-=)."
        )
    return None


USERNAME_RE = re.compile(r"^[A-Za-z0-9_.]{3,16}$")


def validate_username(username: str) -> Optional[str]:
    if not USERNAME_RE.match(username):
        return "Username must be 3-16 characters: letters, numbers, '_' or '.'."
    return None


# ---------------- OTP --------------------------------
def generate_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(otp: str) -> str:
    # Stored hashed so a database leak doesn't expose live codes.
    return hmac.new(SECRET_KEY.encode(), otp.encode(), hashlib.sha256).hexdigest()


def verify_otp(otp: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash:
        return False
    return hmac.compare_digest(hash_otp(otp), stored_hash)


# ---------------- Reset token (email) ---------------
def _password_fingerprint(hashed_password: str) -> str:
    return hashlib.sha256(hashed_password.encode()).hexdigest()[:16]


def generate_reset_token(email: str, hashed_password: str) -> str:
    """Timed reset token bound to the current password hash, so the link stops
    working as soon as the password is changed (single use)."""
    return serializer.dumps(
        {"email": email, "pw": _password_fingerprint(hashed_password)},
        salt="password-reset-salt",
    )


def read_reset_token(token: str, max_age_seconds: int = 3600) -> Optional[dict]:
    try:
        data = serializer.loads(token, salt="password-reset-salt", max_age=max_age_seconds)
        if isinstance(data, dict) and "email" in data and "pw" in data:
            return data
    except Exception:
        pass
    return None


def reset_token_matches_password(token_data: dict, hashed_password: str) -> bool:
    return hmac.compare_digest(token_data["pw"], _password_fingerprint(hashed_password))


# ---------------- JWT access tokens -----------------
def create_access_token(*, user_id: int, username: str, email: str) -> str:
    now = int(time.time())
    payload = {
        "sub": str(user_id),
        "username": username,
        "email": email,
        "iat": now,
        "nbf": now,
        "exp": now + ACCESS_TOKEN_EXPIRE_SECONDS,
        "iss": JWT_ISSUER,
        "typ": "access",
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=JWT_ALGORITHM)


def verify_access_token(token: str) -> Optional[Dict]:
    try:
        payload = jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[JWT_ALGORITHM],  # explicit: blocks "alg": "none" tricks
            issuer=JWT_ISSUER,
            options={"require": ["exp", "iat", "sub", "iss"]},
        )
        if payload.get("typ") != "access":
            return None
        return payload
    except Exception:
        return None


# ---------------- Rate limiting -----------------------
# Fixed-window counters. Uses Redis when REDIS_URL is set (shared across
# instances); otherwise an in-memory store whose size is capped so a flood of
# unique keys can't exhaust memory.
_REDIS_URL = os.getenv("REDIS_URL")
_redis_client = None
if _REDIS_URL:
    try:
        _redis_client = redis.Redis.from_url(_REDIS_URL, decode_responses=True, socket_timeout=1)
        _redis_client.ping()
    except Exception:
        _redis_client = None

_MAX_KEYS = 50_000
_counters: Dict[str, tuple[int, float]] = {}  # key -> (count, window_end)
_lock = threading.Lock()


def _incr(key: str, window_seconds: int, amount: int = 1) -> int:
    if _redis_client is not None:
        try:
            count = int(_redis_client.incrby(key, amount))
            if count == amount:  # first hit in this window
                _redis_client.expire(key, window_seconds)
            return count
        except Exception:
            pass
    now = time.time()
    with _lock:
        count, window_end = _counters.get(key, (0, 0.0))
        if window_end <= now:
            count, window_end = 0, now + window_seconds
        count += amount
        _counters[key] = (count, window_end)
        if len(_counters) > _MAX_KEYS:
            expired = [k for k, (_, end) in _counters.items() if end <= now]
            for k in expired:
                del _counters[k]
            # Still full: drop the oldest-expiring half
            if len(_counters) > _MAX_KEYS:
                for k, _ in sorted(_counters.items(), key=lambda kv: kv[1][1])[: _MAX_KEYS // 2]:
                    del _counters[k]
        return count


def _get(key: str) -> int:
    if _redis_client is not None:
        try:
            return int(_redis_client.get(key) or 0)
        except Exception:
            pass
    with _lock:
        count, window_end = _counters.get(key, (0, 0.0))
        return count if window_end > time.time() else 0


def _clear(key: str) -> None:
    if _redis_client is not None:
        try:
            _redis_client.delete(key)
        except Exception:
            pass
    with _lock:
        _counters.pop(key, None)


def rate_limit_ok(key: str, max_requests: int, window_seconds: int) -> bool:
    """Count one request against `key`; False once the limit is exceeded."""
    return _incr(f"rl:{key}", window_seconds) <= max_requests


# Failure counters (login / OTP brute-force lockout)
def record_failure(key: str, window_seconds: int) -> int:
    return _incr(f"fail:{key}", window_seconds)


def is_locked_out(key: str, max_failures: int) -> bool:
    return _get(f"fail:{key}") >= max_failures


def clear_failures(key: str) -> None:
    _clear(f"fail:{key}")
