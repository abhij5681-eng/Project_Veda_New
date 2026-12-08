import base64
import hashlib
import hmac
import json
import os
import time
from typing import Optional
from fastapi import HTTPException, Request


def _get_jwt_secret() -> bytes:
    secret = (
        os.getenv("JWT_SECRET")
        or os.getenv("SUPABASE_KEY")
        or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or "veda-local-fallback-secret-change-me"
    )
    return hashlib.sha256(secret.encode("utf-8")).digest()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def create_access_token(email: str, expires_days: int = 7) -> str:
    """Creates a compact HMAC-SHA256 signed JWT using Python stdlib."""
    header = {"alg": "HS256", "typ": "JWT"}
    now = int(time.time())
    payload = {
        "sub": email.strip().lower(),
        "iat": now,
        "exp": now + (expires_days * 86400),
    }
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(_get_jwt_secret(), signing_input, hashlib.sha256).digest()
    return f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> dict:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("Malformed token")
        h_b64, p_b64, sig_b64 = parts
        signing_input = f"{h_b64}.{p_b64}".encode("ascii")
        expected_sig = hmac.new(_get_jwt_secret(), signing_input, hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            raise ValueError("Invalid signature")
        payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Token expired")
        if not payload.get("sub"):
            raise ValueError("Missing subject")
        return payload
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired session token. Please log in again.")


def require_auth_user(request: Request, target_email: Optional[str] = None) -> str:
    """Validates Bearer JWT and ensures the caller matches target_email when supplied."""
    auth_header = request.headers.get("Authorization") or ""
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required. Please log in.")
    token = auth_header[7:].strip()
    payload = decode_access_token(token)
    authed_email = payload["sub"].strip().lower()

    if target_email is not None and authed_email != target_email.strip().lower():
        raise HTTPException(status_code=403, detail="Access denied for requested account.")

    return authed_email