// The desktop app (Tauri): the web app runs in the app's window, and Rust
// does the rest through `invoke` (desktop/src-tauri/src/commands.rs):
// requests (reqwest: no CORS, no proxy), scripts (boa, as in the CLI),
// storage in hitop-core's files (collections.json, history.json,
// contexts.json, environments.json, shared with the CLI and the old React
// desktop), secret values in the OS keychain, and collection folders on
// disk. Open tabs stay in the window's localStorage.
import storageService from "../../../shared/services/storageService.js";
import { localSaves } from "./local-storage.js";
import { historyFromRust, historyToRust } from "./history.js";
import { askOnce, settingsSections } from "./tauri-settings.js";
import { desktopUpdates } from "./tauri-updater.js";
import { gitApi, gitPages } from "./tauri-git.js";
import { openResponseStore } from "./response-store.js";

// What @tauri-apps/api's invoke() calls; the e2e tests put a mock here.
const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);

const FOLDERS_KEY = "hitop_folders";
const COOKIES_KEY = "hitop_cookies";
const GLOBAL = "global";

const account = (workspace, env, name) => `${workspace}/${env}/${name}`;

/** Read only Headers lookalike over the response's header pairs. */
class NativeHeaders {
  constructor(pairs) {
    this.pairs = pairs;
    this.map = new Map();
    for (const [name, value] of pairs) {
      const key = name.toLowerCase();
      this.map.set(key, this.map.has(key) ? `${this.map.get(key)}${key === "set-cookie" ? "\n" : ", "}${value}` : value);
    }
  }
  get(name) {
    return this.map.get(name.toLowerCase()) ?? null;
  }
  has(name) {
    return this.map.has(name.toLowerCase());
  }
  forEach(fn) {
    this.map.forEach((v, k) => fn(v, k, this));
  }
}

const toBase64 = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const fromBase64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const headerPairs = (headers) => (Array.isArray(headers) ? headers.map((h) => [h.name, h.value]) : Object.entries(headers || {}));

// Ids for send_cancel.
let sendIds = 0;

// The request goes out as the proxy's envelope, so both look the same to
// the app (and to the tests). options.signal cancels it (`send_cancel`: Rust
// answers at once and drops the response); options.timeoutMs is hitop-core's
// time limit.
async function send(url, options = {}) {
  const { signal } = options;
  if (signal?.aborted) throw signal.reason;
  const binary = options.body instanceof Uint8Array;
  const id = ++sendIds;
  const call = invoke("send_request", {
    args: {
      method: options.method || "GET",
      url,
      headers: headerPairs(options.headers),
      body: binary ? toBase64(options.body) : (options.body ?? null),
      ...(binary ? { bodyEncoding: "base64" } : {}),
      // hitop-core's cookie jar (shared with `hitop send`) sends and keeps cookies.
      cookies: Boolean(options.cookies),
      ...(signal ? { id } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      // HITOP Cloud: never through the person's proxy or certificate authorities.
      ...(options.plain ? { plain: true } : {}),
      ...(options.followRedirects === false ? { followRedirects: false } : {}),
    },
    // Rust answers an error as a plain string: an Error, so the response pane can say it (UX2).
  }).catch((e) => {
    throw e instanceof Error ? e : new Error(String(e));
  });
  const r = !signal
    ? await call
    : await new Promise((resolve, reject) => {
        const stop = () => {
          invoke("send_cancel", { id }).catch(() => {});
          reject(signal.reason);
        };
        signal.addEventListener("abort", stop, { once: true });
        call.then(
          (v) => (signal.removeEventListener("abort", stop), resolve(v)),
          (e) => (signal.removeEventListener("abort", stop), reject(e)),
        );
      });
  const text = r.bodyEncoding === "base64" ? new TextDecoder().decode(fromBase64(r.body)) : r.body;
  return {
    status: r.status,
    statusText: r.statusText,
    ok: r.status >= 200 && r.status < 300,
    url: r.url,
    headers: new NativeHeaders(r.headers),
    timeMs: r.timeMs,
    // DNS, connect, waiting, download (hitop-core timing.rs).
    timings: r.timings,
    // "HTTP/1.1", "HTTP/2", "HTTP/3" (reqwest's response version); absent when unknown.
    httpVersion: r.httpVersion,
    // The redirects followed on the way (hitop-core redirects.rs), as the web proxy gives them.
    redirects: r.redirects ?? [],
    // The jar after this response (when the request used it).
    cookies: r.cookies,
    text: async () => text,
    json: async () => JSON.parse(text),
    // The body's bytes (UX2: images, PDFs and other binary bodies).
    arrayBuffer: async () => (r.bodyEncoding === "base64" ? fromBase64(r.body) : new TextEncoder().encode(text)).buffer,
  };
}

// --- secrets ------------------------------------------------------------------------

// Writes the values that changed since `known` (account → value) and
// deletes the ones that are gone. Returns the new known map.
async function syncSecrets(known, wanted, onError) {
  for (const [acc, value] of Object.entries(wanted)) {
    if (known[acc] === value) continue;
    try {
      await invoke("secret_set", { account: acc, value });
      known[acc] = value;
    } catch (e) {
      onError(`Couldn't keep a secret in the system keychain: ${e}`);
    }
  }
  for (const acc of Object.keys(known)) {
    if (acc in wanted) continue;
    try {
      await invoke("secret_delete", { account: acc });
    } catch {
      // already gone
    }
    delete known[acc];
  }
  return known;
}

async function loadSecretValues(accounts, onFail) {
  const out = {};
  for (const acc of accounts) {
    try {
      const v = await invoke("secret_get", { account: acc });
      if (v != null) out[acc] = v;
    } catch {
      // no keychain: the value stays empty here (and isn't emptied in HITOP Cloud)
      onFail?.();
    }
  }
  return out;
}

// --- the adapter ---------------------------------------------------------------------

// A WebSocket request through Rust (ws_connect in commands.rs): handshake
// headers and auth reach the server. Events come on a Tauri channel: the
// callback gets { message, index } in any order (or { end, index }), so they
// are put back in order, and held until ws_connect has answered.
function rustWebSocket(url, { headers = [], protocols = [] } = {}, h) {
  const internals = window.__TAURI_INTERNALS__;
  let id = null;
  let wantClose = false;
  let next = 0;
  const early = new Map();
  const queued = [];
  const deliver = (e) => {
    if (e.type === "message") h.onMessage(e.binary ? { bytes: fromBase64(e.data) } : { text: e.data });
    else if (e.type === "error") {
      h.onError(e.message);
      h.onClose({ code: null, reason: "" });
    } else if (e.type === "closed") h.onClose({ code: e.code ?? null, reason: e.reason || "" });
  };
  const handle = (e) => (id === null ? queued.push(e) : deliver(e));
  const callback = internals.transformCallback((payload) => {
    if (!payload) return;
    if ("end" in payload) return internals.unregisterCallback?.(callback);
    early.set(payload.index, payload.message);
    while (early.has(next)) {
      const m = early.get(next);
      early.delete(next);
      next += 1;
      handle(m);
    }
  });
  invoke("ws_connect", { args: { url, headers: headerPairs(headers), protocols }, onEvent: `__CHANNEL__:${callback}` }).then(
    (opened) => {
      id = opened.id;
      h.onOpen({ protocol: opened.protocol });
      queued.splice(0).forEach(deliver);
      if (wantClose) invoke("ws_close", { id });
    },
    (e) => {
      h.onError(String(e));
      h.onClose({ code: null, reason: "" });
    },
  );
  return {
    send: (text) => {
      if (id === null) throw new Error("not connected yet");
      invoke("ws_send", { id, data: text }).catch((e) => h.onError(String(e)));
    },
    close: () => {
      wantClose = true;
      if (id !== null) invoke("ws_close", { id });
    },
  };
}

// Plugins through Rust (desktop/src-tauri/src/plugins.rs): the CLI's store in
// <config>/hitop/plugins/ (so a plugin installed with `hitop plugin install` is here
// too), each call in a sandboxed child process of the app (5 s, no environment).
// Rust answers a refusal as a string; the Settings page and the store read `.message`.
const pluginInvoke = (cmd, args) =>
  invoke(cmd, args).catch((e) => {
    throw e instanceof Error ? e : new Error(String(e));
  });
export const rustPlugins = {
  where: "on this computer, shared with the hitop CLI",
  list: () => pluginInvoke("plugins_list"),
  async install(source, { force = false } = {}) {
    const r = await pluginInvoke("plugin_install", { source, force });
    if (r.exists) {
      const { exists: old, manifest } = r;
      const e = new Error(`A plugin named '${old.name}' is installed already (version ${old.version}, hooks: ${old.hooks.join(", ")}); this file is version ${manifest.version} (hooks: ${manifest.hooks.join(", ")})`);
      throw Object.assign(e, { installed: old, manifest });
    }
    return r.installed;
  },
  async remove(name) {
    await pluginInvoke("plugin_remove", { name });
  },
  call: (name, hook, args) => pluginInvoke("plugin_call", { name, hook, args }),
};

// gRPC through Rust (grpc_* in commands.rs). A call's events come on a
// Tauri channel as { message, index } (or { end, index }), put back in
// order as for WebSocket; the last one is the status.
const rustGrpc = {
  list: (server) => invoke("grpc_list", { args: server }),
  describe: (server, symbol) => invoke("grpc_describe", { args: server, symbol }),
  call(args, h) {
    const internals = window.__TAURI_INTERNALS__;
    let id = null;
    let cancelled = false;
    let next = 0;
    const early = new Map();
    const deliver = (e) => {
      if (cancelled) return;
      if (e.type === "headers") h.onHeaders(e.metadata || []);
      else if (e.type === "message") h.onMessage(e.data);
      else if (e.type === "status") h.onStatus(e);
    };
    const callback = internals.transformCallback((payload) => {
      if (!payload) return;
      if ("end" in payload) return internals.unregisterCallback?.(callback);
      early.set(payload.index, payload.message);
      while (early.has(next)) {
        const m = early.get(next);
        early.delete(next);
        next += 1;
        deliver(m);
      }
    });
    invoke("grpc_call", { args, onEvent: `__CHANNEL__:${callback}` }).then(
      (started) => {
        id = started.id;
        if (cancelled) invoke("grpc_cancel", { id });
        else if (args.open) h.onOpen?.();
      },
      (e) => !cancelled && h.onError(String(e)),
    );
    return {
      cancel: () => {
        cancelled = true;
        if (id !== null) invoke("grpc_cancel", { id });
      },
      send: (message) => invoke("grpc_send", { id, message }),
      finish: () => invoke("grpc_finish", { id }),
    };
  },
};

// An event stream through Rust (send_stream in commands.rs), its pieces on a Tauri channel in order;
// the same answer as the web adapter's `stream`.
async function stream(url, options = {}, onText = () => {}) {
  const { signal } = options;
  if (signal?.aborted) throw signal.reason;
  const started = performance.now();
  const id = ++sendIds;
  const binary = options.body instanceof Uint8Array;
  let text = "";
  let head = null;
  let stopped = false;
  await new Promise((resolve, reject) => {
    const stop = () => {
      stopped = true;
      invoke("stop", { id }).catch(() => {});
      if (head) resolve();
      else reject(signal.reason);
    };
    const on = (e) => {
      if (stopped) return;
      if (e.type === "head") head = e;
      else if (e.type === "chunk") {
        text += e.text;
        onText(e.text);
      } else {
        signal?.removeEventListener("abort", stop);
        if (e.type === "error" && !head) reject(new Error(e.message));
        else resolve();
      }
    };
    signal?.addEventListener("abort", stop, { once: true });
    const waiting = new Map();
    let next = 0;
    const callback = window.__TAURI_INTERNALS__.transformCallback((raw) => {
      if (!("message" in raw)) return;
      waiting.set(raw.index, raw.message);
      for (; waiting.has(next); next++) {
        const m = waiting.get(next);
        waiting.delete(next);
        on(m);
      }
    });
    invoke("send_stream", {
      args: { method: options.method || "GET", url, headers: headerPairs(options.headers), body: binary ? toBase64(options.body) : (options.body ?? null), ...(binary ? { bodyEncoding: "base64" } : {}), cookies: Boolean(options.cookies), id, ...(options.followRedirects === false ? { followRedirects: false } : {}) },
      onEvent: `__CHANNEL__:${callback}`,
    }).catch((e) => {
      signal?.removeEventListener("abort", stop);
      reject(e instanceof Error ? e : new Error(String(e)));
    });
  });
  const lower = new Map(head.headers.map(([k, v]) => [k.toLowerCase(), v]));
  return { status: head.status, statusText: head.statusText, ok: head.status >= 200 && head.status < 300, url: head.url, headers: { get: (k) => lower.get(k.toLowerCase()) ?? null, forEach: (fn) => head.headers.forEach(([k, v]) => fn(v, k)), pairs: head.headers }, text: async () => text, timeMs: Math.round(performance.now() - started), stopped };
}

// OAuth 2.0's sign-in page in the system browser (oauth_sign_in in commands.rs).
async function oauthSignIn(auth, signal) {
  const id = ++sendIds;
  const stop = () => invoke("stop", { id }).catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  try {
    return await invoke("oauth_sign_in", { args: { id, auth } });
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

export function createPlatform() {
  const cache = { collections: null, history: [], contexts: {}, environments: { environments: [], activeEnvironmentId: null }, cookies: [], globals: { variables: {}, secrets: [] } };
  // Secret globals' values, in the keychain as global/global/<name> (`hitop secret set --globals`).
  let knownGlobalSecrets = {};
  const last = {};
  let knownSecrets = {};
  let report = (message) => console.error(message);
  // Collections that live in a folder are kept out of collections.json.
  let folderIds = new Set();

  // Writes when the JSON changed; storage errors are reported once each.
  // `pending` lets an update wait for them before its installer may quit the app.
  const pending = new Set();
  const write = (kind, cmd, args) => {
    const json = JSON.stringify(args);
    if (last[kind] === json) return;
    last[kind] = json;
    const call = invoke(cmd, args)
      .catch((e) => {
        last[kind] = null;
        report(`Couldn't save ${kind}: ${e}`);
      })
      .finally(() => pending.delete(call));
    pending.add(call);
  };

  const telemetry = {
    status: () => invoke("telemetry_status"),
    set: (enabled) => invoke("telemetry_set", { enabled }),
  };
  // Secret manager settings (Settings page): values for VAULT_ADDR and
  // friends, secrets in the keychain; Rust passes them to the resolver only.
  const managers = {
    load: () => invoke("secret_manager_settings"),
    save: (settings, secrets) => invoke("secret_manager_settings_set", { settings, secrets }),
  };
  const network = {
    load: () => invoke("network_settings"),
    save: (settings) => invoke("network_settings_set", { settings }),
  };
  const platform = {
    name: "tauri",
    // ST1: set by init() from Rust's `build_info`; true until then (no purchase links by default).
    storeBuild: true,
    onError(fn) {
      report = fn;
    },
    setFolderCollections(ids) {
      folderIds = new Set(ids);
    },
    async init() {
      const damaged = (what, empty) => {
        platform.storage.damaged.add(what);
        return empty;
      };
      const [collections, history, contexts, envs, cookies] = await Promise.all([
        // An error is a file that can't be read (hitop-core keeps it): not an empty library.
        invoke("load_collections").catch(() => damaged("collections", null)),
        invoke("load_history").catch(() => []),
        invoke("load_contexts").catch(() => ({})),
        invoke("load_environments").catch(() => damaged("environments", { active: null, environments: [] })),
        invoke("cookies_load").catch(() => []),
      ]);
      // Large response bodies across reloads: the window's IndexedDB, as on the web.
      platform.responses = await openResponseStore();
      const globals = await invoke("load_globals").catch(() => damaged("globals", null));
      const gNames = Array.isArray(globals?.secrets) ? globals.secrets : [];
      knownGlobalSecrets = await loadSecretValues(gNames.map((n) => account(GLOBAL, GLOBAL, n)), () => damaged("globals"));
      cache.globals = {
        variables: { ...(globals?.variables ?? {}), ...Object.fromEntries(gNames.map((n) => [n, knownGlobalSecrets[account(GLOBAL, GLOBAL, n)] ?? ""])) },
        secrets: gNames,
      };
      cache.cookies = Array.isArray(cookies) ? cookies : [];
      // Before the Rust jar, the desktop kept cookies in the window's
      // localStorage (as the web app does): move them over once.
      if (!cache.cookies.length) {
        try {
          const old = JSON.parse(localStorage.getItem(COOKIES_KEY) || "[]");
          if (Array.isArray(old) && old.length) {
            await invoke("cookies_save", { cookies: old });
            cache.cookies = old;
          }
          localStorage.removeItem(COOKIES_KEY);
        } catch {
          // nothing stored, or not readable: start empty
        }
      }
      // ST1: a store build (Mac App Store, Microsoft Store: Rust without the `github` feature) shows no
      // purchase call to action. Fails closed: a binary that can't say counts as a store build.
      const build = await invoke("build_info").catch(() => null);
      platform.storeBuild = build?.store !== false;
      // The Settings page: secret managers, and the usage ping where the build has it (not the Mac App Store one).
      // Self-update, in the GitHub Release builds only (null elsewhere): Settings → Updates and the bar.
      const updates = await desktopUpdates(invoke);
      const settings = await settingsSections(telemetry, managers, updates, network);
      // The Git panel for collection folders; the desktop's sections of the Settings page.
      platform.pages = gitPages(platform.git);
      platform.settingsSections = settings.sections;
      platform.onStart = (app) => {
        askOnce(telemetry, settings.status);
        updates?.start(app, () => Promise.all([...pending]));
      };
      cache.collections = collections?.length ? collections : null;
      cache.history = historyFromRust(history);
      cache.contexts = contexts && typeof contexts === "object" ? contexts : {};
      const environments = envs?.environments ?? [];
      const accounts = environments.flatMap((e) => (e.secrets || []).map((n) => account(GLOBAL, e.name, n)));
      knownSecrets = await loadSecretValues(accounts, () => damaged("environments"));
      cache.environments = {
        environments: environments.map((e) => ({
          ...e,
          variables: { ...e.variables, ...Object.fromEntries((e.secrets || []).map((n) => [n, knownSecrets[account(GLOBAL, e.name, n)] ?? e.variables?.[n] ?? ""])) },
        })),
        activeEnvironmentId: envs?.active ?? null,
      };
    },
    storage: {
      damaged: new Set(),
      loadCollections: () => cache.collections,
      saveCollections: (collections) => write("collections", "save_collections", { collections: collections.filter((c) => !folderIds.has(c.id)) }),
      loadTabs: storageService.loadTabs,
      saveTabs: localSaves.saveTabs,
      loadCurrentTab: storageService.loadCurrentTab,
      saveCurrentTab: localSaves.saveCurrentTab,
      loadHistory: () => cache.history,
      saveHistory: (history) => write("history", "save_history", { history: historyToRust(history) }),
      loadContexts: () => cache.contexts,
      saveContexts: (contexts) => write("contexts", "save_contexts", { contexts }),
      loadEnvironments: () => cache.environments,
      loadGlobals: () => cache.globals,
      // Secret values to the keychain, the rest to globals.json, as `hitop globals` keeps them.
      saveGlobals(globals) {
        const names = globals.secrets || [];
        const wanted = {};
        for (const n of names) if (globals.variables?.[n]) wanted[account(GLOBAL, GLOBAL, n)] = globals.variables[n];
        const variables = Object.fromEntries(Object.entries(globals.variables || {}).filter(([k]) => !names.includes(k)));
        write("globals", "save_globals", { globals: { id: "globals", name: "globals", variables, ...(names.length ? { secrets: names } : {}) } });
        const json = JSON.stringify(wanted);
        if (last.globalSecrets !== json) {
          last.globalSecrets = json;
          syncSecrets(knownGlobalSecrets, wanted, report);
        }
      },
      // Secret values go to the keychain (account global/<env>/<name>), the
      // rest to environments.json, as `hitop secret set` does.
      saveEnvironments(environments, activeId) {
        const wanted = {};
        const stored = environments.map((e) => {
          const names = e.secrets || [];
          for (const n of names) if (e.variables?.[n]) wanted[account(GLOBAL, e.name, n)] = e.variables[n];
          return { ...e, variables: Object.fromEntries(Object.entries(e.variables || {}).filter(([k]) => !names.includes(k))) };
        });
        write("environments", "save_environments", { environments: { active: activeId ?? null, environments: stored } });
        const json = JSON.stringify(wanted);
        if (last.secrets !== json) {
          last.secrets = json;
          syncSecrets(knownSecrets, wanted, report);
        }
      },
    },
    send,
    stream,
    oauthSignIn,
    // Rust's client sends handshake headers and auth.
    websocketHeaders: true,
    websocket: rustWebSocket,
    // gRPC calls (unary and streaming) through hitop-core.
    grpc: rustGrpc,
    // Git for collection folders (hitop-git over libgit2).
    git: gitApi(invoke),
    // ${secret:vault|aws|azure|op:...} references, resolved by hitop-core in Rust.
    // Rust's error is a string: one line per reference that failed.
    // Local crash reports (crash-report.js): a Rust panic's report from the app's data folder.
    nativeCrashReport: {
      pending: () => invoke("crash_report_pending").catch(() => null),
      dismiss: () => invoke("crash_report_dismiss").catch(() => {}),
    },
    resolveSecretRefs: (refs) =>
      invoke("secret_refs_resolve", { refs }).catch((e) => {
        throw new Error(String(e));
      }),
    // The Rust jar handles cookies (send passes options.cookies on), so the
    // page adds no Cookie header itself.
    managesCookies: () => false,
    cookies: {
      load: () => cache.cookies,
      save: (cookies) => write("cookies", "cookies_save", { cookies }),
    },
    cookiesNote: "Applies to every request. The desktop app keeps cookies in hitop's settings folder, in the same jar as the CLI's hitop send (see hitop cookies ls).",
    usesProxy: () => false,
    scripts: {
      async pre({ script, url, method, headers, body, variables, context, globals }) {
        const r = await invoke("run_pre_script", { args: { script, url, method, headers: headers.filter((h) => h.name).map((h) => [h.name, h.value]), body: body || "", variables, context, globals: globals || {} } });
        return { url: r.url, headers: r.headers.map(([name, value]) => ({ name, value })), body: r.body, contextUpdates: r.context_updates || {}, variables: r.variables || {}, globals: r.globals || {}, logs: r.logs || [] };
      },
      async post({ script, text, headers, status, durationMs, sent, variables, context, globals }) {
        // pm.request: the request as sent (a multipart body with files is bytes: left out).
        const request = sent && { url: sent.url ?? "", method: sent.method ?? "", headers: (sent.headers ?? []).filter((h) => h.name).map((h) => [h.name, h.value]), body: typeof sent.body === "string" ? sent.body : "" };
        const r = await invoke("run_post_script", { args: { script, response_body: text, response_headers: headers, status_code: status, duration_ms: Math.round(durationMs || 0), variables, context, request, globals: globals || {} } });
        // A script that threw: its tests and console lines before it, and why it stopped.
        return { tests: r.tests || [], contextUpdates: r.context_updates || {}, variables: r.variables || {}, globals: r.globals || {}, logs: r.logs || [], error: r.error ?? null };
      },
    },
    folders: {
      async pick() {
        return (await invoke("plugin:dialog|open", { options: { directory: true, multiple: false, title: "Choose a collection folder" } })) ?? null;
      },
      read: (path) => invoke("read_folder", { path }),
      // Without `globals` the folder's globals.yaml is left as it is.
      write: (path, folder) => invoke("write_folder", { path, collection: folder.collection, environments: folder.environments, ...(folder.globals ? { globals: folder.globals } : {}) }),
      label: (path) => String(path).split(/[\\/]/).filter(Boolean).pop() ?? String(path),
      async restore() {
        try {
          return (JSON.parse(localStorage.getItem(FOLDERS_KEY) || "[]") || []).map((f) => ({ collectionId: f.collectionId, ref: f.path, connected: true }));
        } catch {
          return [];
        }
      },
      reconnect: async () => true,
      remember(collectionId, path) {
        const list = (() => {
          try {
            return JSON.parse(localStorage.getItem(FOLDERS_KEY) || "[]");
          } catch {
            return [];
          }
        })().filter((f) => f.collectionId !== collectionId && f.path !== path);
        localStorage.setItem(FOLDERS_KEY, JSON.stringify([...list, { collectionId, path }]));
      },
      forget(collectionId) {
        try {
          const list = JSON.parse(localStorage.getItem(FOLDERS_KEY) || "[]");
          // The Mac App Store build's saved folder access goes with it.
          for (const f of list.filter((f) => f.collectionId === collectionId)) invoke("folder_forget", { path: f.path }).catch(() => {});
          localStorage.setItem(FOLDERS_KEY, JSON.stringify(list.filter((f) => f.collectionId !== collectionId)));
        } catch {
          // nothing stored
        }
      },
    },
    // Folder environments' secret values: in the keychain under the
    // folder's workspace id, where the CLI looks for them.
    folderSecrets: {
      load: loadSecretValues,
      save(values) {
        for (const [acc, value] of Object.entries(values)) {
          (value === null ? invoke("secret_delete", { account: acc }) : invoke("secret_set", { account: acc, value })).catch((e) => report(`Couldn't keep a secret in the system keychain: ${e}`));
        }
      },
    },
    async saveFile(name, data, type = "application/json") {
      const extension = name.split(".").pop();
      const path = await invoke("plugin:dialog|save", { options: { defaultPath: name, filters: [{ name: type.includes("zip") ? "Zip archive" : "JSON", extensions: [extension] }] } });
      if (!path) return false;
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      await invoke("write_file", { path, data: toBase64(bytes) });
      return true;
    },
    secretsNote: "Secret values are kept in your system keychain. They are masked here and in history, and never written to exports or collection files: those keep only their names.",
  };
  return platform;
}
