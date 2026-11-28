//! `hitop send --stream`: Server-Sent Events printed as they arrive, each with the time since the
//! request went out, then the times to the headers, the first byte and the first event; any other
//! body printed as it comes. A local server writes the events with pauses between them.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

use assert_cmd::Command;
use tempfile::TempDir;

fn hitop(home: &TempDir) -> Command {
    let mut c = Command::cargo_bin("hitop").unwrap();
    c.env("HOME", home.path()).env("XDG_CONFIG_HOME", home.path().join("config")).env("HITOP_KEYCHAIN", "off").env("NO_COLOR", "1").current_dir(home.path());
    c
}

/// Answers one request with `head`, then each piece after its pause (ms).
fn serve(head: &'static str, pieces: Vec<(u64, &'static str)>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/s", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let _ = s.read(&mut [0u8; 8192]);
        s.write_all(head.as_bytes()).unwrap();
        for (pause, piece) in pieces {
            std::thread::sleep(Duration::from_millis(pause));
            if s.write_all(piece.as_bytes()).is_err() {
                return;
            }
            let _ = s.flush();
        }
    });
    url
}

/// The `+   NNN ms` offset at the start of a line.
fn offset(line: &str) -> u64 {
    line.trim_start().strip_prefix('+').and_then(|r| r.trim_start().split(' ').next()).and_then(|n| n.parse().ok()).unwrap_or_else(|| panic!("no offset in {line:?}"))
}

#[test]
fn events_are_printed_as_they_arrive_with_their_times() {
    let home = TempDir::new().unwrap();
    let url = serve(
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n",
        vec![(300, ": warming up\n\n"), (200, "data: {\"t\":\"Hel\"}\n\n"), (300, "event: delta\nid: 2\ndata: lo s3cret\ndata: two lines\n\n"), (50, "data: [DONE]\n\n")],
    );
    let out = hitop(&home).args(["send", &url, "--stream", "--secret", "tok=s3cret"]).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    let lines: Vec<&str> = stdout.lines().filter(|l| l.trim_start().starts_with('+')).collect();
    assert_eq!(lines.len(), 3, "{stdout}");
    assert!(lines[0].ends_with(r#"{"t":"Hel"}"#), "{}", lines[0]);
    assert!(lines[1].contains("delta id 2") && lines[1].contains("lo ••••") && !stdout.contains("s3cret"), "{stdout}");
    assert!(stdout.contains("\n              two lines"), "a second data line is indented: {stdout}");
    assert!(lines[2].ends_with("[DONE]"), "{}", lines[2]);
    // Times grow with the server's pauses: the first event after ~500 ms (the comment came first),
    // the second ~300 ms later.
    let (a, b) = (offset(lines[0]), offset(lines[1]));
    assert!((450..3000).contains(&a) && b >= a + 150, "{a} {b}: {stdout}");
    assert!(stderr.contains("headers ") && stderr.contains("first byte ") && stderr.contains(&format!("first event {a} ms")) && stderr.contains("3 events"), "{stderr}");
    let first_byte: u64 = stderr.split("first byte ").nth(1).and_then(|r| r.split(' ').next()).and_then(|n| n.parse().ok()).unwrap();
    assert!(first_byte < a, "the comment is the first byte, before the first event: {stderr}");
}

#[test]
fn another_body_is_printed_as_it_comes() {
    let home = TempDir::new().unwrap();
    let url = serve("HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nConnection: close\r\n\r\n", vec![(100, "{\"a\":1}\n"), (200, "{\"a\":2}\n")]);
    let out = hitop(&home).args(["send", &url, "--stream"]).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.contains("{\"a\":1}\n{\"a\":2}"), "{stdout}");
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("first byte ") && stderr.contains("16 bytes") && !stderr.contains("first event"), "{stderr}");
}

#[test]
fn what_stream_refuses() {
    let home = TempDir::new().unwrap();
    // An error of `send`, as its others (exit 1); a flag clash is clap's usage error (exit 2).
    let out = hitop(&home).args(["send", "http://127.0.0.1:9/x", "--stream", "--post-script", "pm.test('t', () => {})"]).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("--stream can't run a script after the request"));
    let out = hitop(&home).args(["send", "http://127.0.0.1:9/x", "--stream", "--view", "p"]).output().unwrap();
    assert_eq!(out.status.code(), Some(2));
}
