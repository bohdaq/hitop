//! Local crash reports (C9; owner: "local and redacted, shared by hand only"), as the web app's
//! crash-report.js and Android's CrashReport.kt: a panic leaves `crash-report.txt` in the app's data
//! folder, the web app offers it at the next start (look, copy, save, dismiss). Nothing is sent.
//!
//! The report holds where the panic happened and the backtrace's function names only. Never the
//! panic's message (an `unwrap` on an `Err` prints its data, which can be a URL, a variable or a
//! response), and file paths cut to their last parts (a build machine's path has a user name in it).

use std::backtrace::Backtrace;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const FILE: &str = "crash-report.txt";
const MAX_FRAMES: usize = 60;
const MAX_CHARS: usize = 16 * 1024;

static REPORT: OnceLock<PathBuf> = OnceLock::new();

/// The last three parts of a source path (`hitop-core-1.3.0/src/http.rs`), with `/` separators.
pub fn short_path(path: &str) -> String {
    let parts: Vec<&str> = path.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    parts[parts.len().saturating_sub(3)..].join("/")
}

/// The report's text: the version, the operating system, where it panicked and the backtrace with
/// short paths. `backtrace` is `Backtrace`'s text.
pub fn report_text(version: &str, channel: &str, location: Option<(&str, u32, u32)>, thread: Option<&str>, backtrace: &str) -> String {
    let mut out = format!("HITOP desktop {version} ({channel}) · {} {}\n", std::env::consts::OS, std::env::consts::ARCH);
    match location {
        Some((file, line, col)) => out.push_str(&format!("Panic at {}:{line}:{col}", short_path(file))),
        None => out.push_str("Panic"),
    }
    if let Some(t) = thread.filter(|t| t.chars().all(|c| c.is_ascii_alphanumeric() || "-_ .:".contains(c))) {
        out.push_str(&format!(" on thread {t}"));
    }
    out.push('\n');
    let mut frames = 0;
    for line in backtrace.lines() {
        let t = line.trim_start();
        if let Some(rest) = t.strip_prefix("at ") {
            // `at /path/file.rs:12:5`: the path cut short, line and column kept.
            let (path, pos) = match rest.find(".rs:") {
                Some(i) => (&rest[..i + 3], &rest[i + 3..]),
                None => (rest, ""),
            };
            out.push_str(&format!("             at {}{pos}\n", short_path(path)));
        } else if t.split_once(": ").is_some_and(|(n, _)| n.chars().all(|c| c.is_ascii_digit())) {
            frames += 1;
            if frames > MAX_FRAMES {
                break;
            }
            out.push_str(line);
            out.push('\n');
        }
    }
    out.chars().take(MAX_CHARS).collect()
}

/// Installs the panic hook (the app process only; never the plugin child). The previous hook still runs.
pub fn install(data_dir: Option<PathBuf>, version: String, channel: &'static str) {
    let Some(dir) = data_dir else { return };
    let _ = REPORT.set(dir.join(FILE));
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info.location().map(|l| (l.file(), l.line(), l.column()));
        let thread = std::thread::current();
        let text = report_text(&version, channel, location, thread.name(), &Backtrace::force_capture().to_string());
        if let Some(path) = REPORT.get() {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::write(path, text);
        }
        before(info);
    }));
}

fn path() -> Option<&'static Path> {
    REPORT.get().map(PathBuf::as_path)
}

/// The report the last run left, if any.
#[tauri::command]
pub fn crash_report_pending() -> Option<String> {
    let text = std::fs::read_to_string(path()?).ok()?;
    (!text.trim().is_empty()).then_some(text)
}

#[tauri::command]
pub fn crash_report_dismiss() {
    if let Some(p) = path() {
        let _ = std::fs::remove_file(p);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_has_no_message_and_no_home_paths() {
        let bt = "   0: std::backtrace::Backtrace::force_capture\n             at /rustc/abc123/library/std/src/backtrace.rs:312:13\n   1: hitop_core::http::send\n             at /Users/ada/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/hitop-core-1.3.0/src/http.rs:88:9\n   2: <unknown>\n";
        let text = report_text("1.3.0", "github", Some(("/Users/ada/work/hitop/desktop/src-tauri/src/commands.rs", 41, 7)), Some("tokio-runtime-worker"), bt);
        assert!(text.starts_with("HITOP desktop 1.3.0 (github)"), "{text}");
        assert!(text.contains("Panic at src-tauri/src/commands.rs:41:7 on thread tokio-runtime-worker"), "{text}");
        assert!(text.contains("hitop_core::http::send") && text.contains("at hitop-core-1.3.0/src/http.rs:88:9"), "{text}");
        assert!(!text.contains("/Users/") && !text.contains("ada"), "{text}");
    }

    #[test]
    fn the_panic_message_never_reaches_the_file() {
        let dir = std::env::temp_dir().join(format!("hitop-crash-{}", std::process::id()));
        install(Some(dir.clone()), "1.3.0".into(), "test");
        let r = std::panic::catch_unwind(|| {
            let token: Result<(), String> = std::hint::black_box(Err("Bearer sk_live_secret https://api.test/?api_key=K9".into()));
            token.unwrap();
        });
        assert!(r.is_err());
        let text = crash_report_pending().expect("a report");
        assert!(text.contains("Panic at src/crash.rs:"), "{text}");
        for secret in ["sk_live_secret", "api_key", "K9", "Bearer"] {
            assert!(!text.contains(secret), "{secret} in {text}");
        }
        crash_report_dismiss();
        assert!(crash_report_pending().is_none());
        let _ = std::fs::remove_dir_all(dir);
    }
}
