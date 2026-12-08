# VisionOS

**A local-first, webcam-driven gesture workspace.** VisionOS pairs a Python hand-landmark pipeline with a dark, spatial React interface, an air-writing canvas, and a Three.js 3D studio. The vision service processes camera frames in memory and sends hand landmarks, tracking status, and gesture events to the browser.

The public landing page uses the supplied Temple background layers with a night palette, drifting petals, and an illustrative hand-landmark overlay. Signing in with Google unlocks the workspace, including Gesture Lab, Air Canvas, and Spatial Studio.

The Vercel deployment presents the landing page and Windows setup instructions. The Python service runs on your PC and handles webcam capture, Google sign-in for the local workspace, SQLite storage, and desktop shortcuts. The repository includes the code that creates the SQLite database on first use. The database file contains your gesture examples and stays on your PC.

## Features

- **Context-aware desktop gestures.** In Settings, start the camera and arm Windows desktop gestures. Switch to a supported app, open one hand, then hold a thumb–index pinch. Chrome and other supported browsers page down, Adobe Acrobat Reader, SumatraPDF and Foxit PDF Reader page down, and Microsoft Photos or IrfanView advance to the next image. A PDF open inside a browser uses that browser's profile. Press **Esc** to disarm.
- **Spatial Studio.** Start the camera, enable hand controls and select the cube or sphere. Open one hand, then pinch to grab. Move or turn your wrist to translate or rotate the selected shape. Add a pinch with your second hand and spread or close your hands to resize. Release the pinch to let go. Drag to orbit, scroll to zoom the view, or use the size buttons for the selected object. The one- and two-hand gestures are based on the interaction in the included `ar-hand-tracking-master` project.
- **Gesture Lab.** Record three or more examples of a distinct one-hand pose, assign it an action and a view, and save it. Arm workspace controls, open that view, show a neutral hand and hold the pose. Saved examples and bindings are stored by account in the local VisionOS database. Existing browser saves are imported when that account opens the workspace. The older raw samples lack the metadata used by the pose matcher and need to be recorded again.
- **Personal calibration.** In Settings with controls disarmed, record a relaxed open hand and a thumb–index pinch. VisionOS compares the poses relative to palm size and uses measured hand jitter to adjust the activation dwell. Re-arm after changing sensitivity.
- **Air Canvas.** Pinch to write and release to reposition, or choose **Continuous ink** under **Hand input**. Mouse and touch drawing also work. **Pause drawing** or **Space** pauses all ink while keeping the canvas visible. **Esc** always pauses. Use **Save PNG** to export.

Workspace controls and Windows desktop gestures use separate arm modes. A held custom pose fires once per release. Tracking loss releases the Studio object while keeping the Studio hand controls enabled. Desktop gestures stay armed while you switch windows or move out of camera view. Changing the foreground window or temporarily losing tracking cancels the pending shortcut, and you must show an open hand before the next pinch. Press Esc or stop the camera to disarm.

## Requirements

- Windows 10/11
- Python 3.13 (tested)
- Node.js 20+
- A webcam

The official MediaPipe Hand Landmarker model is present in this working copy at `models/hand_landmarker.task` and is excluded from source control. If you clone the project and the model is absent, download it once from the [official model asset](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task):

```powershell
New-Item -ItemType Directory -Force models | Out-Null
Invoke-WebRequest -Uri "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task" -OutFile "models\hand_landmarker.task"
```

## Run locally

The backend loads `.env` from the project folder when the file exists. You can start the server and view the landing page before configuring Google sign-in. The workspace unlocks after you configure Google OAuth and sign in.

### Configure Google sign-in

1. Create a **Web application** OAuth client in Google Cloud and configure its consent screen. During testing, add the Google accounts that should be allowed to sign in.
2. Add `http://127.0.0.1:8000/api/auth/google/callback` as an authorized redirect URI.
3. Copy `.env.example` to `.env` and set `VISIONOS_GOOGLE_CLIENT_ID` and `VISIONOS_GOOGLE_CLIENT_SECRET`. Keep `.env` on the host running VisionOS. For a frontend served by Vite, register its redirect URI as well and set `VISIONOS_GOOGLE_REDIRECT_URI` to `http://127.0.0.1:5173/api/auth/google/callback` before starting the backend.

The backend verifies Google's ID token and issues an eight-hour browser session. This installation serves one workstation and one signed-in Google account at a time. Signing in again replaces the previous session. The first signed-in account on a browser inherits any existing local gestures and preferences. Later accounts get separate settings.

[Google OpenID Connect setup](https://developers.google.com/identity/openid-connect/openid-connect)

Open two PowerShell terminals in the project folder.

**Terminal 1 — Python vision service**

```powershell
py -3.13 -m venv .venv/py313
.\.venv\py313\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\py313\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

**Terminal 2 — interface**

```powershell
npm install
npm run dev
```

Open the site, choose **Sign in with Google**, and then select **Start camera** in the workspace. Air Canvas opens in **Pinch to write** mode. In Spatial Studio, use **Enable hand controls**, then pick an object and pinch to grab it. Press **Esc** to pause drawing or disable the active gesture controls.

**Single-port mode.** After `npm run build`, the Python service serves the production bundle at `http://127.0.0.1:8000/`, so only Terminal 1 is needed. Pages are deep-linkable via `#workspace`, `#gestures`, `#studio`, `#activity`, and `#settings`.

The landing page opens without the Python service. Signed-in users can use the Air Canvas and 3D Studio with mouse or touch before starting the webcam. Camera and model failures appear in the interface and service logs.

## Validate

```powershell
.\.venv\py313\Scripts\python.exe -m unittest discover -s tests -v
npm test
npm run build
```

The suites cover tracking and camera failures, desktop dispatch and disarm, pose matching, calibration, and two-hand transforms. The frontend build runs TypeScript checks and creates the production bundle.

## Research-quality evaluation roadmap

1. Capture multiple sessions per participant with varied lighting, distance, hand orientation, left/right hands, and background.
2. Split by complete session or participant, not adjacent frames, to prevent leakage from correlated samples.
3. Compare ungated and intent-gated interaction on the same held-out sequences.
4. Report precision, recall, false activations per minute, tracking-loss release time, and p50/p95 capture-to-action latency, with hardware and protocol.
5. Treat targets such as 95% select precision and under 120 ms median latency as goals—not results—until measurements support them.

## Architecture

```mermaid
flowchart LR
    subgraph hosted["Hosted services"]
        landing["Vercel<br/>Public landing page"]
        google["Google OAuth"]
    end

    subgraph pc["Your Windows PC"]
        camera["Webcam"]
        tracking["OpenCV + MediaPipe<br/>Hand landmarks"]
        service["FastAPI on 127.0.0.1:8000<br/>Sessions and gesture controls"]
        workspace["React workspace<br/>Air Canvas, Gesture Lab, and 3D Studio"]
        database[("SQLite<br/>Saved poses and actions by account")]
        desktop["Foreground Windows app"]

        camera -->|Camera frames| tracking
        tracking -->|Landmarks| service
        service -->|Authenticated WebSocket| workspace
        workspace -->|HTTP API requests| service
        service <-->|Read and write gestures| database
        service -->|Pinch-triggered shortcut| desktop
    end

    landing -.->|Links to local setup| workspace
    workspace <-->|Browser sign-in and redirect| google
    service <-->|Exchange code and verify identity| google
```

The workspace sends camera and control requests to FastAPI. The webcam feed stays in the local vision pipeline. Gesture Lab stores saved poses and actions by account in SQLite on the same PC.
