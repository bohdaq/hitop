// The Share dialog's Docs tab (HITOP Cloud C8): the collection's documentation as a public page
// (sync-server published.rs), readable by anyone with the link. Signed in, collection in the
// library. The preview is the exact page that goes public; publishing takes a snapshot, so later
// edits go public only with Update. Values named like credentials are hidden by the server.
import { LitElement, html, nothing } from "lit";
import { icon } from "../icons.js";
import { limitInfo } from "../org.js";
import "./limit-note.js";

class HitopPublishDocs extends LitElement {
  static properties = {
    store: { attribute: false },
    collection: { attribute: false },
    published: { state: true },
    preview: { state: true },
    indexable: { state: true },
    busy: { state: true },
    error: { state: true },
    limit: { state: true },
  };

  createRenderRoot() {
    return this;
  }

  get api() {
    return this.store.library.client;
  }

  get path() {
    return `/v1/library/collection/${encodeURIComponent(this.collection.id)}/docs`;
  }

  connectedCallback() {
    super.connectedCallback();
    this.indexable = false;
    this.load();
  }

  async load() {
    try {
      const r = await this.api.call("GET", this.path, undefined, { allow: [404] });
      this.published = r.status === 404 ? null : r.json;
      if (this.published) this.indexable = Boolean(this.published.indexable);
    } catch (e) {
      this.error = e.message || String(e);
    }
  }

  // The page as it would go public now (the library first gets the latest edits).
  async showPreview() {
    this.busy = true;
    this.error = null;
    try {
      await this.store.library.flush();
      const r = await this.api.call("POST", `${this.path}/preview`, { indexable: this.indexable });
      this.preview = r.json?.html ?? "";
    } catch (e) {
      this.error = e.message || String(e);
    } finally {
      this.busy = false;
    }
  }

  async act(method) {
    this.busy = true;
    this.error = null;
    this.limit = null;
    try {
      if (method === "PUT") await this.store.library.flush();
      const r = await this.api.call(method, this.path, method === "PUT" ? { indexable: this.indexable } : undefined, { allow: [402] });
      if (r.status === 402) {
        this.error = r.json?.message ?? "This plan can't publish more docs pages.";
        this.limit = limitInfo({ status: 402, body: r.json, message: r.json?.message });
      } else {
        this.published = method === "PUT" ? r.json : null;
        if (method === "PUT") this.store.notify(r.status === 201 ? "Docs published: anyone with the link can read them" : "Published docs updated");
        else this.store.notify("Docs unpublished: the link no longer works");
      }
    } catch (e) {
      this.error = e.message || String(e);
    } finally {
      this.busy = false;
    }
  }

  render() {
    const p = this.published;
    return html`<div class="share-file publish-docs">
      <p>A public page with this collection's requests, saved examples and variables, readable by anyone with the link. Values named like credentials (tokens, keys, passwords, cookies) are hidden, as auth is. It's a snapshot: later changes go public only when you update it.</p>
      ${this.error ? html`<p class="error-text" role="alert">${this.error}</p>` : nothing}
      ${this.error && this.limit ? html`<hitop-limit-note .limit=${this.limit} .store=${this.store} .client=${this.api}></hitop-limit-note>` : nothing}
      <label class="check">
        <lit-material-checkbox id="docs-indexable" .checked=${Boolean(this.indexable)} @change=${(e) => ((this.indexable = e.target.checked), (this.preview = null))}></lit-material-checkbox>
        Let search engines find this page
      </label>
      ${p === undefined
        ? html`<div class="skeleton block"></div>`
        : html`
            ${p ? html`<lit-material-code-block label="Docs page" copyable>${p.url}</lit-material-code-block>` : nothing}
            <div class="publish-docs-actions">
              <lit-material-button variant="text" ?disabled=${this.busy} @click=${() => this.showPreview()}>${icon("eye")} Preview</lit-material-button>
              <lit-material-button variant="filled" ?disabled=${this.busy} @click=${() => this.act("PUT")}>${icon("globe")} ${p ? "Update the page" : "Publish"}</lit-material-button>
              ${p ? html`<lit-material-button variant="text" ?disabled=${this.busy} @click=${() => this.act("DELETE")}>Unpublish</lit-material-button>` : nothing}
            </div>`}
      ${this.preview != null
        ? html`<p class="hint">Exactly what ${p ? "Update" : "Publish"} puts online:</p>
            <iframe class="publish-docs-preview" title="Preview of the public docs page" sandbox="" referrerpolicy="no-referrer" .srcdoc=${this.preview}></iframe>`
        : nothing}
    </div>`;
  }
}

customElements.define("hitop-publish-docs", HitopPublishDocs);
