# HITOP Cloud operations log

Every deploy, configuration change on the VM, access grant or removal, restore drill and incident,
newest last (change management and incident response policies, `policies/`). One entry each:
date (UTC), who, what, the commit, the checks run after it.

## 2026-11-02 C1 built, not deployed yet

- Who: agent. What: HITOP Cloud C1 on `main` (migration 4: organizations, plans, entitlements,
  usage, access tokens; `/v1/orgs`; plan limits behind `HITOP_SYNC_LIMITS=plans`; the portal in
  `cloud/portal/`; these policies). Not deployed: the deploy of the 1.2 sync server comes first
  (spec/CLOUD_SERVICE.md C1 "Needs").
- Deploy steps (for the entry below): spec/CLOUD_SERVICE.md section 9, C1 status.

## 2026-11-02 C1 deployed to the test server (14:42 UTC)

- Who: agent. Commit: 2049e95 (sync server and portal). Before it, the 1.2 sync server (c1d5e3c,
  no migration) and the 1.2.0 site and web app (b1233c3) were deployed the same day.
- Sync server: `install.sh` backed up `sync.db`, the binary and `/etc/hitop-sync/env` (`.bak-<ts>`
  next to each), added `HITOP_SYNC_LIMITS=plans` and `HITOP_SYNC_PORTAL_URL=https://hitop.rws8.tech/cloud/`
  (the `cloud.` host waits for DNS), restarted. Migration 4 applied: schema version 4.
- Checks: `over-limits` on a copy of the database: 0 over a limit. People (users with
  `runner_of = ''`) 1 = personal orgs 1. No error or panic in the journal. `/healthz` on
  sync.hitop.rws8.tech 200.
- Portal and site: `deploy/deploy.sh` from 2049e95. hitop.rws8.tech `/`, `/app/`, `/cloud/`,
  `/cloud/healthz` 200; rws8.tech and lit.rws8.tech 200.
- Not done: the `hitop-cloud` rws route and the `[acme]` name for cloud.hitop.rws8.tech wait for
  the owner's DNS record (C0).

## 2026-11-03 C2 built, not applied

- Who: agent. What: the C2 hardening on `main` (spec/CLOUD_SERVICE.md C2 status): `migrate-db`,
  `db-stats`, `dump`; Postgres setup, cutover and rollback scripts; sandboxed units and resource
  limits; disk/backup alerts; encrypted off-site backups and the restore drill; recovery phrases
  (migration 5); request rate limits; `cloud/RUNBOOK.md`; `cloud/status/`. Tested on CI (job
  `ops`, Postgres and LocalStack S3, ubuntu:24.04), nothing run on the VM.
- Apply: `cloud/RUNBOOK.md` "Apply C2", one entry here per step (with the cutover report).
- Waiting for the owner: bucket + write-only key + lifecycle rule, age key, uptime checker,
  `status.` DNS, write-freeze time, alert address.

## 2026-11-03 C2 applied to the test server, without backups and uptime (09:24–09:29 UTC)

- Who: agent, owner's go-ahead ("for now we won't do backups, also uptime, you can switch now").
  Server binary from c11a366 (`--features postgres`); alert script fix ALERT_SMTP_TLS_NAME on top.
- 1 Binary: `install.sh` backed up `sync.db.bak-20261103-092431`; `/healthz` schema 5; 0 over a limit.
- 2 Hardening: units sandboxed (exposure 1.4), MemoryMax 1 GiB, CPU 100 %, IO weight 50.
- 3 Alerts: `/etc/hitop-sync/alert.env` (0600) to bohdaq@gmail.com through the local submission
  port with the server's noreply account and `ALERT_SMTP_TLS_NAME=mail.rws8.tech` (the certificate
  name; the first test mail failed on it). One test mail sent; timer every 15 min.
- 4 Postgres 16, cluster `16/hitop`, socket only, port 5433, limits drop-in; the package's
  `16/main` stopped and disabled.
- 5 Cutover: report `/root/cutover-2026-11-03.txt`; write freeze 3 s; 10 rows in 20 tables,
  counts and content hashes equal; audit chain 1, 0 broken; backups
  `sync.db.pre-pg-20261103T092813Z`, `env.bak-20261103T092813Z`. `/healthz`
  `{"database":"postgres","ok":true,"schema":5}`.
- Checks: hitop-sync, hitop-server, postgresql@16-hitop, disk-alert timer active; rws8.tech,
  hitop.rws8.tech (`/`, `/cloud/`), lit.rws8.tech, mail.rws8.tech 200; `rws --check` OK (rws untouched).
- Not done (owner: later): 6 backups, 7 restore drill, 8 uptime checker and status page. Until
  backups run, the only copies are the SQLite snapshots above; rollback: `rollback-postgres.sh`.

## 2026-11-03 C1b built, not deployed (normal sign-in and sign-up)

- Who: agent. What: passwords (sign-up confirmed by a mailed code, sign-in, forgot/reset, change;
  the password unlocks the key bundle on a new device), "Continue with Google" and "Continue with
  GitHub", in the server, the CLI, the web app and desktop Sync page and the portal. Migration 6
  (additive: `password_credentials`, `password_tokens`, `server_secrets`; tested on SQLite and
  Postgres). Nothing applied on the VM.
- Deploy (when told): build `--release --locked --features postgres` (the test server runs on
  Postgres since this morning); a dump first (`hitop-sync-server dump /root/pre-c1b-<ts>`, the
  backup timer isn't on), then `install.sh` (RUNBOOK "Deploy a new sync server version");
  `/healthz` must say schema 6; then `deploy/deploy.sh` for the web app and the portal.
  Password sign-in works with no new setting (mail is already configured). Optional:
  `HITOP_SYNC_PASSWORD_PEPPER_FILE` (root-only file, 32 random bytes base64). Google/GitHub stay
  off until the owner registers the apps and their ids and secrets go into `/etc/hitop-sync/env`
  (`HITOP_SYNC_GOOGLE_CLIENT_ID/SECRET`, `HITOP_SYNC_GITHUB_CLIENT_ID/SECRET`; redirect URIs
  `https://sync.hitop.rws8.tech/v1/auth/google/callback` and `.../github/callback`).

## 2026-11-03 C1b deployed to the test server (10:55–11:05 UTC)

- Who: agent. What: 6ae47c9 (`--features postgres`). Dump first: `/root/pre-c1b-20261103T…Z`
  (`sync.pgdump`, 10 rows). A first try loaded `/etc/hitop-sync/env` with `. env`: the `&` in
  the Postgres URL cut it, so `dump` used the default `sqlite:hitop-sync.db` and wrote an empty
  dump; the stray files (`/home/ubuntu/hitop-sync.db*`, the empty dump) were removed. The
  service itself was never affected (systemd reads the file literally).
- `install.sh`: `/healthz` `{"database":"postgres","ok":true,"schema":6}`; 0 over a limit;
  `/v1/auth/methods` password on (signup, reset), Google and GitHub off (no client ids yet).
- `deploy/deploy.sh`: site, web app (Sync page "Forgot password"), portal; `/`, `/terms/`,
  `/cloud/`, `/cloud/healthz` 200; rws8.tech, lit.rws8.tech, mail.rws8.tech 200.

## 2026-11-03 C3 built, not deployed (Lemon Squeezy billing, pricing, legal drafts)

- Who: agent. What: billing in the sync server (`src/billing.rs`, migration 7: additive, SQLite
  and Postgres; `billing_events`, `trials`, three columns on `entitlements`), the portal's Plan
  page (buy, seats, trial, Manage billing, banner), the Sync page's Manage plan link, the pricing
  page, home and privacy copy, the security page and legal drafts (noindex, unlinked). Nothing
  applied on the VM; billing stays off there until the owner's store exists.
- Deploy (when told): a dump first, then the usual version deploy (`--features postgres`,
  RUNBOOK "Deploy a new sync server version"); `/healthz` must say schema 7 (8 if C4 ships in the
  same binary). With no `HITOP_SYNC_LS_*` set nothing changes for anyone (`/v1/orgs/<org>/billing`
  answers `enabled: false`, and the Team trial is off too: it opens with billing). Then `deploy/deploy.sh` for
  the site and the portal. Billing: RUNBOOK "Billing (Lemon Squeezy, C3)" once the owner's test
  store gives the store id, variant ids, API key and webhook secret.

## 2026-11-03 C3 and C4 deployed to the test server (13:08–13:15 UTC)

- Who: agent. What: acf2b84 (`--features postgres`; CI 41634478273 green). Dump first:
  `/root/pre-c3c4-20261103T130805Z` (postgres, 10 rows).
- `install.sh`: `/healthz` `{"database":"postgres","ok":true,"schema":8}` (migrations 7 and 8);
  0 over a limit. Billing off (no `HITOP_SYNC_LS_*`): `/v1/billing/lemonsqueezy` 404, no trial.
  install.sh's own health check ran before the restart finished and printed a connect error;
  the server was up a second later.
- `deploy/deploy.sh`: site (pricing with Free/$6/$10/$20, `/security.html` and `/legal/*` as
  noindex drafts), web app (run history, shared values), portal (Plan page, run history); `/`,
  `/pricing.html`, `/security.html`, `/cloud/` 200; rws8.tech, lit.rws8.tech, mail.rws8.tech 200.

## 2026-11-03 C5 deployed to the test server

- Who: agent. What: c7d43aa (`--features postgres`; CI 41657398691 green). Dump first:
  `/root/pre-c5-<ts>` (postgres, 10 rows).
- `install.sh`: `/healthz` schema 9; 0 over a limit. `HITOP_SYNC_HOST_KEY` and
  `HITOP_SYNC_DNS_URL` unset (Q15), so per-org SSO answers `org_sso_off`; `/v1/auth/methods`
  unchanged (`sso: null`). Business variants unset: not sold.
- `deploy/deploy.sh`: site (`/legal/support.html` draft), portal (Admin, Single sign-on, Audit
  pages); `/`, `/pricing.html`, `/cloud/` 200; rws8.tech, lit.rws8.tech, mail.rws8.tech 200;
  `rws --check` OK.

## 2026-11-03 Stripe billing, C6 and the owner's C5 decisions deployed to the test server (18:00 UTC)

- Who: agent. What: 7025f8d (`--features postgres`; CI 41680016900 green). Dump first:
  `/root/pre-c6-<ts>` (postgres, 12 rows).
- `install.sh`: `/healthz` schema 11 (migration 10 SCIM, 11 org-only device exclusion); the owner
  put the Stripe sandbox secret key and webhook signing secret in `/etc/hitop-sync/env`, so
  billing is on in test mode: unsigned `POST /v1/billing/stripe` 401. SCIM off until an org
  owner creates a token; per-org SSO still off (no host key).
- `deploy/deploy.sh`: site ("Sold through Link", "plus applicable tax"), portal; `/`,
  `/pricing.html`, `/cloud/`, `/cloud/healthz` 200; rws8.tech, lit.rws8.tech, mail.rws8.tech 200.
- Not done: the `hitop-cloud` rws route and the `cloud.hitop.rws8.tech` ACME name (DNS A
  records for `cloud.` and `status.` now point at the VM). The front rws config also serves mail
  and the other sites, so the owner applies it (deploy/README.md step 2–3, snippet in
  deploy/rws-routes.toml). `status.` waits for a decision: check.sh is meant to run off the VM.

## 2026-11-04 cloud.hitop.rws8.tech served (06:03 UTC)

- Who: agent, with the owner's permission for this one front rws change. What: the `hitop-cloud`
  route from deploy/rws-routes.toml (before the "Docs moved under /docs/" comment) and
  `"cloud.hitop.rws8.tech"` appended to `[acme] domains`. Backup
  `/etc/rws/rws.config.toml.bak-20261104T060321Z`; `rws --check` OK.
- Certificate: `cert.pem`/`key.pem` moved to `.bak-20261104T060321Z`, rws restarted; the new
  certificate (notBefore 2026-11-04 05:05 UTC) has 13 names including cloud.hitop.rws8.tech; mail
  TLS on :465 serves it.
- hitop-sync: `/etc/hitop-sync/env` backed up (`env.bak-20261104T060321Z`),
  `https://cloud.hitop.rws8.tech` appended to `HITOP_SYNC_ALLOWED_ORIGINS` and
  `HITOP_SYNC_RP_ORIGINS`, restarted: `/healthz` schema 11; CORS preflight from that origin 204.
- Checks: https://cloud.hitop.rws8.tech/ ("HITOP Cloud") and `/healthz` 200; rws8.tech,
  www.rws8.tech, hitop.rws8.tech, sync.hitop.rws8.tech/healthz, lit.rws8.tech, git.rws8.tech,
  mta-sts 200; php demo 302 to its login, then 200.
- Rollback: restore both `.bak-20261104T060321Z` files (config, cert/key) and restart rws.
- `HITOP_SYNC_PORTAL_URL` unchanged (the `/cloud/` path still answers).

## 2026-11-04 Portal sign-in redesign, Google and GitHub sign-in on

- Who: agent (portal), owner (deploy install step, OAuth apps, keys). What: 93fc033 (centered
  sign-in card, no sync server field; `?server=` for self-hosted), deployed with
  `deploy/deploy.sh`; cloud.hitop.rws8.tech, hitop.rws8.tech, `/app/`, rws8.tech, lit.rws8.tech 200.
- The owner made a GitHub OAuth app and a Google client (Auth Platform published, External) with
  callbacks `https://sync.hitop.rws8.tech/v1/auth/{github,google}/callback`, and put their ids and
  secrets in `/etc/hitop-sync/env`. `/v1/auth/methods`: github true, google true; both authorize
  URLs accepted by the providers (302 to their sign-in). The owner signed in with each.

<!-- Next entry (template): record: commit, backup file names (sync.db.bak-<ts>), the row
counts before and after (users, workspaces, members; orgs with personal_of <> '' = users with
runner_of = ''), `hitop-sync-server over-limits` output (0 over a limit), curl of /healthz on sync
and on hitop.rws8.tech/cloud/healthz. -->

## 2026-11-03 C4 built, not deployed (run history, alerts, shared environment values)

- Who: agent. What: HITOP Cloud C4 on `main` (spec/CLOUD_SERVICE.md C4 status): run history from
  the customer's own runners (plaintext status rows and reports sealed with the workspace key),
  alerts (mail, webhook, Slack; missed runs), opt-in shared environment values sealed for the
  devices the sharer picks; hitop-sync-crypto 0.5.0; migration 8 (`runs`, `alert_settings`,
  `alert_state`, `alert_deliveries`, `env_shares`, `env_share_wraps`; tested on SQLite and
  Postgres). Nothing applied on the VM.
- Deploy (when told, with or after C3's migration 7): a dump (`hitop-sync-server dump
  /root/pre-c4-<ts>`), then `install.sh` with the `--features postgres` build (RUNBOOK "Deploy a
  new sync server version"); `/healthz` must say schema 8; then `deploy/deploy.sh` for the web app
  and the portal. No new setting needed; optional `HITOP_SYNC_MAX_RUN_BYTES`,
  `HITOP_SYNC_RUN_RETENTION_DAYS` (plans set retention on HITOP Cloud), `HITOP_SYNC_ALERTS_PER_HOUR`.
  After it: `hitop-sync-server db-stats` lists the new tables; `over-limits` still 0.

## 2026-11-03 C5 built, not deployed (SSO per org, audit export and anchors, admin console, Business)

- Who: agent. What: HITOP Cloud C5 on `main` (spec/CLOUD_SERVICE.md C5 status): 59dea46 (server,
  migration 9: `org_sso`, `org_domains`, `org_audit_settings`, `audit_anchors`,
  `workspaces.rotation_requested_at|_by`; tested on SQLite and Postgres), a87841e (CLI), 9cbed61
  (portal), then site drafts and docs. Nothing applied on the VM.
- Deploy (when told): a dump (`hitop-sync-server dump /root/pre-c5-<ts>`), then `install.sh` with
  the `--features postgres` build; `/healthz` must say schema 9; `deploy/deploy.sh` for the site
  (SLA and support drafts, noindex) and the portal. **Leave `HITOP_SYNC_HOST_KEY` and
  `HITOP_SYNC_DNS_URL` unset** (owner decision Q15: no SSO on the test server; every per-org SSO
  endpoint answers 404 `org_sso_off`). No other setting is required; Business stays unsold until
  `HITOP_SYNC_LS_VARIANT_BUSINESS_*` exist; daily anchors run only for Business orgs (none there).
  After it: `db-stats` lists the four new tables; `over-limits` still 0.

## 2026-11-03 C3 billing moved to Stripe Managed Payments, not deployed

- Who: agent, on the owner's decision of 2026-11-03 (spec/CLOUD_SERVICE.md "Later decisions"):
  Stripe Managed Payments (Stripe is the merchant of record) replaces Lemon Squeezy, which was
  deployed with billing off and never sold anything. What: `sync-server/src/billing.rs` on Stripe
  (Checkout Sessions with `managed_payments[enabled]=true`, `POST /v1/billing/stripe`, prices by
  lookup key, pinned `Stripe-Version: 2026-10-28.endive`), the Lemon Squeezy route and code
  removed; no migration (migration 7's `ls_*` columns hold the Stripe ids); portal, site and docs
  say Stripe. Nothing applied on the VM.
- Deploy (when told): the usual `install.sh` with the `--features postgres` build; `/healthz` still
  says the same schema. No `HITOP_SYNC_STRIPE_*` set = billing stays off exactly as today
  (`/v1/billing/stripe` 404, no trial); the old `HITOP_SYNC_LS_*` lines in `/etc/hitop-sync/env`
  (if any) are ignored and can go. Billing on: RUNBOOK "Billing (Stripe Managed Payments, C3)".

## 2026-11-03 C6 built, not deployed (SCIM, support bundle, signed image, SOC 2 readiness)

- Who: agent. What: HITOP Cloud C6's code parts on `main` (spec/CLOUD_SERVICE.md C6 status):
  SCIM 2.0 per org (`/scim/v2`, tokens and group roles in the portal's SCIM page), migration 10
  (`scim_tokens`, `scim_users`, `scim_groups`, `scim_group_members`, `scim_group_workspaces`,
  `scim_grants`; tested on SQLite and Postgres), `hitop-sync-server support-bundle`,
  `sync-server/UPGRADE_NOTES.md`, the signed image workflow (`release-sync-server.yml`, runs on
  the next `cli-v*` tag; no tag pushed), two legal drafts (security questionnaire, enterprise
  agreement template) behind DRAFT, `cloud/soc2-type1-readiness.md`. The US region and own host
  are not built (Q18). Nothing applied on the VM.
- Deploy (when told): a dump (`hitop-sync-server dump /root/pre-c6-<ts>`), then `install.sh`
  with the `--features postgres` build; `/healthz` must say schema 10; `deploy/deploy.sh` for
  the site (two more drafts, noindex) and the portal (SCIM page). No new setting. After it:
  `db-stats` lists the six new tables (0 rows), `over-limits` still 0, and `support-bundle
  --out /root/bundle-<ts>.json` runs (read it; delete it after).

## 2026-11-04 Sandbox refund check; `billing-events` fixed on Postgres, not deployed

- Who: agent, with the owner's sandbox purchases (Pro on the personal org, Team on testCo, 1 → 3
  seats). The owner fully refunded the Pro charge; the portal still says "pro".
- Stripe (sandbox, read only): Pro and Team are on different customers; the webhook endpoint
  (`2026-10-28.endive`) is subscribed to all nine events incl. `charge.refunded`; the refund event
  was delivered with a 2xx (`pending_webhooks: 0`) and nothing for the Pro subscription came after
  it. So the customer-collision theory doesn't hold. A refund keeps `plan = pro` and sets
  `status = refunded` (Free limits) by design, so "pro" in the plan heading and org list is
  expected; the server's outcome is not confirmed yet.
- Found: `hitop-sync-server billing-events` failed on Postgres ("error serializing parameter 0":
  `$1 = 0` makes Postgres type `$1` int4, we bind an i64). Fixed in `billing::list_events` (no
  parameter), `tests/postgres.rs` now runs both forms; the whole workspace and the Postgres suite
  pass. Deploy: the usual `install.sh` with the `--features postgres` build; no schema change.

## 2026-11-04 f3f4038 deployed; the sandbox refund was applied

- Who: owner ran the commands, agent prepared them. What: `f3f4038` (`--features postgres` release
  build, sha256 163c0408aa707e1b…) via `install.sh`, after `hitop-sync-server dump
  /root/pre-deploy-<ts>`. Checks: `/healthz` ok, Postgres, schema 11; `/sync.db` 404;
  `over-limits` on the live database 0.
- `billing-events` now works on Postgres: 9 deliveries. `charge.refunded` (the Pro refund) is
  `applied` to `personal-0f3afdf2-…` / `sub_1UY1aI…`. The server was right all along: the org is
  `status = refunded` (Free limits) and keeps `plan = pro` by design, which the portal shows as
  "pro" in the org list and the plan heading. The first-purchase `invoice.paid` events are
  `superseded` (they arrive before the subscription is tied to the org; they change nothing there).

## 2026-11-04 Portal f6090db deployed: plans on Free limits say so

- Who: owner ran the commands, agent prepared them. What: `f6090db` portal build only (the site
  untouched): `/var/www/hitop/cloud/` backed up to `cloud.bak-<ts>`, then replaced. A paid plan on
  Free limits (refunded, ended, unpaid, paused, not paid yet) now reads "free (pro refunded)" in
  the organizations list, the org page and the plan heading; the plan itself is unchanged.
  Checks: portal e2e 90/90 before the deploy; `https://cloud.hitop.rws8.tech/` 200 from the VM.

## 2026-11-04 Sandbox failed-payment test (testCo, Team)

- Who: owner set card 4000 0000 0000 0341 in the billing portal; agent made the seat calls through
  the Stripe API (sandbox) as the portal's seats endpoint does.
- 3 → 4 seats with `always_invoice` + `error_if_incomplete` (our server's call): `card_declined`,
  subscription unchanged at 3, no event our webhook handles. Then the same with
  `allow_incomplete`: subscription `past_due` at 4 seats, invoice GO9298R9-0004 ($14.73) open,
  Stripe retries it (next ~2026-11-06). `customer.subscription.updated` (past_due) and
  `invoice.payment_failed` delivered (2xx); the portal shows the "payment failed" banner, plan
  still Team.
- Left: cancel the sandbox Pro and Team subscriptions (owner's go-ahead).

## 2026-11-04 Finding: one Stripe webhook got a 502 from the front rws

- `evt_1UY30R…` (`customer.subscription.updated`, the owner's card change, 12:09:31 UTC): the
  front rws access log has `POST /v1/billing/stripe` → 502 at 12:09:32; the sync server logged
  nothing (it never got the request). Cause (rws source): the proxy keeps idle upstream
  connections for 60 s (`rws-proxy` pool `DEFAULT_IDLE_TIMEOUT`) and retries a dead one only for
  idempotent methods; the backend (the sync server, an rws app) closes idle keep-alive
  connections after 30 s (`http1_async::READ_TIMEOUT`). A POST on a connection idle 30–60 s gets
  a 502. Here a portal call at 12:08:53 left the connection; Stripe's POST came 39 s later.
- Impact: Stripe retries webhooks (this one will be `stale`, harmless); a portal POST (checkout,
  seats) can also get a 502 in that window, and the request never reached the server (nothing
  changed; retrying works). Fix belongs in rws; not changed yet.
- Fix in rws `1cb35dc2` (main, unreleased): pooled upstream connections are checked with a
  non-blocking peek before reuse and skipped when the backend closed them (any method, plain and
  TLS, sync and async forwarders); the pools keep idle connections 25 s. The VM's front rws
  (18.26.0) still has the bug until a release and an upgrade (owner's go-ahead).

## 2026-11-04 Sandbox subscriptions cancelled

- Who: agent, on the owner's go-ahead (Stripe sandbox API). What: `sub_1UY1aI…` (Pro, personal org,
  refunded) and `sub_1UY1tq…` (Team, testCo, past_due, open test invoice GO9298R9-0004) cancelled
  at once. Both `customer.subscription.deleted` events delivered (2xx): the orgs end on Free
  limits, nothing deleted. The sandbox test list (purchase, seats, refund, failed payment, cancel)
  is done.

## 2026-11-04 Front rws upgraded to 18.28.1 (the webhook 502 fix)

- Who: owner ran `~/rws-upgrade-18.28.1.sh` (prepared by agent: checksum, version and
  `--check` before install, old binary kept as `/usr/local/bin/rws.18.27.2`). Checks: rws
  active, 18.28.1; rws8.tech (after the restart), hitop, sync, cloud, git all 200; sync
  `/healthz` ok (Postgres, schema 11). The fix on the VM: a GET to the sync server, 35 s idle
  (over its 30 s keep-alive), then a POST to `/v1/billing/stripe` → 401 from the sync server
  (bad signature), not 502. Rollback: `sudo install -m 0755 /usr/local/bin/rws.18.27.2
  /usr/local/bin/rws && sudo systemctl restart rws`.

## 2026-11-04 lit-material 1.0.0 deployed (site, web app, portal, hitop-server)

- Who: owner ran `~/hitop-deploy/out/run-deploy.sh` (agent built `deploy/build.sh` at b93b759 and
  staged it). What: `1c81731` (every `@lit-material` package 1.0.0) plus hitop-server from main.
  Checks: `/`, `/app/`, `/terms/`, `/privacy.html`, `/cloud/`, `/cloud/healthz` and
  cloud.hitop.rws8.tech 200; proxy ok; rws and hitop-server active; live index files of the site,
  web app and portal match the build. Before: portal e2e 90/90, site checks, web app unit + all 18
  e2e suites (Tauri mode). Rollback: `/var/www/hitop.bak-<ts>`, `/usr/local/bin/hitop-server.bak-<ts>`.

## 2026-11-05 C8 deployed: personal library and Git sync (11:56–12:03 UTC)

- Who: owner ran the scripts the agent staged (`~/hitop-sync-deploy/run-c8-deploy.sh`, then
  `finish-c8.sh`, which deleted itself: it held the App secrets). Before: `hitop-sync-server dump
  /root/pre-deploy-c8-<ts>` (Postgres). Sync server built at ff30d84 (`--release --locked
  --features postgres`, sha256 a4db65571c88b42f…).
- `/healthz` `{"database":"postgres","ok":true,"schema":13}` (migrations 12 `library_items`, 13
  `git_installations`/`git_links`); NRestarts 0. install.sh's health check again ran before the
  server listened and stopped the first script (service fine).
- GitHub App `hitop-cloud` (id 5626619): `HITOP_SYNC_GITHUB_APP_{ID,SLUG,CLIENT_ID,CLIENT_SECRET,
  WEBHOOK_SECRET}` in `/etc/hitop-sync/env` (backup `env.bak-20261105-120224`); key
  `/etc/hitop-sync/github-app.pem` (root 0600) through `LoadCredential` in drop-in
  `hitop-sync.service.d/30-github-app.conf`. Public webhook answers `bad_signature` unsigned (on).
  The client and webhook secrets were pasted in chat: rotate them.
- Site and web app from ff30d84 (Sync page: library switch, GitHub); `/cloud/` left as it was
  (the rebuilt portal needs rws 18.30). `/`, `/app/`, `/install.sh`, `/cloud/` 200. Backup
  `/var/www/hitop.bak-20261105-120224`.
- Not set: `HITOP_SYNC_HOST_KEY`, so the library stores no secret values yet.

## 2026-11-05 Web app: storage icons and the Save to GitHub dialog (15:57 UTC)

- Who: owner ran `~/hitop-web-b86e005/run-web-deploy.sh` (staged by agent). Site + web app from
  b86e005 (sidebar storage icons, collection page chip, one Save to GitHub dialog; Git guide
  updated); also 1cc4a44 earlier (Add repositories opens the App's install page). `/cloud/` left
  as it was. `/`, `/app/`, `/install.sh`, `/terms/collections-in-git.html`, `/cloud/` 200.
  Backup `/var/www/hitop.bak-20261105-155736`.
- 2026-11-05 later: web app from ec5dfde (owner ran `~/hitop-app-ec5dfde/run-app-deploy.sh`): Save to
  HITOP Cloud for browser-only collections, Create a new repository, numbered file preview.
- 2026-11-05 ~18:20 UTC: sync server from 7f1e3ce (owner ran `~/hitop-sync-7f1e3ce/run-sync-deploy.sh`;
  dump first): an empty GitHub repository gets a README first commit. The first try stopped at the
  dump (the App key path lives in the drop-in; script and RUNBOOK fixed). `/healthz` schema 13,
  0 over a limit. ("SMTP_URL is not set" is the over-limits check on a copy, not the service.)

## 2026-11-06 Rebuilt portal and a host key (~09:49–10:00 UTC)

- Who: owner ran `~/hitop-portal-2c2b207/run-portal-hostkey.sh`, which stopped at `rws --check`
  (`/etc/rws/admin.env` is root-only), then `finish-portal-hostkey.sh` (both staged by agent).
- Portal: `deploy/install.sh` from 2c2b207 (site, web app, lit-material portal, hitop-server on rws
  18.30 with `RWS_CONFIG_SPA_FALLBACK_ROUTES=/cloud=cloud/index.html`). Front rws: the portal CSP
  on route `hitop-cloud` (backup `rws.config.toml.bak-portal-20261106T094912Z`; the diff is only
  that block), `rws --check` OK, rws restarted. Checks: hitop `/`, `/app/`, `/cloud/`,
  `/cloud/healthz`; cloud.hitop `/`, `/orgs`, `/billing` 200; CSP header present; rws8.tech,
  lit.rws8.tech 200; mail.rws8.tech `/` 404 as configured (route `mail-other`).
- Host key: `/etc/hitop-sync/host.key` (root 0600, `openssl rand -hex 32`), passed through
  `LoadCredential` (drop-in `40-host-key.conf`, `HITOP_SYNC_HOST_KEY_FILE`); hitop-sync restarted,
  schema 13, NRestarts 0. The library now stores secret values sealed with it. Per-org SSO is
  technically on but every org is free/pro/team, so `require_plan` still refuses it (Q15 holds in
  practice). The owner keeps an offline copy of the key.

## 2026-11-06 Web app: simpler account and sharing (11:19 UTC)

- Who: owner ran `~/hitop-web-4c2ba1f/run-web-deploy.sh` (staged by agent). Site + web app from
  4c2ba1f: top-bar account menu with a needs-you badge, one-step sign-in, a Share dialog per
  collection (People / GitHub / File), Account page instead of Sync, the cloud switch in Settings →
  Privacy; guides updated. `/cloud/` left as it is. `/`, `/app/`, both guides, `/cloud/` 200.
  Backup `/var/www/hitop.bak-20261106-111952`. Before: every web and Tauri-mode e2e suite green.

## 2026-11-06 Guides move to /guides/ (~13:05 UTC)

- Who: agent ran `deploy/deploy.sh` (owner's go-ahead) from a clean tree = 06f4cf5 + 9dfc5c0
  cherry-picked, so the uncommitted webapp work and 3270de3 (minimal Account page, not yet
  deployed) stayed out. Guides at `/guides/<name>/`, hitop-server 301s `/terms/<name>.html`
  (`server/src/legacy.rs`), answer-first home lede. Checks: `/`, `/app/`, `/guides/`,
  `/privacy.html`, `/cloud/`, `/cloud/healthz` 200, `/terms/` 301 → `/guides/`, proxy ok, rws and
  hitop-server active. Deploying 3270de3 is still to do.

## 2026-11-06 Web app: minimal Account page

- /app/ only from 3270de3 (run-app-deploy.sh, backup /var/www/hitop-app.bak-*); live CSS index-MyZeSlAt.css matches the build. Guides wait for the next site deploy.

## 2026-11-06 Organizations in the app

- Sync server c8e0a4c (library collections filed under their data.org) and /app/ c8e0a4c (top-bar org switcher, environment next to Send); live CSS index-CVGPA0RH.css matches, healthz ok schema 13.

## 2026-11-06 Gaps tranche 1 deployed

- Sync server f4ad518 (hosted MCP POST /mcp, mock servers /mock/, schema 14); site + web app + hitop-server via deploy/deploy.sh (Ask AI, org create/invite, SSE /api/proxy/stream, docs page, OAuth 2.0, quick open, sample collection, which-hitop-app guide). Verified live: healthz schema 14, /mcp 401 without token, hitop-app chunk has Ask AI.

## 2026-11-13 Continue with Apple

- Pre-deploy dump /root/pre-deploy-20261113-001903. Sync server 7e63fbd (Apple sign-in, plus the 2026-11-09 fixes: SCIM PUT keeps active, alert delivery race, Git sync closing write, mocks/monitors use the plan in force), schema 17 unchanged; binary first, healthz ok, then the drop-in.
- Drop-in `/etc/systemd/system/hitop-sync.service.d/50-apple.conf` holds every Apple setting (`LoadCredential=apple-signin.p8:/etc/hitop-sync/apple-signin.p8`, `HITOP_SYNC_APPLE_PRIVATE_KEY_FILE=%d/apple-signin.p8`, client id `tech.rws8.hitop.signin`, team, key id, `HITOP_SYNC_APPLE_APP_IDS=tech.rws8.hitop`), not the env file: one-off `systemd-run` commands that load only the env file keep working. The .p8 is `/etc/hitop-sync/apple-signin.p8` (root, 0600). To turn Apple off: remove the drop-in, daemon-reload, restart.
- Site + web app + portal via deploy/deploy.sh. Verified live: `/v1/auth/methods` apple true; Apple's authorize page opens for our URL (Services ID, return URL, form_post accepted); a bogus code through the front proxy's `POST /v1/auth/apple/callback` gets `invalid_grant` from Apple (signed client secret accepted); both bundles carry the Apple button.
- 2026-11-13 00:33 UTC: the owner signed in with Apple (Share My Email): `sso_linked` to the existing account, `signin` method apple. The App ID's server-to-server notification URL is set to /v1/auth/apple/notifications.

## 2026-11-18 Sync server 330da5b: devices (schema 18) and the iOS sign-in returnTo

- Pre-deploy dump /root/pre-deploy-20261118-134910 (sync.pgdump + manifest). Sync server built at 330da5b
  (`--release --locked --features postgres`): DD3 devices (migration 18: `device_keys.last_used_at`,
  `sessions.device_key_id`, `/v1/me/devices`) and 4b19053 `hitop://sign-in` as a sign-in `returnTo` (iOS app I2).
  `install.sh`: binary + env backed up, restarted, healthz schema 18, 0 over a limit, no panic in the journal.
- Verified live: `/v1/auth/methods` unchanged (apple, github, google, email code, passkey, password);
  `POST /v1/auth/github/start` with `returnTo: hitop://sign-in` returns the GitHub authorize URL, `hitop://evil` is
  refused with the returnTo message. Rollback: `/usr/local/bin/hitop-sync-server.bak-<ts>` (migration 18 is additive).

## 2026-11-21 Account deletion (schema 19), privacy page

- Pre-deploy dump /root/pre-deploy-20261121-224608 (sync.pgdump + manifest). Sync server built at 96f90df
  (`--release --locked --features postgres`): `DELETE /v1/me {"confirm"}` (account.rs), migration 19 `apple_tokens`
  (additive). `install.sh` run by the owner: healthz schema 19, 0 over a limit. Live: `DELETE /v1/me` without a session
  answers 400 (route present), `/v1/auth/methods` unchanged. Rollback: `/usr/local/bin/hitop-sync-server.bak-<ts>` +
  `DROP TABLE apple_tokens; DELETE FROM schema_version WHERE version = 19;`.
- Site + web app + portal from 96f90df (deploy/deploy.sh without the rebuild, run by the owner): privacy page describes
  HITOP Cloud accounts and deletion, web app Account page has Delete account. All deploy checks 200/301, proxy ok.
- DB copies on the VM (`sync.db.bak-*`, `/root/pre-deploy-*`, oldest 2026-11-01) now expire after 35 days, as the
  privacy page says: `install.sh db-copies` (owner, 2026-11-21 23:42 UTC) installed `hitop-db-copies-expire.timer`
  (daily); first run deleted 0. The first copies go on 2026-12-06.

## 2026-11-24 Native Google sign-in routes (no migration), site pages

- Pre-deploy dump /root/pre-deploy-20261124-* (sync.pgdump + manifest, rc 0). Sync server built at 3a30dbe (`--release --locked --features
  postgres`), `install.sh`: healthz schema 19, 0 over a limit, no panic in the journal. `/v1/auth/methods` gains `googleNative: false`; the
  native routes answer 404 `google_native_off` until `HITOP_SYNC_GOOGLE_ANDROID_CLIENT_IDS` is set; `hitop://sign-in` still accepted,
  `hitop://evil` refused. Rollback: `/usr/local/bin/hitop-sync-server.bak-20261124-213326`.
- Site pages only (site/dist without app/ and cloud/, checked byte for byte untouched) from 3a30dbe; backup `/var/www/hitop.bak-20261124-*`.

## 2026-11-25 Portal: `?server=` links (security)

- Portal from 2f69a78 (`cloud/portal` dist only; the rest of /var/www/hitop checked byte for byte untouched; old assets kept). A `?server=`
  link asks before signing out and the sign-in page names a server that isn't HITOP Cloud: checked live in a browser.
  Backup `/var/www/hitop-cloud.bak-20261125-033333`.

## 2026-11-25 Web app: shared collections never reach the library (security)

- Web app only, from 8da867a (PR 40; the owner's OK the same day), 16:14 UTC; backup `/var/www/hitop-app.bak-20261125-161434`. Old assets
  kept; the rest of /var/www/hitop checked untouched; every file live equals the build, which passed the `shared-library` and `library` suites.
- It carries everything in the web app since 96f90df. gRPC calls with several client messages from the web need the newer hitop-server (C9).
- Not cleaned: `request_history` rows of leaked copies, and backups.
- Rollback (brings the leak back): `sudo rsync -a --delete /var/www/hitop-app.bak-20261125-161434/ /var/www/hitop/app/`.

## 2026-11-25 Leaked library copies: nothing to clean

- Owner's OK to clean up; counted first in a read-only transaction: `request_history` 0 rows, `library_items` 0 rows, `workspaces` 0, `users` 1
  (the server's own database, checked against the running process). Nothing was deleted, so no dump was taken. Postgres' counters show
  144 `request_history` rows deleted earlier; by what wasn't looked into.
- Not touched: the existing dumps (`/root/pre-deploy-*`), which may hold copies until they expire after 35 days.

## 2026-11-26 Web app: scripts isolated from the page (security)

- Web app only, from fbb2ffc (PRs 43, 44; the owner's OK), 00:51 UTC; backup `/var/www/hitop-app.bak-20261126-005141`. Old assets kept; the
  rest of /var/www/hitop checked untouched; every file live equals the build, which passed script-isolation, e2e, features, ux3, ux12, library
  and shared-library. Live check in a browser: a script before reads `method` and `url`, a script after finds no `fetch`, `localStorage`,
  `document` or `XMLHttpRequest`; no page errors.
- Rollback (brings back scripts in the page): `sudo rsync -a --delete /var/www/hitop-app.bak-20261126-005141/ /var/www/hitop/app/`.

## 2026-12-02 Published docs pages (C8, migration 20); curve25519-dalek 5.1.0

- Pre-deploy dump /root/pre-deploy-20261202-023749 (sync.pgdump + manifest, schema 19, rc 0). Sync server built at c5fdfdf (`--release
  --locked --features postgres`, curve25519-dalek 5.1.0), `install.sh`: healthz schema 20, 0 over a limit, no panic in the journal.
  `/etc/hitop-sync/env` gained `HITOP_SYNC_DOCS_URL=https://hitop.rws8.tech/docs` (copy before: `env.bak-predocs-20261202`).
- `deploy/deploy.sh` from c5fdfdf: hitop-server (forwards `/docs/<id>` to 127.0.0.1:7881), site and web app (Share dialog → Docs). Its checks
  passed, including the 301 and 410s. Live: `https://hitop.rws8.tech/docs/<unknown id>` answers the sync server's 404 with its CSP,
  nosniff and noindex headers; the preview signed out answers 401; the web app chunk with the Docs tab equals the build. No page was
  published (no data written).
- Rollback: `/usr/local/bin/hitop-sync-server.bak-20261202-*` (table `published_docs` stays, unused by the old binary); hitop-server and
  site per deploy/README.md.

## 2026-12-03 Web app and site: local crash reports (C9)

- `deploy/deploy.sh` from dca1251 (PR 65): web app (crash reports kept in the browser, offered at start, never sent), site (privacy
  page: "Crash reports stay there too"). Its checks passed (301, 410s, proxy, services active); the privacy paragraph checked live.
  No server or database change.
