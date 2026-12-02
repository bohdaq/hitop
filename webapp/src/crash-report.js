// Local crash reports (C9; owner: "local and redacted, shared by hand only"), as Android's
// platform/CrashReport.kt: an error nothing handled leaves one report in this browser (or, on the
// desktop, also a Rust panic in the app's data folder); the next start offers to look at it, copy
// it, save it or dismiss it. Nothing is ever sent.
//
// The report holds the error's name and where it happened (function, file path, line and column)
// only. Never the message, the error's own text, a rejection's value or the page address: those can
// hold URLs, variables, response data or secrets. Frame addresses are reduced to the path of this
// app's own files; anything else is "(other)".

export const KEY = "hitop_crash_report";
const MAX_FRAMES = 40;
const MAX_CHARS = 16 * 1024;

// Not crashes: a cancelled send or run, a time limit, the browser's ResizeObserver notice.
const IGNORED = new Set(["AbortError", "TimeoutError"]);

const NAME = /^[A-Za-z_$][\w$]{0,63}$/;
const FUNCTION = /^[\w$.<>[\] /#]{1,80}$/;

function safeName(error) {
  try {
    const n = error?.name ?? error?.constructor?.name;
    return typeof n === "string" && NAME.test(n) ? n : null;
  } catch {
    return null;
  }
}

/** A frame's file: the path of one of this app's own files, without query or hash; else "(other)". */
export function framePath(file, origin) {
  try {
    const u = new URL(file);
    if (u.origin !== origin) return "(other)";
    return u.pathname.replace(/[^\w./@-]/g, "?").slice(0, 120);
  } catch {
    return "(other)";
  }
}

/** The frames of a stack (V8 "at f (url:1:2)", Firefox/Safari "f@url:1:2"), redacted. */
export function frames(error, origin) {
  let stack;
  try {
    stack = typeof error?.stack === "string" ? error.stack : "";
  } catch {
    return [];
  }
  // V8 starts the stack with the error's own text (name and message, maybe over several lines).
  let head = "";
  try {
    head = String(error);
  } catch {
    // no text
  }
  if (head && stack.startsWith(head)) stack = stack.slice(head.length);
  const out = [];
  for (const raw of stack.split("\n")) {
    // V8 indents its frames ("    at "), so a message line is never taken for one; Firefox and
    // Safari put no message in the stack.
    let fn, file, row, col;
    let m = /^ {4}at (?:(.+?) \()?(\S+?):(\d+):(\d+)\)?$/.exec(raw);
    if (m) [, fn, file, row, col] = m;
    else if ((m = /^([^@\s]*)@(\S+?):(\d+):(\d+)$/.exec(raw.trim()))) [, fn, file, row, col] = m;
    else continue;
    fn = fn ?? "";
    // Outside this app's own files, the function's name is anyone's text too.
    const path = framePath(file, origin);
    const name = path !== "(other)" && fn && FUNCTION.test(fn) ? fn : "?";
    out.push(`  at ${name} (${path}:${row}:${col})`);
    if (out.length >= MAX_FRAMES) break;
  }
  return out;
}

/** The report's text for an error, or null when it isn't a crash. */
export function reportText(error, { build = {}, origin = "", when = new Date(), kind = "error" } = {}) {
  const name = safeName(error);
  if (name && IGNORED.has(name)) return null;
  const isError = typeof error === "object" && error !== null && typeof error.stack === "string";
  const lines = [
    `HITOP ${build.app ?? "web app"} ${build.version ?? ""}${build.commit ? ` (${build.commit})` : ""}${build.channel ? ` · ${build.channel}` : ""}`.replace(/\s+/g, " ").trim(),
    `${browser()} · ${when.toISOString().slice(0, 16).replace("T", " ")} UTC`,
    isError ? `${kind === "rejection" ? "Unhandled rejection: " : ""}${name ?? "Error"}` : `Unhandled ${kind === "rejection" ? "rejection" : "error"} with a value of type ${error === null ? "null" : typeof error} (not shown)`,
    ...(isError ? frames(error, origin) : []),
  ];
  return lines.join("\n").slice(0, MAX_CHARS);
}

function browser() {
  const ua = globalThis.navigator?.userAgent ?? "";
  for (const [re, label] of [
    [/Firefox\/(\d+)/, "Firefox"],
    [/Edg\/(\d+)/, "Edge"],
    [/Chrome\/(\d+)/, "Chrome"],
    [/Version\/(\d+).*Safari/, "Safari"],
  ]) {
    const m = re.exec(ua);
    if (m) return `${label} ${m[1]}`;
  }
  return "a browser";
}

let installed = false;
let recorded = false;

/** Records the first unhandled error of this page in `storage` (one report, the newest page wins). */
export function install({ build, storage = globalThis.localStorage, target = globalThis } = {}) {
  if (installed) return;
  installed = true;
  const origin = globalThis.location?.origin ?? "";
  // True when `error` is a crash (whether or not storage took the report).
  const record = (error, kind) => {
    let text = null;
    try {
      text = reportText(error, { build, origin, kind });
    } catch {
      // never a second error from here
    }
    if (!text) return false;
    if (recorded) return true;
    recorded = true;
    try {
      storage.setItem(KEY, text);
    } catch {
      // A full or blocked storage: no report.
    }
    return true;
  };
  target.addEventListener?.("error", (e) => {
    // Cross-origin "Script error." and the ResizeObserver notice come without an error object.
    if (e?.error) record(e.error, "error");
  });
  target.addEventListener?.("unhandledrejection", (e) => record(e?.reason, "rejection"));
  return record;
}

export function pending(storage = globalThis.localStorage) {
  try {
    const t = storage.getItem(KEY);
    return t && t.trim() ? t : null;
  } catch {
    return null;
  }
}

export function dismiss(storage = globalThis.localStorage) {
  try {
    storage.removeItem(KEY);
  } catch {
    // nothing stored
  }
}
