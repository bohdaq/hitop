// One request tab: method, URL, send; headers, body and scripts; the response.
import { LitElement, html, nothing } from "lit";
import { guard } from "lit/directives/guard.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import hljs from "highlight.js/lib/core";
import json from "highlight.js/lib/languages/json";
import xml from "highlight.js/lib/languages/xml";
import { getStatusText } from "../../../shared/services/httpService.js";
import { usesProxy } from "../../../shared/services/transportService.js";
import { interpolateVariables } from "../../../shared/services/variableInterpolation.js";
import { icon } from "../icons.js";
import { platform } from "../platform/index.js";
import { syncClient } from "./sync-view.js";
import { commentsPanel } from "./comments-view.js";
import { AUTH_TYPES, asksForEvents, emptyAuth, parseQuery, withQuery } from "../features.js";
import { BODY_METHODS, METHODS, inheritDefaults, inheritedAuth, pathVariableNames } from "../store.js";
import "./code-editor.js";
import "@lit-material/timing-waterfall";
import "@lit-material/popover";
import { compareDialog } from "./tools-dialogs.js";
import { storageOf } from "../git.js";
import { loadRequestHistory } from "./history-dialog.js";
import { SAVE_KEYS, SEND_KEYS } from "../shortcuts.js";
import { bodyKind, checkJson } from "../request-facts.js";
import { SPLIT, clampSplit, layoutFor, loadLayout, saveLayout, splitAt, splitForKey } from "../split.js";
import { socketHeaders, socketLine, socketLog, socketMessages } from "./websocket-view.js";
import { grpcLine, grpcLog, grpcMessage, grpcMetadataNote, grpcSchema } from "./grpc-view.js";
import { errorCard } from "./error-card.js";
import { bodyView, fromBase64, hexDump } from "../binary.js";
import { jsonPath } from "../json-path.js";
import { formatBody } from "../format-body.js";
import { responseCookies, rowsToText, textToRows } from "../rows.js";

hljs.registerLanguage("json", json);
hljs.registerLanguage("xml", xml);

const PRE_HELP = `// Runs before the request. Available:
// url, method, headers, body, variables, context
// setHeader(name, value), setUrl(url), setBody(body)
// setContext(key, value), getContext(key), getVariable(key)
//
// Example: send the token a previous request saved
// setHeader('Authorization', 'Bearer ' + getContext('authToken'));`;

const POST_HELP = `// Runs after the response. Available:
// response (parsed JSON or text), responseText, responseHeaders,
// statusCode, variables, context
// getResponseValue('path.to.value'), getResponseHeader(name)
// setContext(key, value), getContext(key), getVariable(key)
//
// Example: keep a token for the next request
// setContext('authToken', getResponseValue('data.token'));
//
// console.log(...) prints to the response's Console tab.
//
// Checks, shown under Tests and in collection runs (pm.test / pm.expect work too):
// assert.status(200), assert.bodyContains('id'),
// assert.header('content-type', 'json'), assert.responseTime(500),
// assert.equal(getResponseValue('user.id'), 42), assert.ok(statusCode < 300)`;

// UX2: snippets the script editors offer (pm.* works too, through the Postman shim).
// The same API as the sample collection's scripts (pm.*, as in Postman), so what a snippet adds
// reads like what is already there, and a failure says what was expected.
const PRE_SNIPPETS = [
  ["Header from a saved value", "pm.request.headers.upsert({ key: 'Authorization', value: 'Bearer ' + pm.collectionVariables.get('authToken') });"],
  ["Timestamp header", "pm.request.headers.upsert({ key: 'X-Request-Time', value: new Date().toISOString() });"],
  ["Log the request", "console.log(pm.request.method, pm.request.url.toString());"],
];
const POST_SNIPPETS = [
  ["Status is 200", "pm.test('status is 200', () => pm.response.to.have.status(200));"],
  ["Body has an id", "pm.test('body has an id', () => pm.expect(pm.response.json().id).to.exist);"],
  ["Faster than 500 ms", "pm.test('faster than 500 ms', () => pm.expect(pm.response.responseTime).to.be.below(500));"],
  ["Save a value for later", "pm.collectionVariables.set('authToken', pm.response.json().token);"],
  ["Log the body", "console.log(pm.response.json());"],
];

const scriptHelp = (text) => html`<details class="script-help"><summary>What a script can use</summary><pre>${text}</pre></details>`;

// Editor sections, in tab order.
const PARAMS = 0, AUTH = 1, HEADERS = 2, BODY = 3, PRE = 4, POST = 5, SETTINGS = 6;

function highlighted(text, type) {
  const lang = type === "json" ? "json" : type === "html" || type === "xml" ? "xml" : null;
  if (!lang || text.length > 500_000) return null;
  try {
    return hljs.highlight(text, { language: lang }).value;
  } catch {
    return null;
  }
}

// The text split around every case-insensitive match of `query`: odd parts
// are the matches. At most 2,000 are marked.
const MAX_MARKS = 2000;
function findMarks(text, query) {
  const parts = [];
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  let from = 0;
  let count = 0;
  for (let at = hay.indexOf(needle); at !== -1 && count < MAX_MARKS; at = hay.indexOf(needle, at + needle.length)) {
    parts.push(text.slice(from, at), text.slice(at, at + needle.length));
    from = at + needle.length;
    count++;
  }
  parts.push(text.slice(from));
  return { parts, count, capped: count === MAX_MARKS && hay.indexOf(needle, from) !== -1 };
}

// UX2: an event's data: JSON as one line (opens to the formatted text), anything else as sent.
function eventData(data) {
  const text = String(data ?? "");
  let value;
  try {
    value = /^\s*[[{]/.test(text) ? JSON.parse(text) : undefined;
  } catch {
    value = undefined;
  }
  if (value === undefined) return html`<pre>${text}</pre>`;
  const line = JSON.stringify(value);
  return html`<details class="sse-json"><summary class="mono">${line.length > 160 ? `${line.slice(0, 160)}…` : line}</summary><pre>${JSON.stringify(value, null, 2)}</pre></details>`;
}

// "1.4 s" while waiting for a response.
const waitText = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;

const size = (n) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const bytes = (text) => {
  const n = new TextEncoder().encode(text).length;
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
};

export const testList = (tests) => html`
  <ul class="tests" aria-label="Checks">
    ${tests.map(
      (x) => html`<li class=${x.pass ? "pass" : "fail"}>
        ${icon(x.pass ? "check-circle" : "warning-circle")}<span class="visually-hidden">${x.pass ? "Passed" : "Failed"}: </span>
        <span class="test-name">${x.name}</span>${x.detail ? html`<span class="test-detail">${x.detail}</span>` : nothing}
      </li>`,
    )}
  </ul>`;

export class HitopRequest extends LitElement {
  static properties = {
    store: { attribute: false },
    version: { attribute: false },
    app: { attribute: false },
    tab: { attribute: false },
    section: { state: true },
    responseSection: { state: true },
    bodyMode: { state: true },
    wrap: { state: true },
    find: { state: true },
    findAt: { state: true },
    filter: { state: true },
    layout: { state: true },
    layoutKind: { state: true },
  };

  constructor() {
    super();
    this.section = 0;
    this.responseSection = 0;
    this.bodyMode = "pretty";
    // UX2: long lines wrap by default (JSON bodies were one wide line).
    this.wrap = true;
    this.find = "";
    this.findAt = 0;
    // A JSONPath that narrows a JSON response ($.items[*].id).
    this.filter = "";
    this.layout = loadLayout();
  }

  // Whether the tab's request would go through the HITOP proxy (web: public hosts), with its
  // variables filled in (the sample's "${baseUrl}/posts" is a public API); no URL yet: a public one.
  proxied(t) {
    let url = t.url?.trim() || "https://example.com";
    try {
      url = interpolateVariables(url, this.store.variables(t.loadedCollectionId));
      return usesProxy(url);
    } catch {
      return false;
    }
  }

  createRenderRoot() {
    return this;
  }

  update(changed) {
    // A different tab starts on Body when it has one, on Params when it is new (no URL yet) or
    // has a query, else on Headers.
    if (changed.has("tab") && changed.get("tab")?.id !== this.tab?.id) {
      const t = this.tab;
      this.section = t?.kind === "websocket" || t?.kind === "grpc" ? BODY : t?.requestBody && BODY_METHODS.includes(t.method) ? BODY : !t?.url?.trim() || t.url.includes("?") ? PARAMS : HEADERS;
      this.responseSection = 0;
      this.bulk = null;
    } else if (changed.has("tab") && (this.tab?.kind === "grpc" || this.tab?.kind === "websocket") && changed.get("tab")?.kind !== this.tab.kind) {
      // Switched to gRPC or WebSocket: the message (and service, method) or the messages come first.
      this.section = BODY;
    }
    // UX2 (6): Find starts empty on every new response (and another tab's).
    if (changed.has("tab") && changed.get("tab")?.response !== this.tab?.response && this.find) {
      this.find = "";
      this.findAt = 0;
    }
    // The header editor rebuilds its rows whenever `entries` is set, and Lit
    // sets object properties on every render, so the binding is guarded:
    // rows are handed over only when the headers changed outside the editor
    // (another tab, history, a save), never while typing in it.
    const json = JSON.stringify(this.tab?.headers ?? []);
    if (json !== this.headersJson) {
      this.headersJson = json;
      this.headerRows = this.headerEntries();
      this.headerRowsVersion = (this.headerRowsVersion ?? 0) + 1;
    }
    super.update(changed);
  }

  // Adds an empty parameter or form field and focuses its name.
  async addRow(kind) {
    if (kind === "param") this.paramDrafts = [...(this.paramDrafts ?? []), { key: "", value: "" }];
    else this.set({ formFields: [...(this.tab.formFields || []), { id: crypto.randomUUID(), key: "", value: "", type: "text", enabled: true }] });
    this.requestUpdate();
    await this.updateComplete;
    const rows = this.querySelectorAll(kind === "param" ? ".param-row" : ".form-row");
    rows[rows.length - 1]?.querySelector("lit-material-text-field")?.focus();
  }

  // Parameters: rows that are on live in the URL; rows turned off are kept
  // on the tab (disabledParams); new rows stay local until they get a key.
  renderParams() {
    const t = this.tab;
    const on = parseQuery(t.url || "");
    const off = t.disabledParams || [];
    this.paramDrafts ??= [];
    const setOn = (rows, extra = {}) => this.set({ url: withQuery(t.url || "", rows), ...extra });
    const row = (p, kind, i) => {
      const update = (field, value) => {
        if (kind === "on") setOn(on.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
        else if (kind === "off") this.set({ disabledParams: off.map((r, j) => (j === i ? { ...r, [field]: value } : r)) });
        else {
          const draft = { ...this.paramDrafts[i], [field]: value };
          if (draft.key) {
            this.paramDrafts = this.paramDrafts.filter((_, j) => j !== i);
            setOn([...on, draft]);
          } else {
            this.paramDrafts = this.paramDrafts.map((r, j) => (j === i ? draft : r));
            this.requestUpdate();
          }
        }
      };
      const toggle = () => {
        if (kind === "on") setOn(on.filter((_, j) => j !== i), { disabledParams: [...off, p] });
        else if (kind === "off") setOn([...on, p], { disabledParams: off.filter((_, j) => j !== i) });
      };
      const remove = () => {
        if (kind === "on") setOn(on.filter((_, j) => j !== i));
        else if (kind === "off") this.set({ disabledParams: off.filter((_, j) => j !== i) });
        else {
          this.paramDrafts = this.paramDrafts.filter((_, j) => j !== i);
          this.requestUpdate();
        }
      };
      return html`
        <li class=${`param-row ${kind === "off" ? "off" : ""}`}>
          <lit-material-checkbox aria-label=${`Send ${p.key || "this parameter"}`} ?checked=${kind !== "off"} ?disabled=${kind === "draft"} @change=${toggle}></lit-material-checkbox>
          <lit-material-text-field variant="outlined" label="Parameter" .value=${p.key} @input=${(e) => update("key", e.target.value)}></lit-material-text-field>
          <lit-material-text-field variant="outlined" label="Value" .value=${p.value} @input=${(e) => update("value", e.target.value)}></lit-material-text-field>
          <lit-material-icon-button aria-label=${`Remove ${p.key || "parameter"}`} @click=${remove}>${icon("trash")}</lit-material-icon-button>
        </li>`;
    };
    const pathNames = pathVariableNames(t.url);
    const pathRows = t.pathVariables || [];
    const setPath = (key, value) => this.set({ pathVariables: [...pathRows.filter((r) => r.key !== key), { key, value }].filter((r) => pathNames.includes(r.key) || r.value) });
    const pathSection = pathNames.length
      ? html`<h3 class="editor-sub">Path variables</h3>
          <ul class="path-rows">
            ${pathNames.map((name) => html`<li class="path-row">
              <span class="mono path-name">:${name}</span>
              <lit-material-text-field variant="outlined" label=${`Value of ${name}`} .value=${pathRows.find((r) => r.key === name)?.value ?? ""}
                @input=${(e) => setPath(name, e.target.value)}></lit-material-text-field>
            </li>`)}
          </ul>
          <p class="hint">Filled in where <code>:name</code> stands in the path when the request is sent (encoded); \${variables} work.</p>
          <h3 class="editor-sub">Query parameters</h3>`
      : nothing;
    if (this.bulk === "params") {
      const rows = [...on.map((p) => ({ name: p.key, value: p.value })), ...off.map((p) => ({ name: p.key, value: p.value, enabled: false }))];
      return html`${pathSection}${this.bulkEditor(rowsToText(rows), (next) => {
        const live = next.filter((r) => r.enabled).map((r) => ({ key: r.name, value: r.value }));
        const offRows = next.filter((r) => !r.enabled).map((r) => ({ key: r.name, value: r.value }));
        setOn(live, { disabledParams: offRows });
      })}`;
    }
    return html`
      ${pathSection}
      <div class="kv-head" aria-hidden="true"><span></span><span>Parameter</span><span>Value</span><span></span></div>
      <ul class="param-rows">
        ${[
          // One list, drafts right after the live rows: a draft that gets its
          // first character becomes the last live row in the same place, so
          // the field being typed in keeps focus.
          ...on.map((p, i) => row(p, "on", i)),
          ...this.paramDrafts.map((p, i) => row(p, "draft", i)),
          ...off.map((p, i) => row(p, "off", i)),
        ]}
      </ul>
      <div class="row-actions">
        <lit-material-button variant="text" @click=${() => this.addRow("param")}>
          ${icon("plus")} Add parameter
        </lit-material-button>
        <lit-material-button variant="text" @click=${() => ((this.bulk = "params"), this.requestUpdate())}>${icon("text-align-left")} Bulk edit</lit-material-button>
      </div>
      <p class="hint">Kept in sync with the URL; unchecked rows are kept but not sent. Values are sent as typed, so encode special characters yourself or use \${variables}.</p>`;
  }

  // A text area of "name: value" lines in place of a table; Done applies it.
  bulkEditor(text, apply) {
    return html`<div class="bulk-edit">
      <textarea class="bulk-text mono" aria-label="One per line: name: value. Start a line with // to keep it but not send it." spellcheck="false"
        .value=${text}></textarea>
      <p class="hint">One per line as <code>name: value</code>; start a line with <code>//</code> to keep it switched off.</p>
      <lit-material-button variant="filled" @click=${(e) => {
        apply(textToRows(e.target.closest(".bulk-edit").querySelector("textarea").value));
        this.bulk = null;
        this.requestUpdate();
      }}>Done</lit-material-button>
      <lit-material-button variant="text" @click=${() => ((this.bulk = null), this.requestUpdate())}>Cancel</lit-material-button>
    </div>`;
  }

  // The request's own sending options (saved with it as `settings`; the CLI follows them too).
  renderSettings() {
    const t = this.tab;
    const st = t.settings || {};
    const set = (changes) => this.set({ settings: { ...st, ...changes } });
    const appLimit = this.store.settings.timeoutMs;
    const proxied = this.proxied(t);
    return html`<div class="request-settings">
      <label class="setting-row">
        <span><b>Follow redirects</b><span class="hint">Each redirect is shown with the cookies it sets. Off: the redirect itself is the response.</span></span>
        <lit-material-switch aria-label="Follow redirects" ?checked=${st.followRedirects !== false} @change=${(e) => set({ followRedirects: e.target.checked ? undefined : false })}></lit-material-switch>
      </label>
      <label class="setting-row">
        <span><b>Time limit</b><span class="hint">Seconds for this request; empty uses the app's (${appLimit ? `${appLimit / 1000} s` : "none"}, in Settings).${proxied ? " Requests through the HITOP proxy stop after 20 s whatever this says." : ""}</span></span>
        <lit-material-text-field variant="outlined" class="timeout-field" type="number" min="0" label="Seconds" .value=${st.timeoutMs ? String(st.timeoutMs / 1000) : ""}
          @change=${(e) => set({ timeoutMs: Number(e.target.value) > 0 ? Math.round(Number(e.target.value) * 1000) : undefined })}></lit-material-text-field>
      </label>
    </div>`;
  }

  // Body: raw text, multipart form data (with files) or a URL encoded form.
  renderBody() {
    const t = this.tab;
    const mode = t.bodyMode || "raw";
    const fields = t.formFields || [];
    const setFields = (next) => this.set({ formFields: next });
    const looksJson = /^\s*[[{]/.test(t.requestBody || "") || /json/i.test((t.headers || []).find((h) => h.name?.toLowerCase() === "content-type")?.value || "");
    return html`
      <div class="body-mode">
        <lit-material-select variant="outlined" label="Body type" .value=${mode} @change=${(e) => this.set({ bodyMode: e.target.value })}>
          <lit-material-select-option value="raw">Raw (JSON, XML, text)</lit-material-select-option>
          <lit-material-select-option value="multipart">Form data (multipart, files)</lit-material-select-option>
          <lit-material-select-option value="urlencoded">URL encoded form</lit-material-select-option>
          <lit-material-select-option value="graphql">GraphQL</lit-material-select-option>
        </lit-material-select>
      </div>
      ${mode === "raw" ? this.bodyFacts() : nothing}
      ${mode === "raw" && (t.requestBody || "").trim()
        ? html`<lit-material-button variant="text" class="format-body" title="Format the body (Shift+Alt+F)" @click=${() => this.formatRequestBody()}>${icon("brackets-curly")} Format</lit-material-button>`
        : nothing}
      ${mode === "graphql" ? this.renderGraphql() : mode === "raw"
        ? html`<hitop-code-editor label="Request body" language=${looksJson ? "json" : "text"} .value=${t.requestBody || ""} .variables=${this.varResolver()}
            @input=${(e) => this.set({ requestBody: e.target.value })}></hitop-code-editor>`
        : html`
            <div class=${`kv-head ${mode}`} aria-hidden="true"><span></span><span>Field</span>${mode === "multipart" ? html`<span>Type</span>` : nothing}<span>Value</span><span></span></div>
            <ul class=${`form-rows ${mode}`}>
              ${fields.map((f, i) => {
                const update = (changes) => setFields(fields.map((x, j) => (j === i ? { ...x, ...changes } : x)));
                const file = this.store.files.get(f.id);
                return html`
                  <li class=${`form-row ${f.enabled === false ? "off" : ""}`}>
                    <lit-material-checkbox aria-label=${`Send ${f.key || "this field"}`} ?checked=${f.enabled !== false} @change=${(e) => update({ enabled: e.target.checked })}></lit-material-checkbox>
                    <lit-material-text-field variant="outlined" label="Field" .value=${f.key} @input=${(e) => update({ key: e.target.value })}></lit-material-text-field>
                    ${mode === "multipart"
                      ? html`<lit-material-select variant="outlined" label="Type" .value=${f.type || "text"} @change=${(e) => update({ type: e.target.value })}>
                          <lit-material-select-option value="text">Text</lit-material-select-option>
                          <lit-material-select-option value="file">File</lit-material-select-option>
                        </lit-material-select>`
                      : nothing}
                    ${f.type === "file" && mode === "multipart"
                      ? html`<label class="file-pick">
                          <input type="file" class="visually-hidden" @change=${(e) => {
                            const picked = e.target.files?.[0] ?? null;
                            this.store.setFile(f.id, picked);
                            update({ fileName: picked?.name ?? "" });
                          }} />
                          <span class="file-button">${icon("file-arrow-up")} ${file ? "Change file" : "Choose file"}</span>
                          <span class="file-name">${file ? `${file.name} (${size(file.size)})` : f.fileName ? `${f.fileName}: choose it again after a reload` : "No file"}</span>
                        </label>`
                      : html`<lit-material-text-field variant="outlined" label="Value" .value=${f.value || ""} @input=${(e) => update({ value: e.target.value })}></lit-material-text-field>`}
                    <lit-material-icon-button aria-label=${`Remove ${f.key || "field"}`} @click=${() => { this.store.setFile(f.id, null); setFields(fields.filter((_, j) => j !== i)); }}>${icon("trash")}</lit-material-icon-button>
                  </li>`;
              })}
            </ul>
            <lit-material-button variant="text" @click=${() => this.addRow("field")}>${icon("plus")} Add field</lit-material-button>
            <p class="hint">${mode === "multipart"
              ? "Sent as multipart/form-data. Files stay in this page only: they aren't saved, and a collection run sends file fields empty."
              : "Sent as application/x-www-form-urlencoded."} \${variables} work in names and values.</p>`}`;
  }

  // Re-indents a JSON or XML body (variables where values go are kept).
  formatRequestBody() {
    const t = this.tab;
    const ct = (t.headers || []).find((h) => h.enabled !== false && h.name?.toLowerCase() === "content-type")?.value;
    const out = formatBody(t.requestBody || "", bodyKind(t.requestBody || "", ct));
    if (out == null) {
      this.store.notify("Only JSON and XML bodies can be formatted, and this one doesn't parse as either.");
      return;
    }
    if (out !== t.requestBody) this.set({ requestBody: out });
  }

  // A quiet line beside the body type (HITOP Next, Main board): the raw body's kind, whether its
  // JSON parses (with the first error's line and column) and the OpenAPI operation the saved
  // request came from. No schema check: the app keeps no schemas.
  bodyFacts() {
    const t = this.tab;
    const body = t.requestBody || "";
    const ct = (t.headers || []).find((h) => h.enabled !== false && h.name?.toLowerCase() === "content-type")?.value;
    const kind = bodyKind(body, ct);
    const json = kind === "JSON" && body.trim() ? checkJson(body) : null;
    const op = this.store.loadedRequest(t)?.openapi;
    const operation = op?.operationId || op?.operation;
    return html`<p class="body-facts">
      <span class="body-kind">${kind}</span>
      ${json?.ok ? html`<span class="body-valid">Valid JSON ✓</span>` : nothing}
      ${json && !json.ok ? html`<span class="body-invalid">JSON error · line ${json.line}, col ${json.col}</span>` : nothing}
      ${operation ? html`<span class="body-openapi">OpenAPI · ${operation}</span>` : nothing}
    </p>`;
  }

  // GraphQL: the query (completion from the fetched schema), its variables
  // as JSON and the operation name; sent as one JSON POST.
  renderGraphql() {
    const t = this.tab;
    const entry = this.store.schemas.get(t.id);
    const status = entry?.loading
      ? html`<span class="hint" role="status">Fetching the schema…</span>`
      : entry?.error
        ? html`<span class="hint graphql-error" role="status">Couldn't fetch the schema: ${entry.error}</span>`
        : entry?.schema
          ? html`<span class="hint" role="status">Schema: ${entry.types} types from ${entry.url}. Completion is on in the query.</span>`
          : html`<span class="hint">Fetch the schema (introspection) for field completion.</span>`;
    return html`
      <div class="graphql-tools">
        <lit-material-button variant="outlined" ?disabled=${entry?.loading} @click=${() => this.store.fetchSchema()}>
          ${icon("arrows-clockwise")} ${entry?.schema ? "Fetch schema again" : "Fetch schema"}
        </lit-material-button>
        ${status}
      </div>
      <div class="graphql-panes">
        <hitop-code-editor class="graphql-query" label="Query" language="graphql" placeholder="query { ... }" .schema=${entry?.schema ?? null} .value=${t.requestBody || ""}
          @input=${(e) => this.set({ requestBody: e.target.value })}></hitop-code-editor>
        <div class="graphql-side">
          <hitop-code-editor class="graphql-variables" label="Variables (JSON)" language="json" placeholder='{"id": "\${userId}"}' .value=${t.graphqlVariables || ""}
            @input=${(e) => this.set({ graphqlVariables: e.target.value })}></hitop-code-editor>
          <lit-material-text-field variant="outlined" label="Operation name" supporting-text="Only needed when the query has more than one operation."
            .value=${t.graphqlOperationName || ""} @input=${(e) => this.set({ graphqlOperationName: e.target.value })}></lit-material-text-field>
        </div>
      </div>
      <p class="hint">Sent as application/json: {"query", "variables", "operationName"}. \${variables} work in all three.</p>`;
  }

  // A stable lookup for the body editor's ${variable} marks (the collection of the open tab).
  varResolver() {
    this.resolver ??= (n) => (n ? this.store.variableSource(this.tab?.loadedCollectionId, n) : null);
    return this.resolver;
  }

  // UX2: one-click snippets under an empty (or any) script: appended on a line of their own.
  snippetButtons(field, snippets) {
    const add = (code) => {
      const now = this.tab[field] || "";
      this.set({ [field]: now.trim() ? `${now.replace(/\s*$/, "")}\n${code}` : code });
    };
    return html`<div class="script-snippets" role="group" aria-label="Snippets">
      ${snippets.map(([label, code]) => html`<lit-material-button variant="outlined" class="snippet-chip" @click=${() => add(code)}>${icon("plus")} ${label}</lit-material-button>`)}
    </div>`;
  }

  get auth() {
    return { ...emptyAuth(), ...(this.tab.auth || {}) };
  }

  setAuth(updates) {
    this.set({ auth: { ...this.auth, ...updates } });
  }

  renderAuth() {
    const a = this.auth;
    const field = (label, key, extra = {}) => html`<lit-material-text-field variant="outlined" label=${label} .value=${a[key] || ""}
      type=${extra.type ?? "text"} supporting-text=${extra.help ?? ""} @input=${(e) => this.setAuth({ [key]: e.target.value })}></lit-material-text-field>`;
    return html`
      <div class="auth">
        <lit-material-select variant="outlined" label="Type" .value=${a.type} @change=${(e) => this.setAuth({ type: e.target.value })}>
          ${AUTH_TYPES.map(([v, l]) => html`<lit-material-select-option value=${v}>${l}</lit-material-select-option>`)}
        </lit-material-select>
        ${a.type === "bearer" ? field("Token", "token", { type: "password", help: "Sent as Authorization: Bearer <token>. ${variables} work here; keep the value in a secret variable." }) : nothing}
        ${a.type === "basic"
          ? html`${field("Username", "username")} ${field("Password", "password", { type: "password", help: "Sent base64 encoded in Authorization: Basic." })}`
          : nothing}
        ${a.type === "apikey"
          ? html`${field("Name", "key")} ${field("Value", "value")}
              <lit-material-select variant="outlined" label="Send as" .value=${a.in} @change=${(e) => this.setAuth({ in: e.target.value })}>
                <lit-material-select-option value="header">Header</lit-material-select-option>
                <lit-material-select-option value="query">Query parameter</lit-material-select-option>
              </lit-material-select>`
          : nothing}
        ${a.type === "oauth2"
          ? html`<lit-material-select variant="outlined" label="Grant" .value=${["password", "authorization_code"].includes(a.grant) ? a.grant : "client_credentials"} @change=${(e) => this.setAuth({ grant: e.target.value })}>
                <lit-material-select-option value="client_credentials">Client credentials</lit-material-select-option>
                <lit-material-select-option value="password">Password</lit-material-select-option>
                <lit-material-select-option value="authorization_code">Authorization code (PKCE)</lit-material-select-option>
              </lit-material-select>
              ${a.grant === "authorization_code"
                ? html`${field("Authorization URL", "authUrl", { help: "The provider's sign-in page: HITOP opens it in a pop-up when it needs a token." })}
                    ${field("Redirect URL (optional)", "redirectUri", { help: `Register this with the provider: ${location.origin}${import.meta.env.BASE_URL}oauth-callback.html (the CLI uses http://127.0.0.1:<port>/callback).` })}`
                : nothing}
              ${field("Token URL", "tokenUrl", { help: "HITOP gets a token here before the request and sends it as Authorization: Bearer. It stays in memory until it expires." })}
              ${field("Client ID", "clientId")} ${field("Client secret", "clientSecret", { type: "password", help: "Use ${variables}: keep the value in a secret environment variable." })}
              ${field("Scope", "scope")}
              ${a.grant === "password" ? html`${field("Username", "username")} ${field("Password", "password", { type: "password" })}` : nothing}
              <lit-material-select variant="outlined" label="Send the client ID and secret" .value=${a.clientAuth === "body" ? "body" : ""} @change=${(e) => this.setAuth({ clientAuth: e.target.value })}>
                <lit-material-select-option value="">As Basic auth header</lit-material-select-option>
                <lit-material-select-option value="body">In the request body</lit-material-select-option>
              </lit-material-select>`
          : nothing}
        ${a.type === "digest"
          ? html`${field("Username", "username")} ${field("Password", "password", { type: "password", help: "HITOP answers the server's Digest challenge (MD5 or SHA-256): the request goes out twice." })}`
          : nothing}
        ${a.type === "awsv4"
          ? html`${field("Access key", "accessKey")} ${field("Secret key", "secretKey", { type: "password", help: "Use ${variables}: keep the value in a secret environment variable." })}
              ${field("Region", "region", { help: "us-east-1, eu-west-1, …" })} ${field("Service", "service", { help: "execute-api, s3, lambda, …" })}
              ${field("Session token (optional)", "sessionToken", { type: "password" })}
              <p class="hint">The request is signed as it is sent, after the script before it runs.</p>`
          : nothing}
        ${a.type === "none" ? html`<p class="hint">No auth is sent, even when the folder or the collection has some. A header you set by hand wins.</p>` : nothing}
        ${a.type === "inherit" ? this.inheritNote() : nothing}
      </div>`;
  }

  // Headers the request gets from its folder or collection (sent before its own).
  inheritedHeadersNote() {
    const t = this.tab;
    const c = this.store.collection(t.loadedCollectionId);
    if (!c) return nothing;
    const source = this.store.loadedRequest(t) ?? t;
    const sent = inheritDefaults({ ...source, headers: t.headers, auth: { type: "none" } }, c).headers;
    const own = new Set((t.headers || []).filter((h) => h.name).map((h) => h.name.toLowerCase()));
    const inherited = sent.filter((h) => h.name && !own.has(h.name.toLowerCase()) && !(t.headers || []).includes(h));
    if (!inherited.length) return nothing;
    return html`<p class="hint inherit-note">Also sent, from the collection or folder: ${inherited.map((h, i) => html`${i ? ", " : ""}<span class="mono">${h.name}</span>`)}.
      <lit-material-button variant="text" @click=${() => this.app.go("collection", c.id)}>Edit</lit-material-button></p>`;
  }

  // "Inherit from parent": what the request will send and where it comes from.
  inheritNote() {
    const t = this.tab;
    const c = this.store.collection(t.loadedCollectionId);
    const from = inheritedAuth(this.store.loadedRequest(t) ?? t, c);
    const label = from ? AUTH_TYPES.find(([v]) => v === from.auth.type)?.[1] ?? from.auth.type : null;
    return html`<p class="hint inherit-note">${from
      ? html`Uses <b>${label}</b> from ${from.from}.`
      : "Nothing to inherit: the collection and its folders have no auth, so none is sent."}
      ${c ? html`<lit-material-button variant="text" @click=${() => this.app.go("collection", c.id)}>Edit the collection's auth</lit-material-button>` : nothing}</p>`;
  }

  set(updates) {
    this.store.updateTab(updates);
  }

  headerEntries() {
    return (this.tab.headers || []).filter((h) => h.name || h.value).map((h) => ({ key: h.name, value: h.value }));
  }

  onHeaders(e) {
    const rows = e.detail.entries.map((x) => ({ name: x.key, value: x.value }));
    const headers = rows.length ? rows : [{ name: "", value: "" }];
    this.headersJson = JSON.stringify(headers);
    this.set({ headers });
  }

  send(e) {
    e?.preventDefault();
    if (!this.tab.loading) this.store.send();
  }

  renderEditor() {
    const t = this.tab;
    const hasBody = BODY_METHODS.includes(t.method);
    const headerCount = this.headerEntries().length;
    const paramCount = parseQuery(t.url || "").length + (t.disabledParams?.length ?? 0);
    const authType = t.auth?.type && t.auth.type !== "none" && t.auth.type !== "inherit" ? AUTH_TYPES.find(([v]) => v === t.auth.type)?.[1] : null;
    const socket = t.kind === "websocket";
    const grpc = t.kind === "grpc";
    const saved = t.wsMessages?.length ?? 0;
    // gRPC has no query: the first tab is the schema source instead.
    const counted = (label, count) => (count ? html`${label} <span class="count">${count}</span>` : label);
    const dotted = (label, on) => (on ? html`${label} <span class="tab-dot" aria-hidden="true">●</span>` : label);
    const labels = [
      grpc ? "Schema" : counted("Params", paramCount),
      dotted("Auth", authType),
      counted(grpc ? "Metadata" : "Headers", headerCount),
      ...(grpc
        ? ["Message"]
        : socket
          ? [counted("Messages", saved)]
          : ["Body", dotted("Script before", t.preRequestScript?.trim()), dotted("Script after", t.postRequestScript?.trim()), dotted("Settings", t.settings?.followRedirects === false || t.settings?.timeoutMs > 0)]),
    ];
    // Comments: a saved request of a shared collection (sync.js).
    const sync = syncClient(this.store);
    const request = this.store.loadedRequest(t);
    const shared = Boolean(request && t.loadedCollectionId != null && sync.link(t.loadedCollectionId));
    const COMMENTS = labels.length;
    if (shared) {
      const n = sync.comments(t.loadedCollectionId, request).length;
      labels.push(counted("Comments", n));
    }
    if ((socket || grpc) && this.section > BODY && this.section !== COMMENTS) this.section = BODY;
    if (!shared && this.section >= COMMENTS) this.section = PARAMS;
    return html`
      <section class="editor" aria-label="Request details">
        <lit-material-tabs class="sub-tabs" scrollable aria-label="Request details" .selected=${this.section} @change=${(e) => (this.section = e.target.selected)}>
          ${labels.map((label) => html`<lit-material-tab>${label}</lit-material-tab>`)}
        </lit-material-tabs>
        <div class="editor-panel">
          ${this.section === PARAMS ? (grpc ? grpcSchema(this) : this.renderParams()) : nothing}
          ${this.section === AUTH ? this.renderAuth() : nothing}
          ${this.section === HEADERS && this.bulk === "headers"
            ? this.bulkEditor(rowsToText((t.headers || []).filter((h) => h.name || h.value)), (rows) => this.set({ headers: rows.length ? rows : [{ name: "", value: "" }] }))
            : nothing}
          ${this.section === HEADERS && this.bulk !== "headers"
            ? html`<div class="kv-head headers" aria-hidden="true"><span>${grpc ? "Metadata" : "Header"}</span><span>Value</span><span></span></div>
              <lit-material-key-value-editor
                key-label="Header"
                value-label="Value"
                add-label="Add header"
                .entries=${guard([this.headerRowsVersion], () => this.headerRows)}
                @change=${(e) => this.onHeaders(e)}
              ></lit-material-key-value-editor>
              <lit-material-button variant="text" class="bulk-toggle" @click=${() => ((this.bulk = "headers"), this.requestUpdate())}>${icon("text-align-left")} Bulk edit</lit-material-button>
              ${this.inheritedHeadersNote()}
              ${this.store.autoContentType(t)
                ? html`<p class="hint auto-header">Content-Type: <code>${this.store.autoContentType(t)}</code> is added when sending, from the body. Add your own Content-Type header to send another.</p>`
                : nothing}
              ${socket ? socketHeaders(this) : nothing} ${grpc ? grpcMetadataNote() : nothing}`
            : nothing}
          ${this.section === BODY && socket ? socketMessages(this) : nothing}
          ${this.section === BODY && grpc ? grpcMessage(this) : nothing}
          ${this.section === BODY && !socket && !grpc
            ? hasBody
              ? this.renderBody()
              : html`<lit-material-empty-state size="compact" headline=${`${t.method} requests have no body`}>
                  Switch the method to POST, PUT or PATCH to send one.
                  <lit-material-button slot="actions" variant="outlined" @click=${() => this.set({ method: "POST" })}>Switch to POST</lit-material-button>
                </lit-material-empty-state>`
            : nothing}
          ${this.section === PRE && !socket && !grpc
            ? html`<hitop-code-editor label="Script that runs before the request is sent" language="javascript" placeholder="// Runs before the request is sent: pick a snippet below, or see what a script can use."
                  .value=${t.preRequestScript || ""} @input=${(e) => this.set({ preRequestScript: e.target.value })}></hitop-code-editor>
                ${this.snippetButtons("preRequestScript", PRE_SNIPPETS)}
                ${scriptHelp(PRE_HELP)}`
            : nothing}
          ${shared && this.section === COMMENTS ? commentsPanel(this, sync, t.loadedCollectionId, request) : nothing}
          ${this.section === SETTINGS && !socket && !grpc ? this.renderSettings() : nothing}
          ${this.section === POST && !socket && !grpc
            ? html`<hitop-code-editor label="Script that runs after the response arrives" language="javascript" placeholder="// Runs after the response arrives: checks and saved values. Pick a snippet below."
                  .value=${t.postRequestScript || ""} @input=${(e) => this.set({ postRequestScript: e.target.value })}></hitop-code-editor>
                ${this.snippetButtons("postRequestScript", POST_SNIPPETS)}
                ${scriptHelp(POST_HELP)}`
            : nothing}
        </div>
      </section>`;
  }

  // Server-Sent Events as they arrive (store.events): newest last, the stream's state on top.
  renderEvents(live) {
    return html`<section class="response sse" data-state=${live.open ? "streaming" : "done"} aria-label="Events">
      <div class="response-meta">
        ${live.open ? html`<lit-material-status status="info">Live</lit-material-status>` : html`<span class="hint">Stream ended</span>`}
        <span>${live.events.length} ${live.events.length === 1 ? "event" : "events"}</span>
        ${live.firstByteMs != null ? html`<span class="mono response-num sse-first-byte" title="From Send to the first byte of the body">first byte ${live.firstByteMs}<span class="unit"> ms</span></span>` : nothing}
        ${live.firstEventMs != null ? html`<span class="mono response-num sse-first-event" title="From Send to the first event (time to first token)">first event ${live.firstEventMs}<span class="unit"> ms</span></span>` : nothing}
        ${live.open ? html`<lit-material-button variant="outlined" @click=${() => this.store.cancel(this.tab.id)}>${icon("x")} Stop</lit-material-button>` : nothing}
      </div>
      <ol class="sse-events" aria-label="Events received">
        ${live.events.map((e) => html`<li><span class="hint" title=${new Date(e.at).toLocaleTimeString()}>${e.ms != null ? html`<span class="mono sse-ms">+${e.ms} ms</span>` : new Date(e.at).toLocaleTimeString()}${e.event !== "message" ? html` · <b>${e.event}</b>` : nothing}${e.id ? ` · id ${e.id}` : ""}</span>${eventData(e.data)}</li>`)}
      </ol>
    </section>`;
  }

  renderResponse() {
    const t = this.tab;
    const live = this.store.events?.get(t.id);
    if (live && (live.open || t.responseType === "cancelled")) return this.renderEvents(live);
    if (t.loading) {
      // UX2 (7): a live "Waiting · 1.4 s" (ticked by tickWait without a render) and the way out.
      this.tickWait();
      const start = this.store.callStarts?.get(t.id) ?? Date.now();
      return html`<section class="response" data-state="sending" aria-label="Response" aria-busy="true">
        <p class="waiting" role="status">${icon("hourglass-medium")}<span>Waiting</span> · <span class="wait-time mono" aria-hidden="true">${waitText(Date.now() - start)}</span>
          <span class="wait-esc hint"><lit-material-kbd keys="Escape" aria-hidden="true"></lit-material-kbd> to cancel</span></p>
        <div class="skeleton block"></div>
      </section>`;
    }
    if (t.responseType === "cancelled") {
      return html`<section class="response" data-state="cancelled" aria-label="Response">
        <lit-material-status status="warning">Cancelled</lit-material-status>
        <p class="hint">You stopped the request before its response arrived. Nothing was recorded in History.</p>
      </section>`;
    }
    const notSent = this.store.notSent.get(t.id);
    if (notSent && t.statusCode == null) {
      const define = notSent.variables?.length && notSent.collectionId != null;
      return html`<section class="response" data-state="not-sent" aria-label="Response">
        <lit-material-status status="warning">Not sent</lit-material-status>
        <p class="not-sent-text">${notSent.text}</p>
        <div class="not-sent-actions">
          ${define
            ? html`<lit-material-button variant="filled" @click=${() => {
                for (const n of notSent.variables) this.store.defineVariable(notSent.collectionId, n);
                this.app.go("variables", notSent.collectionId);
              }}>Define ${notSent.variables.length === 1 ? html`<span class="mono">${notSent.variables[0]}</span>` : `${notSent.variables.length} variables`} in the collection</lit-material-button>`
            : nothing}
          ${notSent.script
            ? html`<lit-material-button variant=${define ? "outlined" : "filled"} @click=${() => (this.section = PRE)}>Open the script before</lit-material-button>`
            : html`<lit-material-button variant="outlined" @click=${() => this.app.go("environments")}>Open Environments</lit-material-button>`}
        </div>
      </section>`;
    }
    if (t.statusCode == null && (t.response == null || t.response === "")) {
      return html`<section class="response empty" data-state="idle" aria-label="Response">
        <lit-material-empty-state size="compact" headline="No response yet">
          Press Send (${SEND_KEYS}) to see the response here.
          ${this.proxied(t)
            ? "Requests to public APIs go through the HITOP proxy, so CORS doesn't block them; requests to localhost go straight from your browser."
            : "Its body, headers and timing appear here."}
        </lit-material-empty-state>
      </section>`;
    }
    if (t.responseType === "error" || t.statusCode == null) {
      return html`<section class="response" data-state="error" aria-label="Response">
        ${errorCard(t.response, "http")}
      </section>`;
    }
    const cls = t.statusCode < 300 ? "ok" : t.statusCode < 400 ? "info" : "bad";
    const headers = Object.entries(t.responseHeaders || {});
    const code = highlighted(t.response, t.responseType);
    const tests = t.tests || [];
    const passed = tests.filter((x) => x.pass).length;
    // Tabs: Body, Headers, Raw, then Tests, Events and Diff vs last when there are some.
    // Diff vs last: the current response against the one before it (or a saved example).
    // The current response is in History already: a diff needs one more (or a saved example).
    const canDiff = this.store.history.filter((h) => h?.response).length > 1 || (this.store.loadedRequest(t)?.examples || []).length > 0;
    const cookies = responseCookies(t.responseHeaders);
    const logs = t.consoleLogs || [];
    const hops = t.redirects || [];
    const tabs = ["body", "headers", ...(cookies.length ? ["cookies"] : []), "raw", ...(tests.length ? ["tests"] : []), ...(logs.length ? ["console"] : []), ...(hops.length ? ["redirects"] : []), ...(live?.events.length ? ["events"] : []), ...(canDiff ? ["diff"] : [])];
    const showTab = (name) => (this.responseSection = tabs.indexOf(name));
    // UX2 (8): an event stream read whole opens on its events.
    if (live?.fromBody && this.eventsShownFor !== live && tabs.includes("events")) {
      this.eventsShownFor = live;
      this.responseSection = tabs.indexOf("events");
    }
    if (this.responseSection >= tabs.length) this.responseSection = 0;
    const shown = tabs[this.responseSection];
    // UX2 (4): the body's tools sit on the tab row, its content below.
    const bodyParts = shown === "body" && t.response ? (t.responseType === "binary" ? this.renderBinary() : this.renderBodyView(code)) : null;
    return html`
      <section class="response" data-state=${t.responseType === "error" ? "error" : "done"} data-checks=${tests.length ? (passed === tests.length ? "passed" : "failed") : "none"} aria-label="Response">
        <div class="response-meta">
          <span class=${`status-chip ${cls}`}><span class="mono">${t.statusCode}</span>${getStatusText(t.statusCode) === "Unknown Status" ? "" : html` ${getStatusText(t.statusCode)}`}</span>
          ${t.durationMs != null ? html`<span class="mono response-num">${t.durationMs}<span class="unit"> ms</span></span>` : nothing}
          <span class="mono response-num">${t.responseType === "binary" && t.responseSize != null ? size(t.responseSize) : bytes(t.response || "")}</span>
          ${t.truncated ? html`<span class="warn">Cut at 5 MB</span>` : nothing}
          ${this.timing()}
          ${hops.length
            ? html`<button type="button" class="redirect-chip" title=${hops.map((h) => `${h.status} ${h.url} → ${h.location}`).join("\n")} @click=${() => showTab("redirects")}>
                ${icon("arrow-bend-down-right")} ${hops.length} ${hops.length === 1 ? "redirect" : "redirects"}</button>`
            : nothing}
          ${tests.length ? html`<span class=${`checks-summary ${passed === tests.length ? "pass" : "fail"}`}>${icon(passed === tests.length ? "check-circle" : "warning-circle")}${passed === tests.length ? `${passed}/${tests.length} passed` : `${tests.length - passed} of ${tests.length} tests failed`}</span>` : nothing}
          <span class="response-actions">
            ${this.store.loadedRequest(t)
              ? html`<lit-material-icon-button aria-label="Save as example" title="Save as example" @click=${() => this.app.openDialog("save-example", { name: `${t.statusCode} response`, request: this.store.loadedRequest(t).name })}>${icon("bookmark-simple")}</lit-material-icon-button>`
              : nothing}
            <lit-material-icon-button aria-label="Compare" title="Compare responses" @click=${() => this.app.openDialog("compare")}>${icon("git-diff")}</lit-material-icon-button>
            ${platform().plugins && t.responseType !== "binary" && !live
              ? html`<lit-material-icon-button aria-label="View with plugin" title="View with plugin" @click=${() => this.app.openDialog("plugin-view", { tabId: t.id })}>${icon("puzzle-piece")}</lit-material-icon-button>`
              : nothing}
          </span>
        </div>
        <div class="response-tabbar">
        <lit-material-tabs class="sub-tabs" scrollable aria-label="Response details" .selected=${this.responseSection} @change=${(e) => (this.responseSection = e.target.selected)}>
          <lit-material-tab>Body</lit-material-tab>
          <lit-material-tab>Headers <span class="count">${headers.length}</span></lit-material-tab>
          ${cookies.length ? html`<lit-material-tab>Cookies <span class="count">${cookies.length}</span></lit-material-tab>` : nothing}
          <lit-material-tab title="Status line, headers and body as received">Raw</lit-material-tab>
          ${tests.length ? html`<lit-material-tab>Tests <span class=${`count ${passed === tests.length ? "pass" : "fail"}`}>${passed === tests.length ? `${passed}/${tests.length}` : `${tests.length - passed} of ${tests.length} failed`}</span></lit-material-tab>` : nothing}
          ${logs.length ? html`<lit-material-tab>Console <span class="count">${logs.length}</span></lit-material-tab>` : nothing}
          ${hops.length ? html`<lit-material-tab>Redirects <span class="count">${hops.length}</span></lit-material-tab>` : nothing}
          ${live?.events.length ? html`<lit-material-tab>Events <span class="count">${live.events.length}</span></lit-material-tab>` : nothing}
          ${canDiff ? html`<lit-material-tab title="Diff against the last response to this request">Diff</lit-material-tab>` : nothing}
        </lit-material-tabs>
        ${bodyParts?.tools ?? nothing}
        </div>
        ${this.sentPluginsNote()}
        ${!live && /text\/event-stream/i.test(t.responseHeaders?.["content-type"] ?? "") && platform().stream
          ? html`<p class="hint sse-hint">An event stream: add the header <code>Accept: text/event-stream</code> to see its events as they arrive.
              <lit-material-button variant="text" @click=${() => this.set({ headers: [...(t.headers || []).filter((h) => h.name || h.value), { name: "Accept", value: "text/event-stream" }] })}>Add it</lit-material-button></p>`
          : nothing}
        ${shown === "body"
          ? t.response
            ? html`${bodyParts.content}${tests.length ? testList(tests) : nothing}`
            : html`<p class="hint">No body${t.method === "HEAD" ? ": HEAD responses never have one" : ""}.</p>`
          : shown === "events"
            ? this.renderEvents(live)
          : shown === "diff"
            ? this.renderDiff()
          : shown === "headers"
            ? html`<dl class="response-headers">
                ${headers.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}
              </dl>`
          : shown === "raw"
            ? this.renderRaw(headers)
          : shown === "cookies"
            ? this.renderCookies(cookies)
          : shown === "console"
            ? this.renderConsole(logs)
          : shown === "redirects"
            ? this.renderRedirects(hops)
            : testList(tests)}
      </section>`;
  }

  // The cookies this response set, as rows; the jar (Cookies page) keeps them when it is on.
  renderCookies(cookies) {
    return html`<div class="response-scroll" tabindex="0" role="region" aria-label="Cookies the response set">
      <table class="cookie-table">
        <thead><tr><th>Name</th><th>Value</th><th>Domain</th><th>Path</th><th>Expires</th><th>Flags</th></tr></thead>
        <tbody>${cookies.map((c) => html`<tr><td class="mono">${c.name}</td><td class="mono cookie-value">${c.value}</td><td>${c.domain || "this host"}</td><td>${c.path || "/"}</td><td>${c.expires}</td><td>${c.flags}</td></tr>`)}</tbody>
      </table>
      <p class="hint">${this.store.cookieJarEnabled ? "Kept in the cookie jar and sent with later requests to the same site." : "The cookie jar is off, so these aren't kept."}
        <lit-material-button variant="text" @click=${() => this.app.go("cookies")}>Open the cookie jar</lit-material-button></p>
    </div>`;
  }

  // What console.log (and info, warn, error) printed in the scripts before and after the request.
  renderConsole(logs) {
    return html`<div class="response-scroll" tabindex="0" role="region" aria-label="Script console">
      <ol class="console-lines">
        ${logs.map((l) => html`<li class=${`console-line ${l.level}`}><span class="console-phase">${l.phase === "before" ? "before" : "after"}</span><pre class="mono">${l.text}</pre></li>`)}
      </ol>
    </div>`;
  }

  // Each redirect on the way: its status, where it pointed and the cookies it set.
  renderRedirects(hops) {
    const t = this.tab;
    return html`<div class="response-scroll" tabindex="0" role="region" aria-label="Redirects">
      <ol class="redirect-chain">
        ${hops.map((h) => html`<li>
          <span class="status-chip info"><span class="mono">${h.status}</span></span>
          <span class="mono redirect-url">${h.url}</span>
          <span class="redirect-to">→ <span class="mono">${h.location}</span></span>
          ${h.setCookies?.length ? html`<span class="hint">Set ${h.setCookies.length} ${h.setCookies.length === 1 ? "cookie" : "cookies"}: ${h.setCookies.map((c) => c.split(";")[0].split("=")[0]).join(", ")}</span>` : nothing}
        </li>`)}
        <li><span class=${`status-chip ${t.statusCode < 300 ? "ok" : t.statusCode < 400 ? "info" : "bad"}`}><span class="mono">${t.statusCode}</span></span> <span class="hint">The response shown</span></li>
      </ol>
      <p class="hint">Redirects are followed and cookies they set go to the next request. Turn this off in the request's Settings tab.</p>
    </div>`;
  }

  // The whole answer as curl -i prints it: the status line, every header, a blank line, the body
  // as received (the version is the proxy's or the engine's: HTTP/1.1 is what both speak today).
  renderRaw(headers) {
    const t = this.tab;
    const raw = this.store.rawBodies.get(t.id);
    const body = t.responseType === "binary" ? `(${size(t.responseSize ?? 0)} of binary data: see Body)` : typeof raw === "string" ? raw : typeof t.response === "string" ? t.response : JSON.stringify(t.response ?? "");
    const reason = getStatusText(t.statusCode);
    const text = [`HTTP/1.1 ${t.statusCode}${reason === "Unknown Status" ? "" : ` ${reason}`}`, ...headers.map(([k, v]) => `${k}: ${v}`), "", body].join("\n");
    return html`<div class="response-scroll" tabindex="0" role="region" aria-label="Raw response">
      <lit-material-icon-button class="raw-copy" aria-label="Copy the raw response" title="Copy" @click=${() => navigator.clipboard?.writeText(text)}>${icon("copy")}</lit-material-icon-button>
      <pre class="response-text response-raw">${text}</pre>
    </div>`;
  }

  // The response body: Pretty (formatted, highlighted) | Raw (as received) |
  // Preview (HTML, sandboxed: no scripts, no requests of its own), wrap,
  // find (marks every match; Enter / Shift+Enter step through) and download.
  renderBodyView(code) {
    const t = this.tab;
    const html_ = t.responseType === "html";
    const mode = this.bodyMode === "preview" && !html_ ? "pretty" : this.bodyMode;
    const raw = this.store.rawBodies.get(t.id);
    let text = mode === "raw" && raw !== undefined ? raw : t.response;
    // JSONPath filter: the matches as JSON (one value alone, several as a list).
    let filtered = null;
    if (t.responseType === "json" && this.filter.trim() && mode !== "preview") {
      try {
        const source = typeof raw === "string" ? JSON.parse(raw) : JSON.parse(String(t.response));
        const found = jsonPath(source, this.filter);
        filtered = { count: found.length };
        text = JSON.stringify(found.length === 1 ? found[0] : found, null, 2);
        code = highlighted(text, "json");
      } catch (e) {
        filtered = { error: `Can't filter: ${e.message}` };
      }
    }
    const query = this.find ?? "";
    const marks = query && mode !== "preview" ? findMarks(text, query) : null;
    if (marks && this.findAt >= marks.count) this.findAt = 0;
    const seg = (value, label, title) => html`<button type="button" class="seg" aria-pressed=${String(mode === value)} title=${title}
      @click=${() => (this.bodyMode = value)}>${label}</button>`;
    const step = (by) => {
      if (!marks?.count) return;
      this.findAt = (this.findAt + by + marks.count) % marks.count;
      this.requestUpdate();
    };
    const ext = t.responseType === "json" ? "json" : t.responseType === "html" ? "html" : t.responseType === "xml" ? "xml" : "txt";
    const tools = html`<div class="body-tools">
        <span class="segmented" role="group" aria-label="Show the body">
          ${seg("pretty", "Pretty", "Formatted and highlighted")}${seg("raw", "Source", "The body as received")}${html_ ? seg("preview", "Preview", "The page, rendered without scripts") : nothing}
        </span>
        <button type="button" class="seg wrap-toggle" aria-pressed=${String(this.wrap)} aria-label="Wrap long lines" title="Wrap long lines" @click=${() => (this.wrap = !this.wrap)}>
          ${icon("text-align-left")}
        </button>
        ${t.responseType === "json" && mode !== "preview"
          ? html`<label class=${`find json-filter ${this.filter ? "has-query" : ""}`} title="Filter with JSONPath, such as $.items[*].id">
              ${icon("funnel")}
              <input type="search" class="filter-input mono" placeholder="$.items[*].id" aria-label="Filter the JSON (JSONPath)" .value=${this.filter}
                @input=${(e) => (this.filter = e.target.value)} />
              ${filtered ? html`<span class="find-count" role="status">${filtered.error ? filtered.error : `${filtered.count} ${filtered.count === 1 ? "match" : "matches"}`}</span>` : nothing}
            </label>`
          : nothing}
        ${mode !== "preview"
          ? html`<label class=${`find ${query ? "has-query" : ""}`} title="Find in body">
              ${icon("magnifying-glass")}
              <input type="search" class="find-input" placeholder="Find in body" aria-label="Find in body" .value=${query}
                @input=${(e) => ((this.find = e.target.value), (this.findAt = 0))}
                @keydown=${(e) => e.key === "Enter" && (e.preventDefault(), step(e.shiftKey ? -1 : 1))} />
              ${query ? html`<span class="find-count" role="status">${marks.count ? `${this.findAt + 1} of ${marks.count}${marks.capped ? "+" : ""}` : "No matches"}</span>` : nothing}
            </label>`
          : nothing}
        <lit-material-icon-button aria-label="Copy the body" title="Copy the body" @click=${() => navigator.clipboard?.writeText(typeof text === "string" ? text : JSON.stringify(text))}>${icon("copy")}</lit-material-icon-button>
        <lit-material-icon-button aria-label="Download the body" title="Download the body" @click=${() => this.app.download(`response.${ext}`, text, ext === "json" ? "application/json" : "text/plain")}>
          ${icon("file-arrow-down")}
        </lit-material-icon-button>
      </div>`;
    return { tools, content: this.bodyContent(t, filtered && !filtered.error && mode === "raw" ? "pretty" : mode, text, marks, code) };
  }

  bodyContent(t, mode, text, marks, code) {
    return html`
      ${t.responseCut
        ? html`<lit-material-alert variant="info" class="response-note">${t.responseStored
            ? `Only the first ${size(t.response.length)} of this response were found after the reload: the rest is no longer in this browser's storage. Send the request again to see all of it.`
            : "This response was over 256 KB, so only its first 64 KB were kept when the page was saved. Send the request again to see all of it."}</lit-material-alert>`
        : nothing}
      ${t.jsonError
        ? html`<lit-material-alert variant="warning" class="response-note">The server says JSON, but the body doesn't parse: ${t.jsonError}. It's shown as text.</lit-material-alert>`
        : nothing}
      ${mode === "preview"
        ? html`<iframe class="response-preview" title="Preview of the HTML response" sandbox="" referrerpolicy="no-referrer" srcdoc=${t.response}></iframe>`
        : html`<div class=${`response-scroll ${this.wrap ? "wrap" : ""}`} tabindex="0" role="region" aria-label="Response body">
            ${marks
              ? html`<pre class="response-text">${marks.parts.map((p, i) => (i % 2 ? html`<mark class=${(i - 1) / 2 === this.findAt ? "current" : ""}>${p}</mark>` : p))}</pre>`
              : html`<lit-material-code-block class="response-body" .copyable=${false} label=${mode === "raw" ? "RAW" : t.responseType.toUpperCase()}>${mode === "pretty" && code ? unsafeHTML(code) : text}</lit-material-code-block>`}
          </div>`}`;
  }

  updated() {
    this.syncUrlMirror();
    // UX2: on a phone (stacked panes) a response that just arrived is scrolled into view.
    const waiting = `${this.tab?.id}:${Boolean(this.tab?.loading)}`;
    if (this.layoutKind === "stack" && this.lastWaiting === `${this.tab?.id}:true` && waiting === `${this.tab?.id}:false`) {
      this.querySelector(".pane-response")?.scrollIntoView({ block: "start" });
    }
    this.lastWaiting = waiting;
    // Brings the current match into view when the search or the match changes.
    const key = this.find ? `${this.find}|${this.findAt}` : "";
    if (key === this.shownMatch) return;
    this.shownMatch = key;
    this.querySelector(".response-text mark.current")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // Method, WebSocket or gRPC (request kinds of their own in hitop-core).
  methodSelect() {
    const t = this.tab;
    const sse = !t.kind && t.method === "GET" && asksForEvents(t.headers);
    const pick = (v) => {
      if (v === "WS") return this.set({ kind: "websocket" });
      if (v === "GRPC") return this.set({ kind: "grpc" });
      // UX2 (8): Server-Sent Events = GET + Accept: text/event-stream (the Events view is live).
      if (v === "SSE") {
        const rows = (t.headers || []).filter((h) => (h.name || h.value) && h.name?.toLowerCase() !== "accept");
        return this.set({ method: "GET", kind: undefined, headers: [...rows, { name: "Accept", value: "text/event-stream" }] });
      }
      // SSE → GET takes its Accept header out again (another method keeps it: POST streams exist).
      const strip = sse && v === "GET";
      const headers = strip ? (t.headers || []).filter((h) => !(h.name?.toLowerCase() === "accept" && /text\/event-stream/i.test(h.value || ""))) : t.headers;
      this.set({ method: v, kind: undefined, ...(strip ? { headers: headers.length ? headers : [{ name: "", value: "" }] } : {}) });
    };
    const value = t.kind === "websocket" ? "WS" : t.kind === "grpc" ? "GRPC" : sse ? "SSE" : t.method;
    const current = t.bodyMode === "graphql" && !t.kind ? "GQL" : value;
    // Every item is a coloured mono tag; the three kinds carry their name too (aria-label, and
    // drawn after the tag by CSS so the closed select shows the tag alone).
    const opt = (v, name = null) => html`<lit-material-select-option class=${`method-opt m-${v}`} value=${v} aria-label=${name ?? v} data-name=${name ?? ""}>${v}</lit-material-select-option>`;
    return html`<lit-material-select class=${`method m-${current}`} variant="outlined" label="Method" .value=${value} @change=${(e) => pick(e.target.value)}>
      ${METHODS.map((m) => opt(m))}
      ${opt("SSE", "Server-Sent Events")}
      ${opt("WS", "WebSocket")}
      ${opt("GRPC", "gRPC")}
    </lit-material-select>`;
  }

  // The "⋯" menu next to Send: Save to… (another collection), Code, Ask AI, Version history
  // (a cloud or GitHub collection) and Move to… (a saved request).
  lineMenu() {
    const t = this.tab;
    const s = this.store;
    const request = s.loadedRequest(t);
    const c = request ? s.collection(t.loadedCollectionId) : null;
    const where = c ? storageOf(s, c) : null;
    const history = Boolean(where && ["cloud", "github"].includes(where.kind));
    // UX2: icons on every item.
    const ICONS = { "Save to…": "floppy-disk", "Save to a collection…": "floppy-disk", Code: "code", "Ask AI": "sparkle", "Version history…": "clock-counter-clockwise", "Move to…": "arrow-right" };
    const item = (label, run, extra = {}) => html`<lit-material-list-item interactive ?disabled=${Boolean(extra.disabled)} @click=${run}>${icon(ICONS[label] ?? "dots-three", { slot: "leading" })} ${label}</lit-material-list-item>`;
    return html`<lit-material-menu id="line-menu" aria-label="More options">
      <lit-material-list-item interactive class="menu-save" @click=${() => this.app.saveCurrent()}>${icon("floppy-disk", { slot: "leading" })} Save <lit-material-kbd slot="trailing" keys="Mod+S"></lit-material-kbd></lit-material-list-item>
      ${item(request ? "Save to…" : "Save to a collection…", () => this.app.openDialog("save", { ...s.saveTarget(), overwrite: false }))}
      ${item("Code", () => this.app.openDialog("code", { lang: "curl", showSecrets: false }), { disabled: !t.url })}
      ${item("Ask AI", () => this.app.openAi())}
      ${history
        ? item("Version history…", () => {
            const d = { request, collectionId: t.loadedCollectionId, history: null };
            this.app.openDialog("request-history", d);
            loadRequestHistory(this.app, d);
          })
        : nothing}
      ${request ? item("Move to…", () => this.app.openDialog("move-request", { request, collectionId: t.loadedCollectionId })) : nothing}
    </lit-material-menu>`;
  }

  // What the URL says about the transport, or after a response the HTTP version it came over
  // (desktop and web proxy; nothing is made up: a direct browser fetch can't see it, nor TLS).
  protocolHint() {
    if (this.tab.httpVersion) return html`<span class="url-hint" title="HTTP version of the last response">${this.tab.httpVersion}</span>`;
    const url = String(this.tab.url ?? "").trim();
    const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(url);
    const scheme = m ? m[1].toLowerCase() : null;
    const text = scheme === "https" ? "HTTPS" : scheme === "http" ? "HTTP" : scheme === "wss" ? "WSS" : scheme === "ws" ? "WS" : null;
    return text ? html`<span class="url-hint" aria-hidden="true">${text}</span>` : nothing;
  }

  // The URL field of every kind (HTTP, WebSocket, gRPC): a transparent input with the mirror
  // drawn over it (`data-mirror`: the CSS hides the input's own text only then).
  urlField({ label, placeholder, error = null, onEnter }) {
    const t = this.tab;
    return html`<div class="url-field" data-mirror>
      <lit-material-text-field
        class="url"
        variant="outlined"
        label=${label}
        placeholder=${placeholder}
        ?error=${Boolean(error)}
        error-text=${error ?? ""}
        .value=${t.url}
        @input=${(e) => this.set({ url: e.target.value })}
        @keydown=${(e) => e.key === "Enter" && onEnter(e)}
        @paste=${(e) => this.app.pasteIntoUrl?.(e)}
      ></lit-material-text-field>
      ${this.urlMirror()}
    </div>`;
  }

  // The URL as the field shows it, drawn over the transparent input (HITOP Next): every
  // ${variable} is an amber chip; hovering, focusing or clicking one peeks at its value and
  // where it comes from (secrets masked); a variable nothing defines is marked. The mirror
  // follows the input's box and scroll (updated()). Chips take the pointer; the text does not.
  urlMirror() {
    const t = this.tab;
    const text = String(t.url ?? "");
    const parts = text.split(/(\$\{[^}]*\})/);
    const open = (n, el, pin) => {
      if (!n) return;
      // A pointer down outside the popover dismisses it (popover="auto") a tick before the click
      // arrives, while its `open` still says true: the state is reset first, then it is shown.
      const pv = this.querySelector(".var-peek");
      if (pv) pv.open = false;
      this.peek = n;
      this.peekPinned = pin;
      this.requestUpdate();
      // The view may have left the page meanwhile (a click that navigates): show nothing then.
      this.updateComplete.then(() =>
        setTimeout(() => {
          const pop = this.querySelector(".var-peek");
          if (pop?.isConnected && el.isConnected) pop.show(el);
        }, 0),
      );
    };
    // Focus going into the peek (it focuses itself when shown) or coming back from it (it returns
    // focus to the chip when it closes) is neither leaving nor a new peek: without this, the two
    // closed and reopened each other in a loop.
    const fromPeek = (e) => Boolean(e.relatedTarget && this.querySelector(".var-peek")?.contains(e.relatedTarget));
    const leave = () => {
      if (this.peekPinned) return;
      this.querySelector(".var-peek")?.close();
    };
    return html`<div class="url-mirror url-vars" style=${this.mirrorStyle ?? ""} role="group" aria-label="Request variables">
      <span class="url-mirror-text" style=${`transform: translateX(-${this.urlScroll || 0}px)`}>${parts.map((part, i) => {
        if (i % 2 === 0) return html`<span class="url-text" aria-hidden="true">${part}</span>`;
        const n = part.slice(2, -1).trim();
        const found = n ? this.store.variableSource(t.loadedCollectionId, n) : null;
        // Not a Tab stop: Tab from the URL goes on to Send, and focus never opens a peek that
        // then stays over the editor. Pointer hover peeks; a click (or Enter on a chip the
        // pointer focused) pins it; it closes when focus leaves.
        return html`<span class=${`var-chip ${!found ? "missing" : found.missingSecret ? "missing secret-missing" : ""}`} role="button" tabindex="-1" aria-haspopup="dialog"
          title=${!found ? "Not defined" : found.missingSecret ? `Secret with no value on this device (${found.scope})` : `${found.value} (${found.scope})`}
          @pointerenter=${(e) => open(n, e.currentTarget, false)} @pointerleave=${leave}
          @blur=${(e) => !fromPeek(e) && ((this.peekPinned = false), leave())}
          @click=${(e) => open(n, e.currentTarget, true)}
          @keydown=${(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(n, e.currentTarget, true))}>${part}</span>`;
      })}</span>
    </div>`;
  }

  varPeek() {
    const t = this.tab;
    const peek = this.peek ?? "";
    const src = peek ? this.store.variableSource(t.loadedCollectionId, peek) : null;
    return html`<lit-material-popover class="var-peek" @close=${() => (this.peekPinned = false)} @pointerenter=${() => (this.peekPinned = true)}
      @focusout=${(e) => {
        const to = e.relatedTarget;
        if (to && (e.currentTarget.contains(to) || to.classList?.contains("var-chip"))) return;
        this.peekPinned = false;
        e.currentTarget.close();
      }}>
      <span slot="header" class="mono">\${${peek}}</span>
      ${src?.missingSecret
        ? html`<p class="hint">A secret of the ${src.scope} with no value on this device: the request won't be sent until you fill it in. Secret values stay on each device and never sync.</p>`
        : src
        ? html`<p class="var-value mono">${src.value || html`<span class="hint">empty</span>`}</p><p class="hint">From the ${src.scope}.</p>`
        : html`<p class="hint">Nothing defines it: the request won't be sent until an environment, the collection or globals do.</p>`}
      <lit-material-button slot="footer" variant="text" @click=${() => this.app.go(src?.scope === "collection" ? "variables" : "environments", t.loadedCollectionId)}>Edit</lit-material-button>
    </lit-material-popover>`;
  }

  // U19: secrets this request uses with no value on this device, named before Send (the URL's,
  // its headers', body's and auth's), with a way to fill them in.
  secretNote() {
    const t = this.tab;
    const { missing } = this.store.missingSecretsFor(t, t.loadedCollectionId);
    if (!missing.length) return nothing;
    const names = missing.map((m) => m.name);
    return html`<p class="secret-missing-note" role="status">
      ${icon("warning-circle")}
      <span>No value on this device for ${names.length === 1 ? "secret" : "secrets"} <span class="mono">${names.join(", ")}</span>: the request won't be sent until ${names.length === 1 ? "it is" : "they are"} filled in.</span>
      <lit-material-button variant="text" @click=${() => this.app.go("environments")}>Fill in secrets</lit-material-button>
    </p>`;
  }

  // Threat T1 (docs/PLUGINS_THREAT_MODEL.md): a plugin call passed a secret, named before Send.
  pluginSecretNote() {
    const calls = this.store.pluginSecretCalls(this.tab);
    if (!calls.length) return nothing;
    const plugins = [...new Set(calls.map((c) => c.plugin))];
    return html`<p class="plugin-secret-note" role="status">
      ${icon("warning-circle")}
      <span>This request passes a secret to ${plugins.length === 1 ? "plugin" : "plugins"} <span class="mono">${plugins.join(", ")}</span> (<span class="mono">${calls.map((c) => `\${${c.text}}`).join(", ")}</span>). A plugin can put what it gets into its answer, which is sent; pass it a secret only if you trust it.</span>
    </p>`;
  }

  // The plugin answers the last send used (part 3 decision 1): masked, this session only.
  sentPluginsNote() {
    const sent = this.store.sentPlugins.get(this.tab.id);
    if (!sent?.length) return nothing;
    return html`<details class="sent-plugins">
      <summary>Plugins answered ${sent.length === 1 ? "1 call" : `${sent.length} calls`} in this request</summary>
      <dl>
        ${sent.map((p) => html`<dt class="mono">\${${p.call}}</dt><dd class="mono">${p.answer.length > 400 ? `${p.answer.slice(0, 400)}…` : p.answer}</dd>`)}
      </dl>
    </details>`;
  }

  // Keeps the URL mirror on the input's box and scroll position.
  syncUrlMirror() {
    const field = this.querySelector(".url-field");
    const input = field?.querySelector(".url")?.shadowRoot?.querySelector("input");
    if (!field || !input) return;
    if (this.urlInput !== input) {
      this.urlInput = input;
      const follow = () => {
        if (this.urlScroll !== input.scrollLeft) {
          this.urlScroll = input.scrollLeft;
          this.requestUpdate();
        }
      };
      input.addEventListener("scroll", follow);
      input.addEventListener("input", () => requestAnimationFrame(follow));
      input.addEventListener("keyup", follow);
    }
    const a = input.getBoundingClientRect();
    const b = field.getBoundingClientRect();
    const style = `left: ${a.left - b.left}px; top: ${a.top - b.top}px; width: ${a.width}px; height: ${a.height}px`;
    if (style !== this.mirrorStyle || this.urlScroll !== input.scrollLeft) {
      this.mirrorStyle = style;
      this.urlScroll = input.scrollLeft;
      this.requestUpdate();
    }
  }

  // Where the request's time went (desktop, and the web proxy for public hosts).
  // UX2 (4): one line in the response header; the legend (phases, total, a reused connection)
  // opens on hover or focus.
  timing() {
    const t = this.tab;
    if (!t.timings) return nothing;
    return html`<span class="timing-inline" tabindex="0" title="Where the time went">
      <lit-material-timing-waterfall class="timing-bar" hide-legend .timings=${t.timings}></lit-material-timing-waterfall>
      <span class="timing-card" aria-hidden="true"><lit-material-timing-waterfall class="timing" .timings=${t.timings}></lit-material-timing-waterfall></span>
    </span>`;
  }

  // UX2 (6): Diff compares with earlier responses to this same request (method and URL) or its
  // saved examples; with none it says so.
  renderDiff() {
    const t = this.tab;
    const only = { method: t.method, url: t.url };
    // The current response is History's newest entry for it: one more is needed (or an example).
    const earlier = this.store.history.filter((h) => h?.response && !h.isCollectionRun && h.method === t.method && h.url === t.url).length;
    if (earlier < 2 && !(this.store.loadedRequest(t)?.examples || []).length) {
      return html`<div class="diff-pane"><lit-material-empty-state size="compact" headline="Nothing earlier to compare">
        History has no earlier response to ${t.method} ${t.url}, and the request has no saved examples. Send it again, or save this response as an example, to see what changes.
      </lit-material-empty-state></div>`;
    }
    return html`<div class="diff-pane">${compareDialog(this.app, this.diffPick ?? {}, (pick) => ((this.diffPick = pick), this.requestUpdate()), only).body}</div>`;
  }

  // UX2 (6): an image, a PDF or other bytes, by Content-Type (the body is base64 on the tab).
  renderBinary() {
    const t = this.tab;
    const type = String(t.responseHeaders?.["content-type"] ?? "application/octet-stream").split(";")[0].trim();
    const view = bodyView(type) ?? "binary";
    const cut = t.responseCut;
    const bytesOf = () => (this.binaryFor === t.response ? this.binaryBytes : ((this.binaryFor = t.response), (this.binaryBytes = fromBase64(t.response))));
    const bytes = cut ? null : bytesOf();
    const total = t.responseSize ?? bytes?.length ?? 0;
    const ext = (type.split("/")[1] || "bin").replace(/^x-/, "").replace(/[^a-z0-9]+.*$/i, "") || "bin";
    const download = () => this.app.download(`response.${ext}`, bytes ?? new Uint8Array(0), type);
    const tools = html`<div class="body-tools">
      <lit-material-icon-button aria-label="Download the body" title="Download the body" ?disabled=${!bytes} @click=${download}>${icon("file-arrow-down")}</lit-material-icon-button>
    </div>`;
    const facts = html`<p class="binary-facts">${icon(view === "image" ? "image" : view === "pdf" ? "file-pdf" : "file")}
      <span>${view === "image" ? "Image" : view === "pdf" ? "PDF" : "Binary"} · ${size(total)} · <span class="mono">${type}</span>${view === "image" && this.imageSize?.for === t.response ? html` · <span class="mono">${this.imageSize.w} × ${this.imageSize.h}</span>` : nothing}</span>
      <lit-material-button variant="text" ?disabled=${!bytes} @click=${download}>${icon("file-arrow-down")} Download</lit-material-button></p>`;
    if (cut || !bytes) {
      return { tools, content: html`<div class="binary-body">${facts}<p class="hint">Only its size is kept here (after a reload, or from History): send the request again to see it.</p></div>` };
    }
    if (view === "image") {
      const src = `data:${type};base64,${t.response}`;
      const loaded = (e) => {
        const img = e.currentTarget;
        this.imageSize = { for: t.response, w: img.naturalWidth, h: img.naturalHeight };
        this.requestUpdate();
      };
      return { tools, content: html`<div class="binary-body">${facts}<div class="image-frame"><img class="response-image" alt=${`The response image (${type})`} src=${src} @load=${loaded} /></div></div>` };
    }
    if (view === "pdf") {
      // A frame with no scripts, nothing of the app's: the browser's own PDF viewer (or its link).
      this.pdfUrl = this.pdfFor === t.response ? this.pdfUrl : (this.pdfUrl && URL.revokeObjectURL(this.pdfUrl), (this.pdfFor = t.response), URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })));
      return { tools, content: html`<div class="binary-body">${facts}<iframe class="response-pdf" title="The PDF response" sandbox="allow-same-origin" referrerpolicy="no-referrer" src=${this.pdfUrl}></iframe></div>` };
    }
    const shown = Math.min(bytes.length, 4096);
    return {
      tools,
      content: html`<div class="binary-body">${facts}
        <p class="hint">The first ${size(shown)}${bytes.length > shown ? ` of ${size(bytes.length)}` : ""} as hex:</p>
        <div class="response-scroll" tabindex="0" role="region" aria-label="The body as hex"><pre class="response-text hex-dump">${hexDump(bytes, 4096)}</pre></div></div>`,
    };
  }

  render() {
    const t = this.tab;
    if (!t) return nothing;
    // The page's heading for screen readers: the tab strip shows the title.
    const heading = html`<h1 class="visually-hidden">Request: ${t.title}</h1>`;
    if (t.kind === "websocket") return html`${heading}${socketLine(this, this.methodSelect())} ${this.varPeek()} ${this.panes(this.renderEditor(), () => socketLog(this), "Messages log")}`;
    if (t.kind === "grpc") return html`${heading}${grpcLine(this, this.methodSelect())} ${this.varPeek()} ${this.panes(this.renderEditor(), () => grpcLog(this), "Call log")}`;
    // A plain text field: the browser's own URL check refuses \${baseUrl}/x and
    // shows its own message; the store checks the URL as it is sent instead.
    const urlError = this.store.urlErrors.get(t.id);
    return html`
      ${heading}
      <form class="request-line" novalidate @submit=${(e) => this.send(e)}>
        <div class="url-bar">
          ${this.methodSelect()}
          ${this.urlField({ label: "URL", placeholder: "https://api.example.com/users or ${baseUrl}/users", error: urlError, onEnter: (e) => this.send(e) })}
          ${this.protocolHint()}
        </div>
        ${t.loading
          ? html`<lit-material-button class="cancel-send" variant="outlined" type="button" title="Stop waiting for the response" @click=${() => this.store.cancel(t.id)}>
              ${icon("x")} Cancel
            </lit-material-button>`
          : html`<lit-material-button class="send" variant="filled" type="submit" title=${`Send (${SEND_KEYS})`}>Send <lit-material-kbd class="send-kbd" aria-hidden="true" keys="Mod+Enter"></lit-material-kbd></lit-material-button>`}
        <span class="line-tools">
          ${this.store.loadedRequest(t)
            ? html`<lit-material-icon-button class="line-save" aria-label="Save request" title=${`Save (${SAVE_KEYS})`} @click=${() => this.app.openDialog("save", this.store.saveTarget())}>
                ${icon("floppy-disk")}
              </lit-material-icon-button>`
            : html`<lit-material-button variant="outlined" class="save-draft line-save" title=${`Save to a collection (${SAVE_KEYS})`} @click=${() => this.app.openDialog("save", this.store.saveTarget())}>
                ${icon("floppy-disk")} <span class="visually-hidden">Save request, </span>Save to…
              </lit-material-button>`}
          <lit-material-icon-button class="more-send" aria-label="More options" title="More: Save to…, Code, Ask AI, Version history, Move to…" aria-haspopup="menu"
            @click=${(e) => this.querySelector("#line-menu")?.show(e.currentTarget)}>
            ${icon("dots-three")}
          </lit-material-icon-button>
        </span>
      </form>
      ${this.secretNote()}
      ${this.pluginSecretNote()}
      ${this.lineMenu()}
      ${this.varPeek()}
      ${this.panes(this.renderEditor(), () => this.renderResponse(), "Response")}`;
  }

  // --- the split between the editor and the response ----------------------------

  // Side by side (wide), one above the other with a handle (narrower), or
  // plain stacked (phones), by this view's width; the split and a folded
  // response are remembered per viewer (split.js). A folded response stays
  // folded when a new one arrives: its bar shows the new status.
  panes(editor, response, title) {
    const layout = this.layoutKind ?? "stack";
    const folded = this.layout.responseCollapsed;
    const kind = layout === "columns" ? "columns" : "rows";
    const value = this.layout[kind];
    const style = layout === "columns" ? `--split: ${value}%` : layout === "rows" ? `--editor-height: ${value}px` : "";
    const { min, max } = SPLIT[kind];
    const handle =
      layout !== "stack" && !folded
        ? html`<div class="split-handle" role="separator" tabindex="0" aria-orientation=${layout === "columns" ? "vertical" : "horizontal"}
            aria-label="Resize the request and response panes" aria-valuemin=${min} aria-valuemax=${max} aria-valuenow=${value}
            aria-valuetext=${layout === "columns" ? `Request ${value}% of the width` : `Request ${value} pixels high`}
            title="Drag to resize; arrow keys too, Enter resets"
            @pointerdown=${(e) => this.startDrag(e, kind)} @keydown=${(e) => this.splitKey(e, kind)} @dblclick=${() => this.setSplit(kind, SPLIT[kind].initial)}></div>`
        : nothing;
    return html`<div class=${`panes ${layout}${folded ? " folded" : ""}`} style=${style}>
      <div class="pane pane-editor">${editor}</div>
      ${handle}
      <div class="pane pane-response">
        ${folded
          ? html`<div class="pane-bar folded-bar">
              <span class="pane-title">${title} hidden</span>${this.foldedStatus()}
              <lit-material-button variant="text" aria-expanded="false" @click=${() => this.foldResponse(false)}>${icon("caret-up")} Show ${title.toLowerCase()}</lit-material-button>
            </div>`
          : html`<div class="pane-bar">
                <span class="pane-title">${title}</span>
                <lit-material-icon-button class="fold-response" aria-label=${`Hide the ${title.toLowerCase()}`} title=${`Hide the ${title.toLowerCase()}`} aria-expanded="true" @click=${() => this.foldResponse(true)}>${icon("caret-down")}</lit-material-icon-button>
              </div>
              ${response()}`}
      </div>
    </div>`;
  }

  // What the folded response's bar says: the status of the last response.
  foldedStatus() {
    const t = this.tab;
    if (t.kind) return nothing;
    if (t.loading) return html`<span class="hint">Waiting for the response…</span>`;
    if (t.responseType === "cancelled") return html`<span class="hint">Cancelled</span>`;
    if (t.responseType === "error") return html`<span class="status-chip bad">Failed</span>`;
    if (t.statusCode == null) return nothing;
    return html`<span class=${`status-chip ${t.statusCode < 300 ? "ok" : t.statusCode < 400 ? "info" : "bad"}`}>${t.statusCode}</span>`;
  }

  foldResponse(folded) {
    this.layout = { ...this.layout, responseCollapsed: folded };
    saveLayout(this.layout);
    // Focus stays with the control that brings it back.
    this.updateComplete.then(() => this.querySelector(folded ? ".folded-bar lit-material-button" : ".fold-response")?.focus());
  }

  setSplit(kind, value) {
    this.layout = { ...this.layout, [kind]: clampSplit(kind, value) };
    saveLayout(this.layout);
  }

  splitKey(e, kind) {
    const next = splitForKey(kind, this.layout[kind], e.key, e.shiftKey);
    if (next == null) return;
    e.preventDefault();
    this.setSplit(kind, next);
  }

  startDrag(e, kind) {
    if (e.button !== 0) return;
    const handle = e.currentTarget;
    const box = (kind === "columns" ? this.querySelector(".panes") : this.querySelector(".pane-editor"))?.getBoundingClientRect();
    if (!box) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("dragging");
    const move = (m) => {
      this.layout = { ...this.layout, [kind]: kind === "columns" ? splitAt(kind, m.clientX, box.left, box.width) : splitAt(kind, m.clientY, box.top, 0) };
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      handle.classList.remove("dragging");
      saveLayout(this.layout);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  // Ticks the "Waiting · n s" text ten times a second while the tab waits (no render per tick).
  tickWait() {
    if (this.waitTimer) return;
    this.waitTimer = setInterval(() => {
      const t = this.tab;
      const start = t && this.store.callStarts?.get(t.id);
      if (!t?.loading || !start || !this.isConnected) {
        clearInterval(this.waitTimer);
        this.waitTimer = null;
        return;
      }
      const el = this.querySelector(".wait-time");
      if (el) el.textContent = waitText(Date.now() - start);
    }, 100);
  }

  // UX2 (7): what Esc stops in this tab (hitop-app's key listener asks): a send, an event stream,
  // a gRPC call or a WebSocket still connecting. True when something was stopped.
  cancelInFlight() {
    const t = this.tab;
    if (!t) return false;
    const s = this.store;
    if (t.kind === "grpc") {
      if (s.grpcState(t.id).status !== "running") return false;
      s.grpcCancel();
    } else if (t.kind === "websocket") {
      if (s.socket(t.id).status !== "connecting") return false;
      s.wsDisconnect();
    } else if (t.loading || s.events?.get(t.id)?.open) {
      s.cancel(t.id);
    } else return false;
    return true;
  }

  connectedCallback() {
    super.connectedCallback();
    this.resizer = new ResizeObserver(([entry]) => {
      const kind = layoutFor(entry.contentRect.width);
      if (kind !== this.layoutKind) this.layoutKind = kind;
      this.syncUrlMirror();
    });
    this.resizer.observe(this);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.resizer?.disconnect();
    clearInterval(this.waitTimer);
    this.waitTimer = null;
  }
}

customElements.define("hitop-request", HitopRequest);
