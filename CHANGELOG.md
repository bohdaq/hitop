# Changelog

Releases before 1.2 are listed in ROADMAP.md (section 5) and on the GitHub Releases page.

## Unreleased

Versions prepared for the owner to tag: **desktop 1.4.0** (`desktop-v1.4.0`, also the Mac App Store and Microsoft Store builds),
**browser extensions 5.2.0** (`ext-v5.2.0`), **iOS 2.1.0** (App Store), **Android 1.0.0** (`android-v1.0.0`, first release). The CLI
stays at 1.3.0: hitop-core's only change since then is the additive `docs::to_html_with`, published with the next CLI release.
Everything since desktop 1.3.0 and extensions 5.1.0 (2026-11-17) is in this section and in 1.3.0's Web and desktop, iOS and Android parts.
`desktop-v1.4.0` and `ext-v5.2.0` were tagged 2026-12-04 on a7bc145; entries marked *after desktop 1.4.0* go out with the next desktop release.

### Security

- *After desktop 1.4.0*: Tauri 2.12 → 2.13 (wry 0.58, tao 0.38, gtk 0.19), which moves the Linux desktop from glib 0.18 to 0.22
  (GHSA-wrw7-89jp-8q8g: unsound `glib::VariantStrIter`, a crash from a null pointer; fixed in glib 0.20). HITOP doesn't call that
  API itself; it was reachable only through Tauri's GTK code. Tauri CLI 2.13.0.
- `curve25519-dalek` 5.0.0 → 5.1.0 (RUSTSEC-2026-0620: wrong results from scalar multiplication in its AVX-512 backend), in the
  locks of the CLI, hitop-wasm, hitop-ffi (Android), SyncFFI (iOS) and the sync server; it is under `hitop-sync-crypto` (HPKE key
  wraps). HITOP's builds didn't use that backend (5.0.0 enables it only with `--cfg curve25519_dalek_backend="avx512"` or AVX-512
  target features, which no HITOP build sets), so released binaries weren't affected. `cargo install hitop` already resolves 5.1.0.

### HITOP Cloud

- **Published docs pages**: a library collection's documentation as a public page at `hitop.rws8.tech/docs/<id>`, from the Share
  dialog's Docs tab. The preview is exactly the page that goes public; publishing takes a snapshot (later edits go public only with
  Update); values named like credentials (headers, variables, query parameters, form fields, JSON keys) are hidden as auth is; no
  script can run in it; search engines don't index it unless allowed. Unpublish at any time; deleting the collection or the account
  unpublishes. Free 3 pages, paid plans 50. Sync server: migration 20 `published_docs`, `GET/PUT/DELETE
  /v1/library/collection/:id/docs`, `POST …/docs/preview`, `GET /docs/<id>`, `hitop-sync-server unpublish-docs <id>`,
  `HITOP_SYNC_DOCS_URL`; hitop-server forwards `/docs/<id>` (`HITOP_DOCS_UPSTREAM`). hitop-core `docs::to_html_with` (public mode);
  `hitop docs` and the web app's Docs page download are unchanged.

### Web app, extensions and desktop

- **Local crash reports**: an error nothing handled (and on the desktop a Rust panic) leaves one report on the device: the build
  (app, version, commit) and where in HITOP's code it happened (function names, file paths, lines), never the error's message, a
  rejected value, the page address or a path outside the app's own files. The next start offers it on a toast (Show: copy, save
  or dismiss); a start that fails shows it in a plain page. Nothing is sent. A cancelled send or run and a time limit aren't crashes.

### iOS

- **Local crash reports**: iOS hands the app its earlier crashes (MetricKit); the app keeps one report with the versions, the
  exception's type, code and signal and the crashed thread's frames as binary + offset, never the termination reason, the exception's
  message or memory details. The next start offers it in a sheet (Share, Copy, Dismiss, Later). Nothing is sent.

## 1.3.0 (2026-11-28)

### CLI

- `hitop send --stream`: the response as it arrives. Server-Sent Events print one line each with the time since the request went out
  (`+  625 ms  id 1  {...}`), any other body piece by piece; then the times to the headers, the first byte and the first event (an LLM
  endpoint's time to first token). Masked like all output; no time limit (Ctrl-C), no script after the request. hitop-core `sse`: an
  event-stream parser that takes pieces cut anywhere.
- `send --view` and `requests send --view` use hitop-core's `plugins::viewer_shown` (masking and control characters), the same code the
  web app shows a viewer's answer with; output unchanged.
- Plugins (`value` hook): `hitop plugin install <file> [--force]`, `ls [--json]`, `rm`, `call`. A request calls one as
  `${plugin.name(variable, "text")}` (spec section 5c). Each call runs in a child process with no environment, network, files or secrets,
  ended after 5 s, its memory capped on Linux and macOS; a plugin file changed after install is refused. An answer computed from a secret is
  masked like the secret. docs/PLUGINS_THREAT_MODEL.md.
- Plugins: in one request, the same call with the same argument values is made once (a nonce in the URL and a header is one nonce;
  spec section 5c).
- Plugins: the `viewer`, `importer` and `snippet` hooks. `hitop send|requests send --view <plugin>` shows a text response through a
  viewer (text, or a table printed as columns; tab-separated with `--raw`); it gets headers and body with secrets masked, and a body that
  isn't text isn't given to it, and control characters in its answer are shown as U+FFFD. `hitop import --plugin <name> <files>` reads files with an importer: its answer is read like a HITOP JSON
  file (collections only; its `workspace` and `org` are dropped; request files and folders outside the folder are refused; nothing already stored is overwritten). `hitop snippet --plugin
  <name>` writes code with a snippet hook, which gets the request with secrets as `{{NAME}}` (`--show-secrets` is refused with it).
  Answers are checked by one validator in hitop-core (also in hitop-wasm): text up to 1 MB; tables of at most 100 columns and 10 000 rows.
- A request that calls a plugin a client can't run (the iOS and Android apps for now, MCP and monitors without one installed)
  is refused with the plugin's name, never sent with the call as text; also when a variable's value holds the call. Before, the web app's
  Postman-script mode sent it as text.
- `hitop sync login --code <code>` takes a code that starts with `-` (about one in 64 codes was refused as an option).
- `hitop openapi lint <file|url>` checks an OpenAPI 3.x spec: each problem with its line and rule (`--rules`, `--off`, `--strict`, `--json`; exit 1 on errors).
- gRPC: the connect time limit covers the name lookup and TLS too, so a call can't hang on them.
- `hitop import` takes Insomnia exports (v4, v5), Bruno collections (the folder or its JSON export) and HAR recordings; the web, desktop and
  Android apps too (a Bruno folder as a .zip). What doesn't come over is listed; Bruno scripts stay as comments; a HAR's credentials are left out.
- OAuth 2.0 authorization code: an expired token is renewed with its refresh token in runs (CLI, Android) and in the desktop app; a refresh
  token only goes to the token URL it came from (web app too).
- **Security:** `hitop mcp` `run_websocket` no longer resolves `${secret:...}` references in a call's own `url` or `headers` (an MCP client
  could have had a secret manager's value sent to an address of its choice). As documented, only references in the workspace files resolve.
- `hitop mcp`: `describe_grpc` and `run_grpc` (bounded: 100 messages, 256 KiB, 60 s; .proto files only inside the workspace).
- `hitop sync whoami|ls|status|pull|push --json`: one JSON object on stdout, the same exit codes.
- `hitop grpc` calls client-streaming and bidirectional methods: JSON messages one after another, or `-i/--interactive` to send each one on
  stdin as it arrives. The desktop, web, iOS and
  Android apps send all the messages of a request and close the client's side, or keep the call open and send them one at a time.
- `send`, `run`, `requests send`, `ws`, `grpc`: `--cacert`, `--cert`/`--key` (client certificates), `--proxy`/`--noproxy` (HTTP) and
  `-k/--insecure` (not gRPC; warns). For one command; nothing of it is stored in a collection. OAuth 2.0 token requests of that command use them too.

### iOS

- Server-Sent Events: each live event shows its time since Send (`+625 ms`), and the Events view shows the time to the first byte and
  to the first event (time to first token).
- Fixed: items shared to HITOP within the same millisecond could be taken in the wrong order (their names sorted by a random part).
- OAuth 2.0 (client credentials, password, authorization code with PKCE and refresh), AWS Signature and Digest. Before, a request with one of
  these was sent without it; a preset the app doesn't know now stops the request and says so.
- Shared collections: comments on requests, changing a member's role, deleting one for everyone (it stays on this device only), and secret
  values shared with the collection fill secrets that have no value here. Team environments can be shared, changed and deleted.
- Company single sign-on (by work email).
- HITOP in the share sheet (text, an address, a file), HITOP Cloud syncing in the background, and collection runs on a schedule with a
  notification when one fails. iOS decides when background work happens.
- **Security:** when the list of shared collections on the device can't be read, nothing is synced. Before, an end-to-end encrypted collection
  could have been taken for an ordinary one and uploaded to the library, which the server can read. Secret values the Keychain can't show
  at that moment are no longer pushed as deleted.
- Settings: the time limit of a request, certificate authorities to trust for requests, and client certificates (.p12), each for one server.
- File uploads: multipart rows take a file (a copy up to 50 MB stays on the device and goes out only with that request).
- Compare two responses (the current one, saved examples, earlier answers), Undo after a delete or a move, and runs over a CSV or JSON data file.
- Import (Postman, Insomnia, Bruno, HAR, OpenAPI, HITOP files, a collection folder's zip; pasted, picked or opened from another app) and export.

### Android

- Server-Sent Events: each live event shows its time since Send (`+625 ms`, taken in Rust as the piece arrives, not when the app
  polls), and the sheet shows the time to the first byte and to the first event (time to first token).
- Fixed: on arm64 phones every request with a script and every collection run failed with "send: internal error". Android tags the
  top byte of heap pointers there, and the script engine's compact value layout (boa's NaN boxing) panicked on them; hitop-core now
  builds boa with `jsvalue-enum`. CI's emulators are x86_64, where pointers carry no tag; found on arm64 emulators on a Mac.
- Stop, sending on a WebSocket and cancelling a run no longer wait for the moment the app is listening for events, and streams,
  sockets and runs open at the same time no longer wait for each other.
- **Security:** when the list of shared collections on the phone can't be read, nothing is synced, and a shared collection deleted for everyone
  stays on this phone only. Before, such an end-to-end encrypted collection could have been uploaded to the library, which the server can read.

### Web and desktop

- Server-Sent Events: each event shows its time since Send (`+625 ms`; the clock time on hover), and the Events view shows the time to
  the first byte and to the first event (time to first token).
- Plugins, part 3c: **View with plugin** (response actions) shows an installed `viewer` plugin's text or table for a text response,
  masked before the plugin gets it and again when shown, kept nowhere; the Import dialog can **read a file with an `importer` plugin**
  (always added, never Replace; the plugin can't choose where a collection is kept); the **Code dialog** lists `snippet` plugins as
  languages (secrets stay `{{NAME}}`, "Include secret values" is off for them). docs/PLUGINS_THREAT_MODEL.md decision 12.
- Plugins in the web app and the browser extensions: Settings → Plugins installs a plugin file into this browser (IndexedDB, never
  localStorage, exports, the library or sync; its SHA-256 is checked before each call). `${plugin.name(args)}` is answered in its own worker
  (boa in WebAssembly, with only the call's arguments), stopped after 5 s; an answer computed from a secret is masked like one.
- Plugins: the request editor warns when a secret is passed to a plugin (by name or by value), and the response shows each plugin call
  and the answer that was sent, masked where it came from a secret (this session only, never in history).
- Plugins in the desktop app: Settings → Plugins installs into the same place as `hitop plugin install` (a plugin installed with either is
  in both), and each call runs in a sandboxed child process of the app, as in the CLI (no environment, 5 s, memory capped on Linux and macOS).

- Security, Chrome extension: scripts no longer run in the extension's sandboxed page, which could reach the network with the
  variables a script is given (secret values included). They run in the same isolated worker as the web app and Firefox.
- Scripts (CLI, desktop, web, iOS, Android): the script before a request can read `url`, `method`, `headers` (a list of
  `{name, value}`) and `body`, and both scripts `variables` and `context`, as the scripts guide says; before, only the web
  app had them. A script's own variable of the same name still wins. In the web app a non-JSON response's `response` is
  now null, as everywhere else (`responseText` has the text).
- Security, web app: scripts before and after a request no longer run in the page. They run in the same engine as the CLI and the desktop, in
  WebAssembly in a worker, and can't reach the page, what it stores (session, device key) or the network; one that runs over 30 s is stopped.
  Before, a script in a collection someone shared or you imported could read all of that when you sent the request. Scripts that used browser
  APIs (`fetch`, `document`, timers) no longer find them, as in the CLI and desktop; an error names what failed, not its line.
- OpenAPI editor (command palette, Import dialog): write a spec or open one from a file or URL, checked as you type with the rules of
  `hitop openapi lint`; import it as a collection, update a collection from it, save it as a file. The text stays in the browser or app.
- **Security, web app:** signed in, a page load could upload an end-to-end encrypted shared collection to your own library, which the server
  can read, before the app knew it was shared (and then delete it there). Nothing is saved to the library now until shared collections are
  open, and one that was shared never goes there by itself, also when its files or the list of shared collections are damaged.
- A shared collection whose files are gone from the browser is read from the server again instead of being deleted for everyone.
- Desktop: Settings → Network: certificate authorities, a client certificate and a proxy for requests (never HITOP Cloud). While they can't be
  used, requests fail with the reason. Certificate checks can be skipped only in the CLI (`--insecure`).
- Desktop: event streams show live (Stop ends them) and OAuth 2.0 authorization code signs in in the system browser (not in the Mac
  App Store build, whose sandbox may not listen for the answer).
- **Security, portal:** a `?server=` link no longer signs you out silently, and the sign-in page names a server that isn't HITOP Cloud.
- A collection run can be cancelled; OAuth 2.0 sign-in windows are per request and close on Cancel.

### Sync server and hitop-server

- Only known live billing statuses keep a paid plan; runs uploaded late don't alert; "SSO required" needs SSO enabled; a suspended
  GitHub App can be unsuspended without connecting again; stalled proxy streams end; the gRPC bridge reports its time limit.

### Data safety

- Web, desktop, iOS, Android: stored collections, environments or globals that can't be read are kept aside and come back from
  HITOP Cloud; before, the next sync could delete or empty them there.
- CLI and desktop: `collections.json`, `environments.json`, `globals.json`, `history.json` and `contexts.json` are written through a
  journal (`<file>.tmp`) and a cut-off write is finished at the next read; a damaged file is copied to `<file>.damaged-<time>`
  before it is replaced. Behaviour change: the desktop no longer starts over an unreadable file without keeping it.
- iOS: unsaved edits survive the app's process; nothing is written over files that can't be opened while the phone is locked.

### Lifecycle fixes (spec/STATE_MACHINES.md)

- **Security, web app:** a send or run in another tab no longer drops the secret-manager values
  a request in flight needs for masking, so its History entry can't keep a `${secret:...}` value in clear.
- Web app: a cancelled WebSocket connection or gRPC call can't change a newer one; gRPC shows
  Cancelled; deleting a request stops its send, socket and call; response panel and status chips
  carry `data-state` for tests and agents.
- `hitop ws`, desktop and the hitop-server bridge: closing ends within 5 s even when the server
  keeps sending and never answers Close.
- `hitop run`: report.json and JUnit `file` stay right when a folder has WebSocket or gRPC requests.
- Sync server: mock servers and monitors follow the plan in force (off after a lapse or refund);
  a Git sync no longer overwrites a disconnect or relink that happened during it; alert results
  are written only while queued; a SCIM PUT without `active` keeps the user's state.

### HITOP Cloud Enterprise: SCIM provisioning, self-host support package, SOC 2 readiness (C6, built, not deployed)

- **SCIM 2.0** (`/scim/v2`): an org's identity provider (Okta, Entra ID, Keycloak...) adds and
  removes members (userName = email address) and pushes groups; a group gives an org role and
  roles in the org's workspaces, set by an org admin on the portal's new SCIM page. A bearer token
  per org, created by an owner in the portal; off until one exists; Business and Enterprise on
  HITOP Cloud, every team org on a self-hosted server. SCIM gives access, never keys: someone not
  yet in a workspace shows to its owners as an accepted invite to add (`hitop sync members`, then
  `hitop sync add`, as in 1.1 and 1.2); removing someone takes out what SCIM gave and asks the
  owners to rotate. Owners are never changed by SCIM.
- **`hitop-sync-server support-bundle`**: versions, schema, redacted settings, row counts, health
  counts and scrubbed error lines in one file to send to support; never customer data or secrets.
- **Signed image** `ghcr.io/bohdaq/hitop-sync-server:<version>` (SQLite and Postgres) with each
  release, signed with cosign keyless and an SBOM attestation; the Dockerfile builds from the
  repository root. **Upgrade notes** per release: `sync-server/UPGRADE_NOTES.md`.
- Drafts (not in force): security questionnaire answers and the enterprise agreement template
  (support, upgrade windows, indemnity; AGPL stays the licence). SOC 2 Type 1 control → evidence
  map with the open owner decisions: `cloud/soc2-type1-readiness.md`.
- Sync server: migration 10 (`scim_tokens`, `scim_users`, `scim_groups`, `scim_group_members`,
  `scim_group_workspaces`, `scim_grants`). No new setting. Older clients keep working unchanged.

### HITOP Cloud Business: SSO per organization, signed audit export and daily anchors, admin console (C5, built, not deployed)

- **Single sign-on per organization**: an org claims its domains (a DNS TXT record
  `_hitop-verify.<domain>`, checked over DNS over HTTPS) and brings its own OpenID Connect
  provider (portal → Single sign-on). Its provider signs in only addresses of its verified
  domains; "SSO required" turns every other sign-in off for them. The client secret is sealed at
  rest under the server's host key. Sign in with `hitop sync login --sso --email <work address>`
  (1.1 and 1.2 clients too). Off unless the server has a host key (`HITOP_SYNC_HOST_KEY`); the
  hosted test server keeps it off.
- **Signed audit export and daily anchors**: `hitop sync audit --export --org <org>` downloads
  every chain of the org as signed JSON lines; once a day the server signs the org's chain heads
  and mails them to the owners (public anchors are opt-in). `hitop sync audit --verify --anchor
  <anchor.json>` (or `--file <export>` offline) recomputes the chains and catches a log rewritten
  after the anchor was sent. The server's audit key is pinned on first use.
- **Admin console** (portal → Admin): every workspace of the org with its people, every member's
  device; transfer a workspace's ownership, ask its owners to rotate the key, take a lost device out
  of the org's workspaces (its personal and other orgs' workspaces untouched). `hitop sync rotate` rotates a workspace's key (owners); status, pull and push say when
  an admin asked for it.
- **Business plan** ($20 per seat a month billed yearly, $240 a seat; $25 monthly; confirmed) sold through
  Stripe once its prices exist (lookup keys `business_yearly`/`business_monthly`); drafts of the SLA and a
  support page: one address for everyone, support@hitop.rws8.tech, best effort with Business
  answered first, no response-time promise (not in force yet). Migration 11
  (`workspace_excluded_keys`) keeps a removed device out of the org's workspaces.
- Sync server: migration 9 (`org_sso`, `org_domains`, `org_audit_settings`, `audit_anchors`,
  `workspaces.rotation_requested_at|_by`); new settings `HITOP_SYNC_HOST_KEY[_FILE]`,
  `HITOP_SYNC_DNS_URL`, `HITOP_SYNC_AUDIT_ANCHORS`. Older clients keep working unchanged.

### HITOP Cloud: run history and alerts from your own runners, shared environment values (C4, built, not deployed)

- **Run history**: `hitop run <folder> --sync-report` (as a member, or in CI with
  `HITOP_SYNC_RUNNER`) and `hitop sync report <report.json>` upload a run to the workspace: a
  status row (passed or failed, timing, counts, the collection's and environment's names) and the
  full report sealed end to end with the workspace key. `hitop sync runs [--json] [--id <run>]`
  lists the history and opens a report on your computer; the Sync page has **Run history**, the
  portal lists the status rows. `hitop schedule --sync` adds the upload (cron: `--sync-report
  --sync-secrets`; GitHub: a step after the Action, for hitop after 1.2). HITOP never runs your
  collections on its machines.
- **Alerts** when a collection and environment fail, pass again or miss a run: mail to members,
  a JSON webhook, Slack (`hitop sync alerts`, Run history → Alert settings, the portal; owners).
  Never a response, body or secret value; failed request names only if the owners allow them.
  Plans: Free keeps status rows 7 days with mail alerts; sealed reports and webhooks from Pro
  (30 days); Slack from Team (90 days); Business a year.
- **Shared environment values** (opt-in, end to end): `hitop sync secrets share --env prod`
  seals an environment's secret values for the trusted devices of the owners and editors
  (`--viewers`, `--runner` to add more); `hitop run --sync-secrets` and the app use them under your
  own values. New members and devices get them in the step that adds them; removing someone
  re-keys them (and says to rotate what that person saw). Secret values still never go into the
  files, and never sync unless you share them.
- hitop-sync-crypto 0.5.0: `seal_run`/`open_run`, `seal_share`/`open_share`,
  `seal_share_wrap`/`open_share_wrap` (`vectors/shared.json`), also in hitop-wasm.
- Sync server: migration 8 (`runs`, `alert_settings`, `alert_state`, `alert_deliveries`,
  `env_shares`, `env_share_wraps`), `/v1/workspaces/:ws/{run-policy,runs,alerts,alert-deliveries,
  env-shares}`, the hourly retention purge and missed-run check, an alert delivery worker.
  Settings `HITOP_SYNC_MAX_RUN_BYTES`, `HITOP_SYNC_RUN_RETENTION_DAYS`,
  `HITOP_SYNC_ALERTS_PER_HOUR`, `HITOP_SYNC_ALERT_WEBHOOKS`.

### HITOP Cloud: paid plans through Stripe Managed Payments (C3, built, not live)

- **Buy Pro, Team or Business in the portal** (Plan page): Pro for one person's account, Team
  and Business per seat for an organization, yearly or monthly, plus applicable tax. Stripe is the
  merchant of record (Stripe Managed Payments: the checkout says "Sold through Link"; Stripe
  handles VAT and sales tax and sends the receipts); HITOP never sees the card. **Manage billing**
  opens Stripe's customer portal (payment method, invoices, cancel). Admins change seats on the
  Plan page: more seats are invoiced at once (prorated); fewer take effect at once with no credit,
  and the lower price starts at the next renewal. (First built for Lemon Squeezy; moved to Stripe
  on the owner's decision of 2026-11-03 before anything was sold.)
- **14-day Team trial**, no card, once per organization, account and company email domain.
- **Nothing is ever deleted by a plan.** A failed payment shows a banner while Stripe
  retries; when the plan ends (expired, unpaid, paused, refunded or a trial over) Free limits
  apply: new workspaces, people or uploads beyond them are refused, everything stored stays
  readable.
- A refused create in the portal links **See plans**; the web app's Sync page shows **Manage
  plan** (not in the desktop app: no purchase links there).
- Site: the pricing page lists HITOP Cloud (Free, Pro $6, Team $10 per seat, Business $20, prices
  until the store shows the final ones) next to the free apps; the home page and privacy policy
  no longer say there is no sync; the security page and the terms, Cloud privacy notice, DPA, SLA
  and sub-processor list are drafts awaiting review (not linked yet).
- Sync server: `src/billing.rs`, migration 7 (`billing_events`, `trials`, the provider's ids on
  `entitlements`), `POST /v1/billing/stripe` (signed webhook events), `/v1/orgs/:org/billing*`,
  commands `billing-events` and `billing-link`. Settings `HITOP_SYNC_STRIPE_SECRET_KEY`,
  `HITOP_SYNC_STRIPE_WEBHOOK_SECRET` (prices by lookup key, `HITOP_SYNC_STRIPE_PRICE_*` overrides) and
  `HITOP_SYNC_TRIAL_DAYS`; billing stays off on a self-hosted server.

### hitop sync: normal sign-in and sign-up (HITOP Cloud C1b)

- **Email and password.** `hitop sync signup --email you@example.com` (or **Create account** on
  the Sync page and in the portal) makes an account with a password, confirmed by a mailed code.
  `hitop sync login --email ...` now asks for the password (`--password-stdin` for scripts); the
  mailed code is `--code` (alone it mails one, as `login --email` did before). Forgot it:
  `hitop sync password forgot` / `reset`; change it: `hitop sync password set`.
- **The password unlocks your keys on a new computer.** It never leaves the device: hitop derives
  an auth key the server keeps only as a slow hash, and a second key that seals your device's
  keys (the same key bundle as the recovery phrase). Sign in with it on a new computer and it
  becomes your device again, so teammates trust nothing new. A reset by mail can't open the old
  bundle: hitop says so before and after, and the recovery phrase or another device gets the
  keys back (`hitop sync password unlock` once a device sealed them again).
- **Continue with Google / Continue with GitHub** (`hitop sync login --google|--github`, buttons on
  the Sync page and the portal) where the server offers them; they sign in but don't unlock keys.
- hitop-sync-crypto 0.4.0: `derive_password_keys`, `PasswordKdf` (Argon2id + HKDF), test vectors
  in `vectors/password.json`. Additive: released 1.1 and 1.2 clients work unchanged.
- Sync server: migration 6 (passwords), `/v1/auth/password/*`, `/v1/auth/{google,github}/*`,
  `GET /v1/auth/methods`, `POST /v1/me/password`. Settings `HITOP_SYNC_PASSWORDS`,
  `HITOP_SYNC_PASSWORD_PEPPER[_FILE]`, `HITOP_SYNC_GOOGLE_CLIENT_ID/SECRET`,
  `HITOP_SYNC_GITHUB_CLIENT_ID/SECRET`.

## 1.2.0 (2026-11-02)

### Same Content-Type on every surface

- `hitop run`, `hitop send`, `hitop requests send`, `hitop snippet`, `hitop mcp` and the iOS
  companion (HitopKit) now do what the web app and desktop have done since 1.1.0: a POST, PUT or
  PATCH with a raw body and no `Content-Type` header is sent with `application/json`,
  `application/xml`, `text/html` or `text/plain`, decided from the body as sent. A header of the
  request's own (or one its pre-request script sets) wins; nothing is written to the collection.
  Post-request scripts see the header in `pm.request`, and snippets show it.
- A URL without a scheme is sent with `https://` (`http://` for `localhost`, `127.x.x.x`,
  `0.0.0.0` and `[::1]`) in the CLI, MCP and HitopKit too, so `base: api.example.com` works in
  every app. Anything else that isn't a URL fails before sending with
  `"<url>" isn't a URL. Enter a full URL, such as https://api.example.com/users`.
- One implementation: hitop-core `sending` (the web app and desktop reach it through hitop-wasm;
  HitopKit follows it), specified in `spec/sending.md` with test vectors in
  `spec/vectors/send.json`. Collection format v1 is unchanged.
- Behaviour change for CLI users: a run that sent a raw body without `Content-Type` now sends one.
  Add your own `Content-Type` header to keep a server that rejects the detected one happy.

### hitop sync: authenticated workspace keys

- Workspace keys are now handed out with authenticated wraps (HPKE Auth mode, made with the
  sending device's key, the one whose fingerprint people compare). Every client (CLI, desktop, web
  app) uses a key only when a device it trusts made the wrap, never takes a different key for an
  epoch it already has, and notices when the server hides a key rotation. A malicious sync server
  can no longer give a new member a workspace key of its own choosing.
- Invite codes carry the inviter's key fingerprint (`<code>.<fingerprint>`), so the invitee's
  hitop checks who sent the key; `hitop sync invite` prints it (also for mailed invites, to send
  yourself). A key from a device you haven't trusted is refused with its fingerprint:
  `hitop sync trust '<fingerprint>'`, or "Trust this device…" on the Sync page.
- Workspaces shared with 1.1 keep working, with a warning; the owner's next sync upgrades their
  keys. hitop 1.1 can't read the new keys: everyone in a shared workspace updates to 1.2, and the
  sync server must be updated first. Runner credentials made with 1.2 need a 1.2 image; 1.1
  credentials keep working with a warning.
- `hitop-sync-crypto` 0.2.0 (new API: `seal_wrap`, `open_wrap`, `accept_wraps`), test vectors
  `vectors/v2.json`. Design: `sync-server/THREAT_MODEL.md`.
