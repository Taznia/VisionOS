from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlencode, urlsplit
from urllib.error import HTTPError, URLError

from dotenv import load_dotenv
from fastapi import Body, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import RedirectResponse, Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles
from google.auth.exceptions import TransportError
from pydantic import BaseModel, Field

from backend.auth import LOGIN_COOKIE, SESSION_COOKIE, SESSION_SECONDS, GoogleLogin, same_secret
from backend import gestures
from backend.vision import VisionService

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

logger = logging.getLogger(__name__)
clients: set[WebSocket] = set()
events: deque[dict[str, Any]] = deque(maxlen=100)
auth = GoogleLogin()
vision: VisionService
event_loop: asyncio.AbstractEventLoop | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global event_loop, vision
    event_loop = asyncio.get_running_loop()
    vision = VisionService(publish_from_thread)
    try:
        yield
    finally:
        vision.stop()
        event_loop = None


app = FastAPI(title="VisionOS", version="0.1.0", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.middleware("http")
async def protect_api_responses(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
    return response


async def broadcast(message: dict[str, Any]) -> None:
    if not auth.session or not auth.get(auth.session.key):
        return
    encoded = json.dumps(message)
    stale: list[WebSocket] = []
    for client in tuple(clients):
        try:
            await client.send_text(encoded)
        except (RuntimeError, WebSocketDisconnect):
            stale.append(client)
    for client in stale:
        clients.discard(client)


def publish_from_thread(message: dict[str, Any]) -> None:
    loop = event_loop
    session = auth.session
    if not loop or loop.is_closed() or not session:
        return
    loop.call_soon_threadsafe(lambda: asyncio.create_task(_publish(message, session.key)))


async def _publish(message: dict[str, Any], key: str) -> None:
    if not auth.get(key):
        return
    if message.get("type") == "frame":
        for event in message.get("events", []):
            events.append(event)
    elif message.get("type") == "event":
        events.append(message["event"])
    await broadcast(message)


async def close_client(socket: WebSocket) -> None:
    try:
        await asyncio.wait_for(socket.close(code=1008), timeout=3)
    except (RuntimeError, OSError, WebSocketDisconnect, asyncio.TimeoutError):
        pass


def close_session() -> None:
    auth.session = None
    vision.stop()
    events.clear()
    sockets = tuple(clients)
    clients.clear()
    for socket in sockets:
        asyncio.create_task(close_client(socket))


@app.get("/api/auth/status")
async def auth_status(request: Request) -> dict[str, Any]:
    session = auth.get(request.cookies.get(SESSION_COOKIE))
    user = {"id": session.subject, "email": session.email} if session else None
    return {"configured": auth.configured, "user": user}


@app.get("/api/auth/google")
async def start_google(request: Request, next: str = "") -> RedirectResponse:
    canonical = urlsplit(auth.redirect_uri)
    if auth.configured and request.url.netloc != canonical.netloc:
        query = urlencode({"next": next})
        return RedirectResponse(f"{canonical.scheme}://{canonical.netloc}/api/auth/google?{query}", status_code=303)
    return auth.start(next, request.cookies.get(LOGIN_COOKIE))


@app.get("/api/auth/google/callback")
async def finish_google(request: Request, state: str = "", code: str = "", error: str = "") -> RedirectResponse:
    attempt = auth.consume(state, request.cookies.get(LOGIN_COOKIE))
    response = RedirectResponse("/?signin=failed", status_code=303)
    if attempt and error == "access_denied":
        response = RedirectResponse("/?signin=cancelled", status_code=303)
    elif attempt and code and not error:
        try:
            identity = await asyncio.to_thread(auth.exchange, code, attempt)
        except HTTPError as exc:
            logger.warning("Google sign-in request rejected (HTTP %s)", exc.code)
        except (URLError, TimeoutError, TransportError) as exc:
            reason = getattr(exc, "reason", exc)
            logger.warning("Google sign-in connection failed (%s, errno=%s)", type(reason).__name__, getattr(reason, "errno", None))
            response = RedirectResponse("/?signin=connection", status_code=303)
        except Exception as exc:
            logger.warning("Google sign-in failed (%s)", type(exc).__name__)
        else:
            close_session()
            session = auth.sign_in(identity)
            response = RedirectResponse(f"/#{attempt.page}", status_code=303)
            auth.set_cookie(response, SESSION_COOKIE, session.key, SESSION_SECONDS)
    response.delete_cookie(LOGIN_COOKIE, secure=auth.secure, httponly=True, samesite="lax")
    return response


@app.post("/api/auth/logout", status_code=204)
async def logout(request: Request) -> Response:
    auth.require(request, change=True)
    close_session()
    response = Response(status_code=204)
    response.delete_cookie(SESSION_COOKIE, secure=auth.secure, httponly=True, samesite="lax")
    return response


class CameraRequest(BaseModel):
    camera_index: int = Field(default=0, ge=0, le=10)


class ArmRequest(BaseModel):
    mode: Literal["workspace", "desktop"] = "workspace"
    pinch_threshold: float = Field(default=0.25, ge=0.12, le=0.65)
    hold_ms: int = Field(default=150, ge=150, le=500)


@app.get("/api/health")
async def health(request: Request) -> dict[str, Any]:
    auth.require(request)
    return {"ok": True, "service": "visionos", "state": vision.snapshot()}


@app.get("/api/session")
async def get_session(request: Request) -> dict[str, str]:
    session = auth.require(request)
    return {"token": session.token, "account_id": session.subject}


@app.post("/api/camera/start")
async def start_camera(
    request: Request,
    settings: CameraRequest,
) -> dict[str, Any]:
    auth.require(request, change=True)
    try:
        vision.start(settings.camera_index)
    except (FileNotFoundError, RuntimeError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    snapshot = vision.snapshot()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/camera/stop")
async def stop_camera(request: Request) -> dict[str, Any]:
    auth.require(request, change=True)
    vision.stop()
    snapshot = vision.snapshot()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/controls/arm")
async def arm_controls(
    request: Request,
    settings: ArmRequest | None = None,
) -> dict[str, Any]:
    auth.require(request, change=True)
    try:
        settings = settings or ArmRequest()
        snapshot = vision.arm(settings.mode, settings.pinch_threshold, settings.hold_ms)
    except RuntimeError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/controls/disarm")
async def disarm_controls(request: Request) -> dict[str, Any]:
    auth.require(request, change=True)
    snapshot = vision.disarm()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.get("/api/events")
async def recent_events(request: Request) -> dict[str, list[dict[str, Any]]]:
    auth.require(request)
    return {"events": list(events)}


@app.get("/api/gestures")
def list_gestures(request: Request) -> list[gestures.GestureBinding]:
    return gestures.load(auth.require(request).subject)


@app.post("/api/gestures/import", status_code=204)
def import_gestures(request: Request, bindings: Annotated[list[gestures.GestureBinding], Body(max_length=1000)]) -> Response:
    gestures.import_browser(auth.require(request, change=True).subject, bindings)
    return Response(status_code=204)


@app.put("/api/gestures")
def save_gesture(request: Request, binding: gestures.GestureBinding) -> gestures.GestureBinding:
    gestures.save(auth.require(request, change=True).subject, binding)
    return binding


@app.delete("/api/gestures/{gesture_id}", status_code=204)
def delete_gesture(request: Request, gesture_id: gestures.GestureId) -> Response:
    gestures.delete(auth.require(request, change=True).subject, gesture_id)
    return Response(status_code=204)


@app.websocket("/ws")
async def websocket_endpoint(socket: WebSocket) -> None:
    key = socket.cookies.get(SESSION_COOKIE)
    session = auth.get(key)
    if not session:
        await socket.close(code=1008)
        return
    await socket.accept()
    authenticated = False
    try:
        auth_message = await asyncio.wait_for(socket.receive_text(), timeout=3)
        if len(auth_message) > 1024:
            await socket.close(code=1009)
            return
        try:
            credentials = json.loads(auth_message)
        except json.JSONDecodeError:
            await socket.close(code=1008)
            return
        if not isinstance(credentials, dict):
            await socket.close(code=1008)
            return
        provided_token = credentials.get("token", "") if credentials.get("type") == "authenticate" else ""
        if auth.get(key) != session or not isinstance(provided_token, str) or not same_secret(session.token, provided_token):
            await socket.close(code=1008)
            return

        clients.add(socket)
        authenticated = True
        await socket.send_json({"type": "state", "state": vision.snapshot()})
        while auth.get(key) == session:
            try:
                timeout = max(0.01, session.expires - time.monotonic())
                await asyncio.wait_for(socket.receive_text(), timeout=timeout)
            except asyncio.TimeoutError:
                continue
            break
        if socket in clients:
            await socket.close(code=1008)
    except WebSocketDisconnect:
        pass
    except asyncio.TimeoutError:
        await socket.close(code=1008)
    finally:
        clients.discard(socket)
        if authenticated and not clients and auth.session == session:
            vision.stop()


# Serve the production build from the same origin as the API/WebSocket so the
# interface keeps working when it is opened from http://127.0.0.1:8000.
DIST_DIR = ROOT_DIR / "dist"
if DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="ui")
