//! Published docs pages at `hitop.rws8.tech/docs/<id>` (HITOP Cloud C8): the sync server keeps and
//! serves them (sync-server/src/published.rs); this forwards `GET /docs/<id>` to it
//! (`HITOP_DOCS_UPSTREAM`, default the sync server on this host, `http://127.0.0.1:7881`;
//! `off` = 404). Only a well-formed id goes upstream, no redirect is followed, the answer is
//! capped, and only the page's own headers (type, Content-Security-Policy, nosniff, referrer,
//! framing, caching, robots) come back.

use std::io::Read;
use std::time::Duration;

use reqwest::blocking::Client;
use reqwest::redirect;
use rust_web_server::header::Header;
use rust_web_server::prelude::*;

const MAX_BYTES: u64 = 8 << 20;
const PASSED: [&str; 7] = ["content-type", "content-security-policy", "x-content-type-options", "referrer-policy", "x-frame-options", "cache-control", "x-robots-tag"];

#[derive(Clone)]
pub struct Docs {
    upstream: Option<String>,
    client: Client,
}

impl Docs {
    pub fn new(upstream: Option<String>) -> Docs {
        let client = Client::builder().redirect(redirect::Policy::none()).timeout(Duration::from_secs(10)).build().expect("docs client");
        Docs { upstream: upstream.map(|u| u.trim_end_matches('/').to_string()), client }
    }

    pub fn from_env() -> Docs {
        let upstream = match std::env::var("HITOP_DOCS_UPSTREAM") {
            Ok(v) if v == "off" => None,
            Ok(v) if !v.is_empty() => Some(v),
            _ => Some("http://127.0.0.1:7881".into()),
        };
        Docs::new(upstream)
    }

    /// `GET /docs/<id>`.
    pub fn serve(&self, request: &Request) -> Response {
        let path = request.request_uri.split(['?', '#']).next().unwrap_or("");
        let id = path.strip_prefix("/docs/").unwrap_or("").trim_end_matches('/');
        let Some(upstream) = &self.upstream else { return text(404, "no such page") };
        if id.len() != 24 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return text(404, "no such page");
        }
        let answer = match self.client.get(format!("{upstream}/docs/{id}")).send() {
            Ok(a) => a,
            Err(_) => return text(502, "the docs page couldn't be read just now"),
        };
        let status = answer.status().as_u16();
        // Names from PASSED (static, as rws headers want them), values as the sync server sent them.
        let headers: Vec<(&'static str, String)> = answer
            .headers()
            .iter()
            .filter_map(|(k, v)| Some((*PASSED.iter().find(|p| **p == k.as_str())?, v.to_str().ok()?.to_string())))
            .collect();
        let mut body = Vec::new();
        if answer.take(MAX_BYTES + 1).read_to_end(&mut body).is_err() || body.len() as u64 > MAX_BYTES {
            return text(502, "the docs page couldn't be read just now");
        }
        let mut r = Response::get_response(phrase(status), None, None);
        let ctype = headers.iter().find(|(k, _)| *k == "content-type").map(|(_, v)| v.clone()).unwrap_or_else(|| "text/plain; charset=utf-8".into());
        for (k, v) in headers.into_iter().filter(|(k, _)| *k != "content-type") {
            r.headers.push(Header::new(k, v));
        }
        r.headers.push(Header::new(Header::_CONTENT_TYPE, ctype.clone()));
        r.content_range_list = vec![rust_web_server::range::Range::get_content_range(body, ctype)];
        r
    }
}

fn phrase(status: u16) -> &'static rust_web_server::response::StatusCodeReasonPhrase {
    match status {
        200 => STATUS_CODE_REASON_PHRASE.n200_ok,
        404 => STATUS_CODE_REASON_PHRASE.n404_not_found,
        405 => STATUS_CODE_REASON_PHRASE.n405_method_not_allowed,
        429 => STATUS_CODE_REASON_PHRASE.n429_too_many_requests,
        _ => STATUS_CODE_REASON_PHRASE.n502_bad_gateway,
    }
}

fn text(status: u16, body: &str) -> Response {
    let mut r = Response::get_response(phrase(status), None, None);
    r.headers.push(Header::new(Header::_CONTENT_TYPE, "text/plain; charset=utf-8".to_string()));
    r.content_range_list = vec![rust_web_server::range::Range::get_content_range(body.as_bytes().to_vec(), "text/plain; charset=utf-8".into())];
    r
}
