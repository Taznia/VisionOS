from __future__ import annotations

import asyncio
import json
from secrets import compare_digest, token_urlsafe
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from fastapi import Body, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend import gestures
from backend.vision import VisionService

ROOT_DIR = Path(__file__).resolve().parent.parent

clients: set[WebSocket] = set()
events: deque[dict[str, Any]] = deque(maxlen=100)
control_token = token_urlsafe(32)
vision: VisionService
event_loop: asyncio.AbstractEventLoop | None = None


@asynccontextmanager
async def lifespan(_: FastAPI):
    global event_loop, vision
    event_loop = asyncio.get_running_loop()
    await asyncio.to_thread(gestures.migrate_local_profile)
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
    if not loop or loop.is_closed():
        return
    loop.call_soon_threadsafe(lambda: asyncio.create_task(_publish(message)))


async def _publish(message: dict[str, Any]) -> None:
    if message.get("type") == "frame":
        for event in message.get("events", []):
            events.append(event)
    elif message.get("type") == "event":
        events.append(message["event"])
    await broadcast(message)


def valid_control_token(value: object) -> bool:
    return isinstance(value, str) and value.isascii() and compare_digest(control_token, value)


def require_local_control(request: Request) -> None:
    if not valid_control_token(request.headers.get("X-Auralis-Token")):
        raise HTTPException(403, "Reconnect to the local VisionOS service and try again.")


class CameraRequest(BaseModel):
    camera_index: int = Field(default=0, ge=0, le=10)


class ArmRequest(BaseModel):
    mode: Literal["workspace", "desktop"] = "workspace"
    pinch_threshold: float = Field(default=0.25, ge=0.12, le=0.65)
    hold_ms: int = Field(default=150, ge=150, le=500)


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "visionos", "state": vision.snapshot()}


@app.get("/api/session")
async def get_session() -> dict[str, str]:
    return {"token": control_token}


@app.post("/api/camera/start")
async def start_camera(
    request: Request,
    settings: CameraRequest,
) -> dict[str, Any]:
    require_local_control(request)
    try:
        vision.start(settings.camera_index)
    except (FileNotFoundError, RuntimeError) as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    snapshot = vision.snapshot()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/camera/stop")
async def stop_camera(request: Request) -> dict[str, Any]:
    require_local_control(request)
    vision.stop()
    snapshot = vision.snapshot()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/controls/arm")
async def arm_controls(
    request: Request,
    settings: ArmRequest | None = None,
) -> dict[str, Any]:
    require_local_control(request)
    try:
        settings = settings or ArmRequest()
        snapshot = vision.arm(settings.mode, settings.pinch_threshold, settings.hold_ms)
    except RuntimeError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.post("/api/controls/disarm")
async def disarm_controls(request: Request) -> dict[str, Any]:
    require_local_control(request)
    snapshot = vision.disarm()
    await broadcast({"type": "state", "state": snapshot})
    return snapshot


@app.get("/api/events")
async def recent_events() -> dict[str, list[dict[str, Any]]]:
    return {"events": list(events)}


@app.get("/api/gestures")
def list_gestures() -> list[gestures.GestureBinding]:
    return gestures.load(gestures.LOCAL_PROFILE)


@app.post("/api/gestures/import", status_code=204)
def import_gestures(request: Request, bindings: Annotated[list[gestures.GestureBinding], Body(max_length=1000)]) -> Response:
    require_local_control(request)
    gestures.import_browser(gestures.LOCAL_PROFILE, bindings)
    return Response(status_code=204)


@app.put("/api/gestures")
def save_gesture(request: Request, binding: gestures.GestureBinding) -> gestures.GestureBinding:
    require_local_control(request)
    gestures.save(gestures.LOCAL_PROFILE, binding)
    return binding


@app.delete("/api/gestures/{gesture_id}", status_code=204)
def delete_gesture(request: Request, gesture_id: gestures.GestureId) -> Response:
    require_local_control(request)
    gestures.delete(gestures.LOCAL_PROFILE, gesture_id)
    return Response(status_code=204)


@app.websocket("/ws")
async def websocket_endpoint(socket: WebSocket) -> None:
    origin = socket.headers.get("origin")
    if origin:
        try:
            local_origin = urlsplit(origin).hostname in {"127.0.0.1", "localhost"}
        except ValueError:
            local_origin = False
        if not local_origin:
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
        if not valid_control_token(provided_token):
            await socket.close(code=1008)
            return

        clients.add(socket)
        authenticated = True
        await socket.send_json({"type": "state", "state": vision.snapshot()})
        await socket.receive_text()
        await socket.close(code=1008)
    except WebSocketDisconnect:
        pass
    except asyncio.TimeoutError:
        await socket.close(code=1008)
    finally:
        clients.discard(socket)
        if authenticated and not clients:
            vision.stop()


# Serve the production build from the same origin as the API/WebSocket so the
# interface keeps working when it is opened from http://127.0.0.1:8000.
DIST_DIR = ROOT_DIR / "dist"
if DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="ui")
