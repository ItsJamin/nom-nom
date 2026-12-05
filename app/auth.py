"""Password hashing and session-cookie authentication for households."""

import functools
import hashlib
import hmac
import secrets
from flask import g, jsonify, request
from .db import get_db, now_ms

SESSION_COOKIE_NAME = "nomnom_session"
SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000  # 90 days


def hash_password(password: str) -> str:
    """Hash a password using PBKDF2-HMAC-SHA256 with a random 16-byte salt."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 200_000)
    return f"pbkdf2_sha256$200000${salt}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored PBKDF2 hash."""
    try:
        scheme, iterations_str, salt, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iterations_str)
    except ValueError:
        return False
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
    return hmac.compare_digest(digest.hex(), expected_hex)


def create_session(user_id: int) -> str:
    """Create and persist a new session token for a household user."""
    db = get_db()
    token = secrets.token_urlsafe(32)
    ts = now_ms()
    expires_at = ts + SESSION_TTL_MS
    db.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token, user_id, ts, expires_at),
    )
    db.commit()
    return token


def delete_session(token: str) -> None:
    """Delete a session token on logout."""
    db = get_db()
    db.execute("DELETE FROM sessions WHERE token = ?", (token,))
    db.commit()


def get_current_user():
    """Return the authenticated user row from cookie or Authorization header, or None."""
    if hasattr(g, "current_user"):
        return g.current_user

    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()

    if not token:
        g.current_user = None
        return None

    db = get_db()
    ts = now_ms()
    row = db.execute(
        """
        SELECT u.id, u.username, s.token, s.expires_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()

    if row is None or row["expires_at"] < ts:
        if row is not None:
            db.execute("DELETE FROM sessions WHERE token = ?", (token,))
            db.commit()
        g.current_user = None
        return None

    g.current_user = {"id": row["id"], "username": row["username"], "token": row["token"]}
    return g.current_user


def login_required(view):
    """Decorator ensuring an API route is accessed by an authenticated household."""

    @functools.wraps(view)
    def wrapped(*args, **kwargs):
        if get_current_user() is None:
            return jsonify({"error": "unauthorized"}), 401
        return view(*args, **kwargs)

    return wrapped
