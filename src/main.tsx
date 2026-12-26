import { StrictMode, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Boundary } from "./Boundary";
import { isTauri } from "./lib/env";
import "./style.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root missing");

// The overlay is the same bundle in a second window: `?overlay` picks the root.
const overlay = new URLSearchParams(window.location.search).has("overlay");
if (overlay) document.body.classList.add("is-overlay");

/** One root per host, each imported where it is used: the trade client must not sit in a chunk a
 *  browser downloads, because it cannot call GGG from there anyway. */
const load: () => Promise<ReactNode> = isTauri
  ? () =>
      overlay
        ? import("./features/price-check/Overlay").then((module) => <module.Overlay />)
        : import("./App").then((module) => <module.App />)
  : () => import("./web/WebApp").then((module) => <module.WebApp />);

function Lazy() {
  const [app, setApp] = useState<ReactNode>();
  useEffect(() => {
    void load().then(setApp);
  }, []);
  return <Boundary>{app}</Boundary>;
}

createRoot(container).render(
  <StrictMode>
    <Lazy />
  </StrictMode>,
);

// A browser tab can install as an app; the desktop bundle never asks. Dev skips the worker, so a
// dev server cannot serve yesterday's bundle.
if (!isTauri && import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("./sw.js");
}
