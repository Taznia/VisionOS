/// <reference types="vite/client" />
import React from "react";
import ReactDOM from "react-dom/client";
import AuthShell from "./AuthShell";
import Landing from "./components/Landing";
import "@fontsource-variable/geist";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {import.meta.env.MODE === "public" ? <Landing hosted /> : <AuthShell />}
  </React.StrictMode>
);
