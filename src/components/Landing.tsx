import type { CSSProperties } from "react";
import HandViz from "./HandViz";
import type { Hand } from "../types";
import type { Account } from "../api";
import "@fontsource-variable/dm-sans";
import "./landing.css";

const layers = [
  new URL("../assets/temple-night/img-1.svg", import.meta.url).href,
  new URL("../assets/temple-night/img-2.svg", import.meta.url).href,
  new URL("../assets/temple-night/img-3.svg", import.meta.url).href,
  new URL("../assets/temple-night/img-4.svg", import.meta.url).href,
  new URL("../assets/temple-night/img-5.svg", import.meta.url).href,
  new URL("../assets/temple-night/img-6.svg", import.meta.url).href
];
const sky = new URL("../assets/temple-night/img-bg.svg", import.meta.url).href;

const sample: Hand = {
  label: "Right", confidence: 1,
  landmarks: [
    [.49,.86],[.35,.76],[.28,.65],[.23,.57],[.19,.48],
    [.39,.54],[.38,.35],[.37,.23],[.36,.13],
    [.49,.50],[.50,.29],[.50,.15],[.49,.07],
    [.59,.53],[.62,.34],[.64,.21],[.65,.14],
    [.67,.60],[.72,.46],[.76,.35],[.79,.29]
  ]
};
const petals = Array.from({ length: 24 }, (_, index) => ({
  "--left": `${(index * 29 + 7) % 100}%`,
  "--delay": `-${(index * 2.79).toFixed(2)}s`,
  "--fall": `${14 + index % 9}s`,
  "--drift": `${30 + index % 5 * 16}px`
}) as CSSProperties);

export default function Landing({
  account, configured, loading, unavailable, onOpen, onRetry, signInUrl, notice, hosted = false
}: {
  account?: Account | null;
  configured?: boolean;
  loading?: boolean;
  unavailable?: boolean;
  onOpen?: () => void;
  onRetry?: () => void;
  signInUrl?: string;
  notice?: string;
  hosted?: boolean;
}) {
  return (
    <div className="landing" id="home">
      <header className="landing-header">
        <a className="landing-brand" href="#home">VisionOS</a>
        <nav aria-label="Landing navigation">
          <a href="#capabilities">Capabilities</a>
          <a href="#getting-started">How it works</a>
        </nav>
      </header>

      <main>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-scene" aria-hidden="true">
            <img className="landing-sky" src={sky} alt="" />
            <div className="landing-illustration">
              {layers.map((layer, index) => <img className="landing-layer" data-layer={index + 1} key={layer} src={layer} alt="" />)}
            </div>
            <div className="landing-shade" />
            <div className="landing-petals">{petals.map((style, index) => <i key={index} style={style} />)}</div>
          </div>
          <div className="landing-hero-inner">
            <div className="landing-copy" id="access">
              <h1 id="landing-title">Control your workspace <em>with hand gestures</em></h1>
              <p>VisionOS uses your webcam to track your hands in real time. Pinch to draw, teach the app your own poses, or manipulate 3D objects without touching a mouse.</p>
              <div className="landing-access">
                {hosted ? <a className="landing-primary" href="https://github.com/Taznia/VisionOS#run-locally">Set up VisionOS on Windows</a>
                  : account ? <button className="landing-primary" onClick={onOpen}>Open workspace</button>
                  : configured ? <a className="landing-primary" href={signInUrl}>Sign in with Google</a>
                  : <button className="landing-primary" disabled>{loading ? "Checking sign-in..." : "Sign in with Google"}</button>}
                {unavailable && <button className="landing-retry" onClick={onRetry}>Retry connection</button>}
              </div>
              {hosted
                ? <p className="landing-notice">This site previews VisionOS. Camera tracking, saved gestures and Windows shortcuts run on your PC.</p>
                : notice && <p className="landing-notice" role="status">{notice}</p>}
            </div>
            <div className="landing-demo">
              <div className="landing-demo-copy">
                <h2>How the camera reads your hand</h2>
                <p>VisionOS tracks 21 points on each hand, including your fingertips and wrist. It uses those points to recognize poses and follow your movement.</p>
                <a href="#capabilities">Explore the workspace</a>
              </div>
              <figure className="vision-preview" aria-label="Illustration of hand landmark tracking">
              <div className="vision-preview-frame">
                <i /><i /><i /><i />
                <HandViz hand={sample} fillStage />
                <div className="vision-scan" />
              </div>
              <figcaption><span>Hand landmarks</span><span>21 points</span></figcaption>
              </figure>
            </div>
          </div>
        </section>

        <section className="landing-features" id="capabilities" aria-labelledby="capabilities-title">
          <h2 id="capabilities-title">What you can do in VisionOS</h2>
          <div>
            <article><h3>Air Canvas</h3><p>Draw with your index finger while pinching. Release to reposition, pause anytime, and export the drawing as a PNG.</p></article>
            <article><h3>Gesture Lab</h3><p>Record examples of a pose, name it, and assign a workspace action. Saved gestures are restored when you sign in on this installation.</p></article>
            <article><h3>Spatial Studio</h3><p>Grab a cube or sphere with one hand to move and rotate it. Pinch with both hands to resize it.</p></article>
            <article><h3>Windows Desktop Gestures</h3><p>Use a single pinch to page down in a supported browser or PDF reader, or to advance in a supported image viewer.</p></article>
          </div>
        </section>
        <section className="landing-setup" id="getting-started" aria-labelledby="getting-started-title">
          <h2 id="getting-started-title">Get started</h2>
          <ol>
            <li>Sign in with Google to open your workspace.</li>
            <li>Start the camera and hold one hand where it can see you.</li>
            <li>Choose Air Canvas, Gesture Lab, or 3D Studio. Find Windows controls in Settings.</li>
          </ol>
        </section>
      </main>
    </div>
  );
}
