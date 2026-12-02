// Imported first by main.js: local crash reports (crash-report.js) from the first line of start-up.
// If the app fails before its shell is up, the page shows the report in plain DOM (no Lit, no
// store), so a start-up crash can still be copied by hand.
import { install, pending } from "./crash-report.js";

let build = {};
try {
  build = JSON.parse(import.meta.env.VITE_HITOP_BUILD || "{}");
} catch {
  // a dev server without the define
}

let started = false;
const record = install({ build });

export function markStarted() {
  started = true;
}

function showStartFailure() {
  if (started || document.querySelector(".crash-start")) return;
  const text = pending();
  const box = document.createElement("section");
  box.className = "crash-start";
  box.setAttribute("role", "alert");
  const h = document.createElement("h1");
  h.textContent = "HITOP couldn't start";
  const p = document.createElement("p");
  p.textContent = "A crash report was kept in this browser. It has where the error happened, nothing from your requests or collections, and it isn't sent anywhere. Copy it if you'd like to send it to the developer.";
  const pre = document.createElement("pre");
  pre.textContent = text ?? "(no report: this browser's storage is full or blocked)";
  const copy = document.createElement("button");
  copy.textContent = "Copy report";
  copy.addEventListener("click", () => navigator.clipboard?.writeText(pre.textContent));
  const retry = document.createElement("button");
  retry.textContent = "Try again";
  retry.addEventListener("click", () => location.reload());
  box.append(h, p, pre, copy, retry);
  document.body.prepend(box);
}

// An error before the shell started is a start-up failure.
for (const kind of ["error", "unhandledrejection"]) {
  addEventListener(kind, (e) => {
    if (started) return;
    if (kind === "error" && !e.error) return;
    if (record?.(kind === "error" ? e.error : e.reason, kind === "error" ? "error" : "rejection")) queueMicrotask(showStartFailure);
  });
}
