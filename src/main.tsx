import React from "react";
import ReactDOM from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import { isTauriRuntime } from "./lib/runtime";
import { applyTheme } from "./lib/theme";
import "./index.css";

// The desktop shells ship the bundle with the app; a service worker there only
// adds stale-cache risk. Keep the PWA offline cache for real browsers.
if (!isTauriRuntime()) registerSW({ immediate: true });

applyTheme("dark-plus");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
