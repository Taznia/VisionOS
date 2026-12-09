/// <reference types="vite/client" />
import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import Landing from "./components/Landing";
import "@fontsource-variable/geist";
import "./styles.css";

const Workspace = lazy(() => import("./App"));

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {import.meta.env.MODE === "public" ? <Landing /> : (
      <Suspense fallback={<div className="workspace-loading" role="status">Opening workspace...</div>}>
        <Workspace />
      </Suspense>
    )}
  </React.StrictMode>
);
