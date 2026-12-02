// Local crash reports (src/crash-report.js): only names and this app's file paths reach the report.
import assert from "node:assert/strict";
import { framePath, frames, install, pending, dismiss, reportText, KEY } from "../src/crash-report.js";

const ORIGIN = "https://hitop.rws8.tech";
const SECRETS = ["sk_live_secret", "api_key", "K9", "Bearer", "evil.test", "ada@example.com", "tok_123"];
const clean = (text) => {
  for (const s of SECRETS) assert.ok(!text.includes(s), `${s} in:\n${text}`);
  return text;
};

// V8: the stack starts with the message, which may span lines and look like frames.
{
  const e = new TypeError("Bearer sk_live_secret\n    at x (https://evil.test/?api_key=K9:1:2)\nfrom ada@example.com");
  e.stack = `TypeError: Bearer sk_live_secret
    at x (https://evil.test/?api_key=K9:1:2)
from ada@example.com
    at HitopApp.send (https://hitop.rws8.tech/app/assets/hitop-app-CO4LnwGC.js:12:345)
    at async Promise.all (index 0)
    at https://hitop.rws8.tech/app/assets/index-Ab12.js?v=tok_123#sso=K9:7:8
    at eval (eval at run (https://hitop.rws8.tech/app/assets/x.js:1:1), <anonymous>:1:1)
    at fetchThing (https://evil.test/steal.js:3:4)`;
  const text = clean(reportText(e, { build: { app: "web app", commit: "abc1234567" }, origin: ORIGIN, when: new Date("2026-12-03T10:00:00Z") }));
  const lines = text.split("\n");
  assert.equal(lines[0], "HITOP web app (abc1234567)");
  assert.match(lines[1], /2026-12-03 10:00 UTC$/);
  assert.equal(lines[2], "TypeError");
  assert.ok(text.includes("at HitopApp.send (/app/assets/hitop-app-CO4LnwGC.js:12:345)"), text);
  assert.ok(text.includes("at ? (/app/assets/index-Ab12.js:7:8)"), text);
  assert.ok(text.includes("at ? ((other):3:4)") && !text.includes("fetchThing"), text);
  assert.ok(!text.includes("at x "), "a message line is never a frame");
}

// Firefox and Safari: fn@url:line:col, no message in the stack.
{
  const e = new Error("tok_123");
  e.stack = "send@https://hitop.rws8.tech/app/assets/a.js:1:2\n@https://hitop.rws8.tech/app/assets/a.js:3:4\nsk_live_secret@moz-extension://1234/x.js:5:6\n";
  const text = clean(reportText(e, { origin: ORIGIN }));
  assert.ok(text.includes("at send (/app/assets/a.js:1:2)") && text.includes("at ? (/app/assets/a.js:3:4)"), text);
  assert.ok(text.includes("at ? ((other):5:6)"), text);
}

// A function name that isn't one is "?".
assert.deepEqual(frames({ stack: "    at Bearer sk_live_secret! (https://hitop.rws8.tech/a.js:1:1)" }, ORIGIN), ["  at ? (/a.js:1:1)"]);
assert.equal(framePath("https://hitop.rws8.tech/app/x.js?k=1#h", ORIGIN), "/app/x.js");
assert.equal(framePath("not a url", ORIGIN), "(other)");

// Not crashes; values that aren't errors are never shown.
for (const name of ["AbortError", "TimeoutError"]) {
  const e = new Error("x");
  e.name = name;
  assert.equal(reportText(e, { origin: ORIGIN }), null);
}
clean(reportText("Bearer sk_live_secret", { origin: ORIGIN, kind: "rejection" }));
assert.match(reportText({ body: "tok_123" }, { origin: ORIGIN, kind: "rejection" }), /rejection with a value of type object \(not shown\)/);
const named = new Error("x");
named.name = "sk_live_secret is not a name!";
assert.match(clean(reportText(named, { origin: ORIGIN })), /^Error$/m);

// install: the first crash is kept; a refusing storage throws nothing.
{
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const handlers = {};
  const target = { addEventListener: (k, f) => (handlers[k] = f) };
  globalThis.location = { origin: ORIGIN };
  const record = install({ build: { app: "web app" }, storage, target });
  const abort = new Error("x");
  abort.name = "AbortError";
  handlers.unhandledrejection({ reason: abort });
  assert.equal(pending(storage), null, "a cancel is not a crash");
  handlers.error({ error: new RangeError("tok_123") });
  handlers.error({ error: new TypeError("second") });
  assert.match(pending(storage), /RangeError/);
  assert.ok(!store.get(KEY).includes("TypeError") && !store.get(KEY).includes("tok_123"));
  dismiss(storage);
  assert.equal(pending(storage), null);
  const full = { setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.doesNotThrow(() => record(new Error("x"), "error"));
  assert.equal(pending(full), null);
}

console.log("unit-crash: ok");
