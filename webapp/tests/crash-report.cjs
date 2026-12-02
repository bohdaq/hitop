// Local crash reports (src/crash-report.js, crash-boot.js, views/crash-dialog.js; desktop crash.rs): an
// error nothing handled leaves one redacted report on this device; the next start offers it (Show,
// Copy, Save, Dismiss); a cancel isn't a crash; a failed start shows the report in plain DOM. Web and,
// with HITOP_MODE=tauri, the desktop (a Rust panic's report comes from the mock).
const { launch, checker, TAURI } = require('./harness.cjs');
const { results, check } = checker();

const SECRETS = ['sk_live_secret', 'api_key', 'K9', 'Bearer', 'ada@example.com'];
const leaks = (text) => SECRETS.filter((s) => (text ?? '').includes(s));

(async () => {
  const h = await launch({ results });
  const { page } = h;
  await page.goto(h.url, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('hitop-app')?.store?.collections, null, { timeout: 20000 });
  const stored = () => page.evaluate(() => localStorage.getItem('hitop_crash_report'));

  // A cancel or a time limit isn't a crash.
  await page.evaluate(() => {
    const e = new DOMException('The user aborted a request.', 'AbortError');
    Promise.reject(e);
    setTimeout(() => {
      throw Object.assign(new Error('time limit'), { name: 'TimeoutError' });
    });
  });
  await page.waitForTimeout(300);
  check('a cancel or a time limit leaves no report', (await stored()) === null);

  // A crash: its message holds a token and a URL; a later rejection with a value doesn't replace it.
  // A script among the app's own files, so its frames have this app's address (as the app's code).
  await page.route(/\/assets\/crash-probe\.js(\?|$)/, (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: `function handleAnswer() {
        throw new TypeError('Bearer sk_live_secret for https://api.shop.test/?api_key=K9 (ada@example.com)');
      }
      setTimeout(handleAnswer);
      setTimeout(() => Promise.reject('sk_live_secret'), 50);`,
    }),
  );
  await page.addScriptTag({ url: './assets/crash-probe.js?token=K9' });
  await page.waitForFunction(() => localStorage.getItem('hitop_crash_report'), null, { timeout: 5000 });
  await page.waitForTimeout(200);
  const report = await stored();
  check('the report names the error and where it happened', /^HITOP (web app|desktop)/.test(report) && /\nTypeError\n/.test(report) && report.includes('at handleAnswer (') && report.includes('assets/crash-probe.js:2:'), report);
  check('the report has no message, address, token or email', leaks(report).length === 0, leaks(report).join(', '));
  check('one report: the first crash', !report.includes('rejection'), report);

  // The next start offers it.
  if (TAURI) h.mock.crashReport = 'HITOP desktop 1.3.0 (github) · macos aarch64\nPanic at src-tauri/src/commands.rs:41:7\n';
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Show' }).click({ timeout: 20000 });
  const shown = page.getByTestId('crash-report-text');
  await shown.waitFor();
  const text = await shown.textContent();
  check('the dialog shows the report', text.includes('TypeError') && text.includes('at handleAnswer') && leaks(text).length === 0, text);
  if (TAURI) check('and the desktop panic', text.includes('Panic at src-tauri/src/commands.rs:41:7'), text);
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }).catch(() => null), page.locator('#dialog').getByRole('button', { name: 'Save' }).click()]);
  if (!TAURI) check('Save downloads the report as text', file?.suggestedFilename() === 'hitop-crash-report.txt', file?.suggestedFilename());
  await page.locator('#dialog').getByRole('button', { name: 'Dismiss' }).click();
  await page.waitForFunction(() => !document.querySelector('hitop-app').dialog, null, { timeout: 5000 });
  check('Dismiss forgets it', (await stored()) === null && (!TAURI || h.mock.crashReport === null));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  check('nothing offered after Dismiss', (await page.getByRole('button', { name: 'Show' }).count()) === 0);

  // A start that fails (a part of the app can't load) shows the report in plain DOM.
  await page.route(/\/assets\/sync-[^/]*\.js$/, (r) => r.abort());
  await page.reload();
  const box = page.locator('.crash-start');
  await box.waitFor({ timeout: 20000 });
  const startText = await box.textContent();
  check('a failed start shows the report and a Copy button', startText.includes("HITOP couldn't start") && startText.includes('Copy report') && /TypeError|Error/.test(startText), startText);
  await page.unroute(/\/assets\/sync-[^/]*\.js$/);
  await page.evaluate(() => localStorage.removeItem('hitop_crash_report'));
  await h.finish();
})().catch(async (e) => {
  console.error(e);
  process.exit(1);
});
