# HITOP: what only the owner can do

One list for everything after C0–C9 (docs/PLAN.md). Agents never push release tags (except a CLI release the owner OKs in
the conversation), submit to a store, promote a Play track or post launch texts. Each line links to the guide with every
step. Versions are already bumped in the repository (CHANGELOG "Unreleased").

## Releases (tags)

- [ ] **Desktop 1.4.0**: push tag `desktop-v1.4.0` (release-desktop.yml: GitHub Release, self-update files; needs the
      `TAURI_SIGNING_PRIVATE_KEY` secrets). An rc first if you like: `desktop-v1.4.0-rc.1`.
- [ ] **Mac App Store 1.4.0**: build on the Mac from main and upload with Transporter; price Free and the new listing text
      first: `launch/app-store-free.md` §1–4. Check plugins once there (the app runs itself as the plugin child inside the
      sandbox; untested in a sandbox).
- [ ] **Microsoft Store**: Partner Center account, reserve "HITOP", identity variables, first upload:
      `launch/microsoft-store.md` (and its "Manual checks on Windows", plugins included).
- [ ] **Browser extensions 5.2.0**: push tag `ext-v5.2.0` (release-extensions.yml submits to the Chrome Web Store and
      Firefox Add-ons when their secrets are set). It carries the scripts isolated from the page (security, 2026-11-26),
      plugins, crash reports.
- [ ] **iOS 2.1.0**: build, upload and submit from the Mac: `ios/APP_STORE.md` (version 2.1.0, "What's new" from the
      CHANGELOG). The Mac needs `ios/HITOP/scripts/build-sync-ffi.sh xcframework` first.
- [ ] **Android 1.0.0**: Play Console steps below, then push tag `android-v1.0.0` and upload that AAB by hand once.
- [ ] **CLI**: nothing to release now. The next CLI release also publishes hitop-core's additive `docs::to_html_with`.

## Google Play (android/OWNER-NEEDED.md, android/PLAY_STORE.md)

- [x] Developer account (created 2026-11-28).
- [ ] Upload key and GitHub secrets (the script in the conversation of 2026-12-02, or PLAY_STORE.md §1–2).
- [ ] Create the app HITOP (`tech.rws8.hitop`), store listing, app content, Data safety (§3, §5, §8, §9).
- [ ] Google Cloud OAuth clients of type Android (§4); send the client ids so `HITOP_SYNC_GOOGLE_ANDROID_CLIENT_IDS` can be
      set on the sync server (until then Google sign-in runs in the browser).
- [ ] Service account for CI uploads (§6), first upload to Internal testing (§7).
- [ ] Closed test with at least 12 testers for 14 days in a row before production; promote when ready (agents never promote).

## On real devices (no emulator or simulator can check these)

- [ ] Android: the list in `android/OWNER-NEEDED.md` "On a real phone" (widgets, tile, Gemini Nano, real sign-ins, tablet
      panes, OAuth, user CAs, background work, SSO, cold start).
- [ ] iOS: Apple Intelligence features (`ios/HITOP_IOS.md` I5 owner steps); the share extension, background sync and
      scheduled runs on a phone; **a crash report** (C9): MetricKit hands a crash over at a later start, at most once a day,
      so a real crash (or Xcode's "Simulate MetricKit Payloads" on a device) should show the Crash report sheet.
- [ ] Desktop: a crash report after a panic (any build: a toast offers it at the next start, Show opens it).
- [ ] Windows: `launch/microsoft-store.md` "Manual checks on Windows".

## HITOP Cloud

- [ ] Publish one real docs page from a library collection (Share → Docs) and open its `hitop.rws8.tech/docs/<id>`
      address: production has only been checked with an unknown id (404 with the right headers).
- [ ] Optional: SMTP for email sign-in (the server says "SMTP_URL is not set, email sign-in is off").

## Accounts and records

- [ ] D-U-N-S record: the city is misspelled ("Wrocławe"); fix it with D&B before an organization enrollment.
- [ ] App Store listing names are still "HiTop API Client" / "HiTop HTTP Client": rename to HITOP (ROADMAP section 6).
- [ ] Launch texts in `launch/` are drafts: you post them.
