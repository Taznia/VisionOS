from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import time
from dataclasses import dataclass
from functools import partial
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

from fastapi import HTTPException, Request as HttpRequest
from fastapi.responses import RedirectResponse

SESSION_COOKIE = "visionos_session"
LOGIN_COOKIE = "visionos_login"
SESSION_SECONDS = 8 * 60 * 60
LOGIN_SECONDS = 10 * 60
GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN = "https://oauth2.googleapis.com/token"
PAGES = {"workspace", "studio", "gestures", "activity", "settings"}


def same_secret(expected: str, received: str | None) -> bool:
    return bool(received and expected.isascii() and received.isascii() and secrets.compare_digest(expected, received))


@dataclass(frozen=True)
class LoginAttempt:
    nonce: str
    verifier: str
    page: str
    expires: float


@dataclass(frozen=True)
class Session:
    key: str
    token: str
    subject: str
    email: str
    expires: float


class GoogleLogin:
    def __init__(self) -> None:
        self.client_id = os.getenv("VISIONOS_GOOGLE_CLIENT_ID", "").strip()
        self.client_secret = os.getenv("VISIONOS_GOOGLE_CLIENT_SECRET", "").strip()
        self.redirect_uri = os.getenv(
            "VISIONOS_GOOGLE_REDIRECT_URI", "http://127.0.0.1:8000/api/auth/google/callback",
        ).strip()
        redirect = urlsplit(self.redirect_uri)
        self.secure = redirect.scheme == "https"
        self.configured = bool(
            self.client_id and self.client_secret and redirect.hostname in {"127.0.0.1", "localhost"}
            and redirect.scheme in {"http", "https"} and not redirect.username
            and redirect.path == "/api/auth/google/callback" and not redirect.query and not redirect.fragment
        )
        self.attempts: dict[str, LoginAttempt] = {}
        self.session: Session | None = None

    def get(self, key: str | None) -> Session | None:
        session = self.session
        if session and session.expires > time.monotonic() and same_secret(session.key, key):
            return session
        return None

    def require(self, request: HttpRequest, *, change: bool = False) -> Session:
        session = self.get(request.cookies.get(SESSION_COOKIE))
        if session is None:
            raise HTTPException(401, "Sign in with Google to continue.")
        if change and not same_secret(session.token, request.headers.get("X-Auralis-Token")):
            raise HTTPException(403, "This control request could not be verified.")
        return session

    def start(self, page: str, previous: str | None) -> RedirectResponse:
        if not self.configured:
            return RedirectResponse("/?signin=unavailable", status_code=303)
        now = time.monotonic()
        self.attempts = {
            key: attempt for key, attempt in self.attempts.items()
            if attempt.expires > now and key != previous
        }
        if len(self.attempts) >= 100:
            self.attempts.pop(next(iter(self.attempts)))
        state = secrets.token_urlsafe(32)
        attempt = LoginAttempt(
            secrets.token_urlsafe(32), secrets.token_urlsafe(48),
            page if page in PAGES else "workspace", now + LOGIN_SECONDS,
        )
        self.attempts[state] = attempt
        digest = hashlib.sha256(attempt.verifier.encode("ascii")).digest()
        challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
        query = urlencode({
            "client_id": self.client_id, "redirect_uri": self.redirect_uri, "response_type": "code",
            "scope": "openid email", "state": state, "nonce": attempt.nonce, "prompt": "select_account",
            "code_challenge": challenge, "code_challenge_method": "S256",
        })
        response = RedirectResponse(f"{GOOGLE_AUTHORIZE}?{query}", status_code=303)
        self.set_cookie(response, LOGIN_COOKIE, state, LOGIN_SECONDS)
        return response

    def consume(self, state: str, browser_state: str | None) -> LoginAttempt | None:
        if not self.configured or not same_secret(state, browser_state):
            return None
        attempt = self.attempts.pop(state, None)
        return attempt if attempt and attempt.expires > time.monotonic() else None

    def exchange(self, code: str, attempt: LoginAttempt) -> tuple[str, str]:
        from google.auth.transport.requests import Request as GoogleRequest
        from google.oauth2 import id_token

        payload = urlencode({
            "code": code, "client_id": self.client_id, "client_secret": self.client_secret,
            "redirect_uri": self.redirect_uri, "grant_type": "authorization_code",
            "code_verifier": attempt.verifier,
        }).encode("ascii")
        with urlopen(Request(GOOGLE_TOKEN, data=payload), timeout=10) as result:
            response = json.load(result)
        request = GoogleRequest()
        claims = id_token.verify_oauth2_token(
            response["id_token"], partial(request, timeout=10), self.client_id,
        )
        subject = claims.get("sub")
        nonce = claims.get("nonce")
        if not isinstance(nonce, str) or not same_secret(attempt.nonce, nonce) or not isinstance(subject, str) or not subject:
            raise ValueError("Google identity did not match the login request")
        email = claims.get("email", "") if claims.get("email_verified") is True else ""
        return subject, email if isinstance(email, str) else ""

    def sign_in(self, identity: tuple[str, str]) -> Session:
        self.session = Session(
            secrets.token_urlsafe(32), secrets.token_urlsafe(32), *identity, time.monotonic() + SESSION_SECONDS,
        )
        return self.session

    def set_cookie(self, response: RedirectResponse, name: str, value: str, max_age: int) -> None:
        response.set_cookie(
            name, value, max_age=max_age, secure=self.secure, httponly=True, samesite="lax",
        )
