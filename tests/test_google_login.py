from http.cookies import SimpleCookie
import os
import unittest
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

from fastapi import HTTPException
from starlette.requests import Request

from backend.auth import GoogleLogin, LOGIN_COOKIE, SESSION_COOKIE
from backend.main import websocket_endpoint


class GoogleLoginTests(unittest.TestCase):
    def setUp(self):
        with patch.dict(os.environ, {
            "VISIONOS_GOOGLE_CLIENT_ID": "test-client",
            "VISIONOS_GOOGLE_CLIENT_SECRET": "test-secret",
            "VISIONOS_GOOGLE_REDIRECT_URI": "http://127.0.0.1:8000/api/auth/google/callback",
        }):
            self.auth = GoogleLogin()

    def test_oauth_state_is_bound_to_browser_and_consumed_once(self):
        response = self.auth.start("studio", None)
        params = parse_qs(urlsplit(response.headers["location"]).query)
        cookie = SimpleCookie(response.headers["set-cookie"])[LOGIN_COOKIE]
        state = params["state"][0]
        self.assertEqual(params["code_challenge_method"], ["S256"])
        self.assertEqual(cookie.value, state)
        self.assertTrue(cookie["httponly"])
        self.assertIsNone(self.auth.consume(state, None))
        attempt = self.auth.consume(state, cookie.value)
        self.assertEqual(attempt.page, "studio")
        self.assertEqual(attempt.nonce, params["nonce"][0])
        self.assertIsNone(self.auth.consume(state, cookie.value))

    def test_cookie_and_separate_token_are_required_for_control_requests(self):
        session = self.auth.sign_in(("first", "first@example.test"))

        def request(cookie="", token=""):
            return Request({"type": "http", "headers": [
                (b"cookie", cookie.encode()),
                (b"x-auralis-token", token.encode()),
            ]})

        with self.assertRaises(HTTPException) as missing:
            self.auth.require(request(token=session.token), change=True)
        self.assertEqual(missing.exception.status_code, 401)
        cookie = f"{SESSION_COOKIE}={session.key}"
        with self.assertRaises(HTTPException) as wrong:
            self.auth.require(request(cookie, "incorrect"), change=True)
        self.assertEqual(wrong.exception.status_code, 403)
        self.assertEqual(self.auth.require(request(cookie, session.token), change=True), session)
        self.auth.sign_in(("second", ""))
        self.assertIsNone(self.auth.get(session.key))

    def test_unconfigured_login_does_not_redirect_to_google(self):
        self.auth.configured = False
        response = self.auth.start("studio", None)
        self.assertEqual(response.headers["location"], "/?signin=unavailable")
        self.assertNotIn("set-cookie", response.headers)


class GuestSocketTests(unittest.IsolatedAsyncioTestCase):
    async def test_websocket_without_session_is_rejected_before_accepting(self):
        socket = AsyncMock(cookies={})
        await websocket_endpoint(socket)
        socket.close.assert_awaited_once_with(code=1008)
        socket.accept.assert_not_awaited()
