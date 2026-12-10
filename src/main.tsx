import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Boundary } from "./Boundary";
import { Overlay } from "./features/price-check/Overlay";
import "./style.css";

const container = document.getElementById("root");
if (!container) throw new Error("#root missing");

// The overlay is the same bundle in a second window: `?overlay` picks the root.
const overlay = new URLSearchParams(window.location.search).has("overlay");
if (overlay) document.body.classList.add("is-overlay");

createRoot(container).render(
  <StrictMode>
    <Boundary>{overlay ? <Overlay /> : <App />}</Boundary>
  </StrictMode>,
);
