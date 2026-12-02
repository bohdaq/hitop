// Local crash reports (crash-report.js, C9): at start, a report the last run left (this browser's,
// and on the desktop a Rust panic's) is offered on a toast; the dialog shows it to copy or save by
// hand, or dismiss. Nothing is sent.
import { html } from "lit";
import { dismiss, pending } from "../crash-report.js";
import { platform } from "../platform/index.js";

export async function offerCrashReport(app) {
  const native = await platform().nativeCrashReport?.pending?.();
  const text = [pending(), native].filter(Boolean).join("\n\n");
  if (!text) return;
  app.toast("HITOP hit an error last time. A report was kept on this device.", { label: "Show", run: () => app.openDialog("crash-report", { text }) });
}

export function crashDialog(app, d) {
  const forget = () => {
    dismiss();
    platform().nativeCrashReport?.dismiss?.();
    app.closeDialog();
  };
  return {
    headline: "Crash report",
    body: html`
      <p class="dialog-note">
        Where the error happened and which build it was: no messages, addresses, requests, collections or values. It stays on this device;
        copy or save it if you'd like to send it to the developer.
      </p>
      <pre class="crash-report-text" data-testid="crash-report-text" tabindex="0">${d.text}</pre>`,
    footer: html`
      <div slot="actions" class="dialog-actions">
        <lit-material-button variant="text" @click=${forget}>Dismiss</lit-material-button>
        <lit-material-button variant="outlined" @click=${() => app.download("hitop-crash-report.txt", d.text, "text/plain")}>Save</lit-material-button>
        <lit-material-button
          variant="filled"
          @click=${async () => {
            await navigator.clipboard?.writeText(d.text);
            app.toast("Copied the crash report");
          }}>Copy</lit-material-button>
      </div>`,
  };
}
