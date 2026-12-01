//! hitop-server: serves the hitop.rws8.tech site from its working directory
//! and runs the web app's requests for it (`POST /api/proxy`), so browser
//! CORS rules don't apply.
//!
//! Runs behind the front rws, which terminates TLS and rate limits /api/*.
//! Settings (environment):
//! - `HITOP_ALLOWED_ORIGINS`: comma separated Origins allowed to call the proxy and the bridges
//!   (default: the web app, the Chrome Web Store extension and `moz-extension://*`, see origins.rs)
//! - `HITOP_DENY_IPS`: extra addresses to refuse, e.g. the host's own public IP
//! - `HITOP_TELEMETRY_DIR`, `HITOP_STATS_TOKEN`: opt-in usage pings (`POST /api/ping`,
//!   `GET /api/stats`), see telemetry.rs
//! - rws's own settings (`RWS_CONFIG_IP`, `RWS_CONFIG_PORT`, ...) for the listener

mod grpcbridge;
mod guard;
mod docs;
mod legacy;
mod origins;
mod proxy;
mod telemetry;
mod wsbridge;

use rust_web_server::prelude::*;
use rust_web_server::state::AppWithState;

use proxy::Proxy;
use telemetry::Telemetry;

#[derive(Clone)]
pub struct State {
    pub proxy: Proxy,
    pub telemetry: Telemetry,
    pub ws: wsbridge::Bridge,
    pub grpc: grpcbridge::GrpcBridge,
    /// Published docs pages, forwarded to the sync server (docs.rs).
    pub docs: docs::Docs,
}

pub fn app(state: State) -> AppWithState<State> {
    let mut app = App::with_state(state)
        .post("/api/proxy", |request, _, _, state| state.proxy.handle(request))
        .post("/api/proxy/stream", |request, _, _, state| state.proxy.stream(request))
        // WebSocket requests with handshake headers (wsbridge.rs).
        .get("/api/ws", |request, _, _, state| state.ws.handle(request))
        // gRPC calls with server reflection (grpcbridge.rs).
        .post("/api/grpc/list", |request, _, _, state| state.grpc.list(request))
        .post("/api/grpc/describe", |request, _, _, state| state.grpc.describe(request))
        .post("/api/grpc/call", |request, _, _, state| state.grpc.call(request))
        .post("/api/grpc/send", |request, _, _, state| state.grpc.send(request))
        .post("/api/grpc/finish", |request, _, _, state| state.grpc.finish(request))
        .post("/api/ping", |request, _, _, state| state.telemetry.ping(request))
        .get("/api/stats", |request, _, _, state| state.telemetry.stats(request))
        // The guides moved from /terms/<name>.html to /guides/<name>/ (legacy.rs).
        .get("/terms", |request, _, _, _| legacy::redirect(request))
        .get("/terms/*rest", |request, _, _, _| legacy::redirect(request))
        // Published docs pages (docs.rs): forwarded to the sync server.
        .get("/docs/*rest", |request, _, _, state| state.docs.serve(request));
    // Guides removed on purpose: 410 Gone (legacy.rs).
    for path in legacy::GONE_PATHS {
        app = app.get(path, |_, _, _, _| legacy::gone());
    }
    app
}

fn main() {
    // The blocking client owns a runtime of its own: build it before tokio's.
    let state = State { proxy: Proxy::from_env(), telemetry: Telemetry::from_env(), ws: wsbridge::Bridge::from_env(), grpc: grpcbridge::GrpcBridge::from_env(), docs: docs::Docs::from_env() };
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("tokio runtime");
    runtime.block_on(async {
        let (listener, pool) = Server::setup().expect("server setup");
        Server::run_tls(listener, pool, app(state)).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_web_server::test_client::TestClient;

    #[test]
    fn the_stream_endpoint_wants_the_web_apps_origin() {
        let client = TestClient::new(app(State { proxy: Proxy::from_env(), telemetry: Telemetry::from_env(), ws: wsbridge::Bridge::from_env(), grpc: grpcbridge::GrpcBridge::from_env(), docs: docs::Docs::from_env() }));
        let res = client.post("/api/proxy/stream").body_json(r#"{"method":"GET","url":"https://example.com/"}"#).send();
        assert_eq!(res.status(), 403);
        let res = client.post("/api/proxy/stream").header("Origin", "https://hitop.rws8.tech").body_json(r#"{"method":"GET","url":"http://127.0.0.1/"}"#).send();
        assert_eq!(res.status(), 403, "a private address is refused as by /api/proxy");
    }

    #[test]
    fn old_guide_urls_redirect() {
        let client = TestClient::new(app(State { proxy: Proxy::from_env(), telemetry: Telemetry::from_env(), ws: wsbridge::Bridge::from_env(), grpc: grpcbridge::GrpcBridge::from_env(), docs: docs::Docs::from_env() }));
        for (path, location) in [("/terms", "/guides/"), ("/terms/", "/guides/"), ("/terms/rest-api-testing.html", "/guides/rest-api-testing/")] {
            let res = client.get(path).send();
            assert_eq!(res.status(), 301, "{path}");
            assert_eq!(res.header("Location"), Some(location), "{path}");
        }
    }

    #[test]
    fn docs_pages_are_forwarded_with_their_own_headers() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let upstream = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for s in listener.incoming().take(2) {
                let mut s = s.unwrap();
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).unwrap();
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string();
                log.lock().unwrap().push(line.clone());
                let page = "<!DOCTYPE html><title>Shop</title>";
                let answer = if line.contains("/docs/0123456789abcdef01234567 ") {
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Security-Policy: default-src 'none'\r\nX-Robots-Tag: noindex, nofollow\r\nSet-Cookie: x=1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len())
                } else {
                    "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: 4\r\nConnection: close\r\n\r\ngone".to_string()
                };
                s.write_all(answer.as_bytes()).unwrap();
            }
        });
        let client = TestClient::new(app(State { proxy: Proxy::from_env(), telemetry: Telemetry::from_env(), ws: wsbridge::Bridge::from_env(), grpc: grpcbridge::GrpcBridge::from_env(), docs: docs::Docs::new(Some(upstream)) }));
        let res = client.get("/docs/0123456789abcdef01234567").send();
        assert_eq!(res.status(), 200);
        assert!(res.header("Content-Type").unwrap_or("").starts_with("text/html"), "{:?}", res.header("Content-Type"));
        assert_eq!(res.header("Content-Security-Policy"), Some("default-src 'none'"));
        assert_eq!(res.header("X-Robots-Tag"), Some("noindex, nofollow"));
        assert_eq!(res.header("Set-Cookie"), None, "only the page's own headers come back");
        assert_eq!(client.get("/docs/fedcba9876543210fedcba98").send().status(), 404);
        for bad in ["/docs/x", "/docs/../api/stats", "/docs/0123456789abcdef0123456z"] {
            assert_eq!(client.get(bad).send().status(), 404, "{bad}");
        }
        assert_eq!(seen.lock().unwrap().len(), 2, "a malformed id never goes upstream: {:?}", seen.lock().unwrap());
    }

    #[test]
    fn removed_guides_are_gone() {
        let client = TestClient::new(app(State { proxy: Proxy::from_env(), telemetry: Telemetry::from_env(), ws: wsbridge::Bridge::from_env(), grpc: grpcbridge::GrpcBridge::from_env(), docs: docs::Docs::from_env() }));
        for path in ["/guides/hitop-vs-postman/", "/guides/hitop-vs-postman", "/guides/postman-alternative.md", "/guides/migrate-from-postman/", "/terms/hitop-vs-yaak.html", "/terms/postman-alternative.md", "/guides/hitop-vs-postman/?ref=x"] {
            assert_eq!(client.get(path).send().status(), 410, "{path}");
        }
    }
}
