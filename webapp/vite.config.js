import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The build's identity for local crash reports (src/crash-report.js): which app, its version and the
// commit, so a report's file:line points into a known build. No commit without git (the extension's
// source zip): the version says it then.
function buildIdentity(mode) {
  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    // not a git checkout
  }
  const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const app =
    mode === "extension"
      ? { app: "extension", version: json("./package.json").extensionVersion, commit: "" }
      : mode === "tauri"
        ? { app: "desktop", version: json("../desktop/src-tauri/tauri.conf.json").version, commit }
        : { app: "web app", version: "", commit };
  return { "import.meta.env.VITE_HITOP_BUILD": JSON.stringify(JSON.stringify(app)) };
}

// The web app at hitop.rws8.tech/app/. Storage and request services come from
// ../shared/services (plain JS, the old React app's keys and shapes).
//
// `--mode extension` (npm run build:extension, HITOP Next A8): the browser extensions' pages.
// Relative paths and no inline script: an
// extension page's CSP allows only its own files, so index.html's theme boot script becomes boot.js.
const inlineBoot = {
  name: "hitop-extension-boot",
  apply: "build",
  enforce: "post",
  generateBundle(_options, bundle) {
    const page = bundle["index.html"];
    if (!page) return;
    const html = String(page.source);
    const m = /<script>([\s\S]*?)<\/script>/.exec(html);
    if (!m) return;
    this.emitFile({ type: "asset", fileName: "boot.js", source: m[1] });
    page.source = html.replace(m[0], '<script src="./boot.js"></script>');
  },
};

// The web app's and the Firefox extension's script runner (src/platform/wasm-scripts.js): hitop-scripts-wasm, built
// into src/wasm/pkg-scripts/ by build-wasm.mjs --scripts; the desktop build (Rust runs its scripts) gets a stub.
const scriptsWasm = (built) => {
  const dir = fileURLToPath(new URL("./src/wasm/", import.meta.url));
  return built
    ? [
        { find: /^hitop-scripts-wasm\/wasm/, replacement: `${dir}pkg-scripts/hitop_scripts_wasm_bg.wasm` },
        { find: /^hitop-scripts-wasm$/, replacement: `${dir}pkg-scripts/hitop_scripts_wasm.js` },
      ]
    : [
        { find: /^hitop-scripts-wasm\/wasm/, replacement: `${dir}scripts-stub.js` },
        { find: /^hitop-scripts-wasm$/, replacement: `${dir}scripts-stub.js` },
      ];
};

export default defineConfig(({ mode }) =>
  mode === "extension"
    ? {
        base: "./",
        define: buildIdentity(mode),
        plugins: [inlineBoot],
        resolve: { alias: scriptsWasm(true) },
        // The script runner is a module worker (Firefox 114+; the manifest asks for 115 ESR).
        worker: { format: "es" },
        build: {
          outDir: "dist-extension",
          emptyOutDir: true,
          rollupOptions: { input: { index: "index.html" } },
        },
        server: { port: 3002, fs: { allow: [".."] } },
      }
    : {
        base: "/app/",
        define: buildIdentity(mode),
        resolve: { alias: scriptsWasm(mode !== "tauri") },
        worker: { format: "es" },
        build: { outDir: "dist", emptyOutDir: true },
        server: { port: 3001, fs: { allow: [".."] } },
      },
);
