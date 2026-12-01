//! Published docs pages (HITOP Cloud C8, owner decisions 2026-12-01): a library collection's
//! documentation (hitop-core `docs`, public mode) at `<docs_url>/<id>`, readable by anyone with
//! the link. Opt-in per collection; a **snapshot**: the page stays as published until its owner
//! updates or unpublishes it, so a later save never publishes by itself.
//!
//! - Public mode hides the literal values of anything named like a credential (headers,
//!   variables, query parameters, JSON keys, form fields), as auth fields are; the preview is the
//!   exact page that goes public.
//! - Search engines: `noindex` unless the owner allows indexing.
//! - Served as HTML no script can run in: the page's own Content-Security-Policy is also sent as
//!   a header, with `nosniff`, `no-referrer` and `frame-ancestors 'none'`; at most `PER_MINUTE`
//!   reads a minute per page.
//! - Gone when the collection is deleted (library.rs) or the account is (account.rs); an operator
//!   takes one down with `hitop-sync-server unpublish-docs <id>`.
//! - Plans (with plan limits on): Free 3 pages per org, paid plans 50 (limits.rs).
//!
//!   GET/PUT/DELETE /v1/library/collection/:id/docs   {indexable}; PUT publishes or updates
//!   POST           /v1/library/collection/:id/docs/preview   {indexable} → {html}

use std::collections::HashMap;
use std::sync::Mutex;

use rust_web_server::header::Header;
use rust_web_server::request::Request;
use rust_web_server::response::Response;
use rust_web_server::router::PathParams;
use serde::Deserialize;
use serde_json::{json, Value as Json};

use crate::api::{body, random_hex, ApiError, ApiResult, State};
use crate::auth::authenticate;
use crate::db::Tx;

pub const PER_MINUTE: u32 = 600;
const ID_HEX: usize = 24;
const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Put {
    #[serde(default)]
    indexable: bool,
}

fn page_url(state: &State, id: &str) -> String {
    format!("{}/{id}", state.config.docs_url)
}

fn collection_id(params: &PathParams) -> Result<String, ApiError> {
    let id = params.get("id").unwrap_or_default().to_string();
    if id.is_empty() || id.len() > 64 {
        return Err(ApiError::bad("a collection id"));
    }
    Ok(id)
}

/// The page of `user`'s library collection `collection` as it would be published now, and the
/// org it is filed under.
fn render(tx: &mut Tx, user: &str, collection: &str, indexable: bool) -> Result<(String, String), ApiError> {
    let (data, _) = crate::library::collection_item(tx, user, collection)?.ok_or_else(|| ApiError::not_found("no such collection in your HITOP Cloud library"))?;
    let org = tx
        .query_one("SELECT org_id FROM library_items WHERE user_id = $1 AND kind = 'collection' AND item_id = $2", &[user.into(), collection.into()])?
        .map(|r| r.text(0))
        .unwrap_or_default();
    let c: hitop_core::model::Collection = serde_json::from_value(data).map_err(|e| ApiError::bad(format!("this collection can't be read as a collection: {e}")))?;
    Ok((hitop_core::docs::to_html_with(&c, hitop_core::docs::Options { public: true, indexable }), org))
}

fn status(state: &State, id: &str, indexable: bool, updated_at: i64) -> Json {
    json!({ "id": id, "url": page_url(state, id), "indexable": indexable, "updatedAt": updated_at })
}

/// `GET /v1/library/collection/:id/docs` → the published page `{id, url, indexable, updatedAt}`, or 404.
pub fn get(state: &State, request: &Request, params: &PathParams) -> ApiResult {
    let collection = collection_id(params)?;
    state.db.tx(|tx| {
        let user = authenticate(state, tx, request)?;
        user.person()?;
        let r = tx
            .query_one("SELECT id, indexable, updated_at FROM published_docs WHERE user_id = $1 AND collection_id = $2", &[(&user.id).into(), (&collection).into()])?
            .ok_or_else(|| ApiError::not_found("this collection's docs aren't published"))?;
        Ok((200, status(state, &r.text(0), r.int(1) != 0, r.int(2))))
    })
}

/// `POST /v1/library/collection/:id/docs/preview` `{indexable}` → `{html}`: exactly the page
/// `PUT` would publish now.
pub fn preview(state: &State, request: &Request, params: &PathParams) -> ApiResult {
    let collection = collection_id(params)?;
    let input: Put = body(request).unwrap_or_default();
    state.db.tx(|tx| {
        let user = authenticate(state, tx, request)?;
        user.person()?;
        let (html, _) = render(tx, &user.id, &collection, input.indexable)?;
        Ok((200, json!({ "html": html })))
    })
}

/// `PUT /v1/library/collection/:id/docs` `{indexable}`: publishes the page as the collection is
/// now (201, a new link) or replaces the published one (200, the same link).
pub fn put(state: &State, request: &Request, params: &PathParams) -> ApiResult {
    let collection = collection_id(params)?;
    let input: Put = body(request)?;
    state.db.tx(|tx| {
        let user = authenticate(state, tx, request)?;
        user.person()?;
        let (html, org) = render(tx, &user.id, &collection, input.indexable)?;
        let now = state.now();
        let existing = tx.query_one("SELECT id FROM published_docs WHERE user_id = $1 AND collection_id = $2", &[(&user.id).into(), (&collection).into()])?.map(|r| r.text(0));
        if let Some(id) = existing {
            tx.execute(
                "UPDATE published_docs SET html = $1, indexable = $2, updated_at = $3 WHERE id = $4",
                &[(&html).into(), (input.indexable as i64).into(), now.into(), (&id).into()],
            )?;
            return Ok((200, status(state, &id, input.indexable, now)));
        }
        crate::limits::check_published_docs(state, tx, &org)?;
        let id = random_hex::<12>();
        tx.execute(
            "INSERT INTO published_docs (id, user_id, collection_id, html, indexable, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)",
            &[(&id).into(), (&user.id).into(), (&collection).into(), (&html).into(), (input.indexable as i64).into(), now.into()],
        )?;
        Ok((201, status(state, &id, input.indexable, now)))
    })
}

/// `DELETE /v1/library/collection/:id/docs`: the page stops answering (404).
pub fn delete(state: &State, request: &Request, params: &PathParams) -> ApiResult {
    let collection = collection_id(params)?;
    state.db.tx(|tx| {
        let user = authenticate(state, tx, request)?;
        tx.execute("DELETE FROM published_docs WHERE user_id = $1 AND collection_id = $2", &[(&user.id).into(), (&collection).into()])?;
        Ok((200, json!({ "deleted": true })))
    })
}

/// The collection `collection` of `user` was deleted from the library (library.rs).
pub(crate) fn collection_deleted(tx: &mut Tx, user: &str, collection: &str) -> Result<(), ApiError> {
    tx.execute("DELETE FROM published_docs WHERE user_id = $1 AND collection_id = $2", &[user.into(), collection.into()])?;
    Ok(())
}

/// `hitop-sync-server unpublish-docs <id>`: an operator takes a page down. True when one was.
pub fn unpublish(state: &State, id: &str) -> Result<bool, String> {
    state.db.tx(|tx| Ok::<_, ApiError>(tx.execute("DELETE FROM published_docs WHERE id = $1", &[id.into()])? > 0)).map_err(|e| e.message)
}

// --- serving ------------------------------------------------------------------------------

static READS: Mutex<Option<HashMap<String, (i64, u32)>>> = Mutex::new(None);

fn admit(id: &str, now: i64) -> bool {
    let mut guard = READS.lock().unwrap_or_else(|p| p.into_inner());
    let map = guard.get_or_insert_with(HashMap::new);
    let minute = now / 60;
    if map.len() > 10_000 {
        map.retain(|_, (m, _)| *m == minute);
    }
    let entry = map.entry(id.to_string()).or_insert((minute, 0));
    if entry.0 != minute {
        *entry = (minute, 0);
    }
    entry.1 += 1;
    entry.1 <= PER_MINUTE
}

fn text(status: u16, body: &str) -> Response {
    let mut r = Response::get_response(crate::api::phrase(status), None, None);
    r.headers.push(Header::new(Header::_CONTENT_TYPE, "text/plain; charset=utf-8"));
    r.content_range_list = vec![rust_web_server::range::Range::get_content_range(body.as_bytes().to_vec(), "text/plain; charset=utf-8".into())];
    r
}

/// `GET|HEAD /docs/<id>`: the published page.
pub fn serve(state: &State, request: &Request, path: &str) -> Response {
    let (mut response, indexable) = serve_inner(state, request, path);
    let mut add = |name: &'static str, value: &str| response.headers.push(Header::new(name, value.to_string()));
    add("Content-Security-Policy", CSP);
    add("X-Content-Type-Options", "nosniff");
    add("Referrer-Policy", "no-referrer");
    add("X-Frame-Options", "DENY");
    add("Cache-Control", "public, max-age=60");
    if !indexable {
        add("X-Robots-Tag", "noindex, nofollow");
    }
    response
}

fn serve_inner(state: &State, request: &Request, path: &str) -> (Response, bool) {
    let id = path.strip_prefix("/docs/").unwrap_or("").trim_end_matches('/');
    if request.method != "GET" && request.method != "HEAD" {
        return (text(405, "published docs are read with GET"), false);
    }
    if id.len() != ID_HEX || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return (text(404, "no such page"), false);
    }
    if !admit(id, state.now()) {
        return (text(429, "this page is read at most 600 times a minute"), false);
    }
    let found = state.db.tx(|tx| {
        let Some(r) = tx.query_one("SELECT user_id, collection_id, html, indexable FROM published_docs WHERE id = $1", &[id.into()])? else { return Ok(None) };
        // The collection left the library some other way: the page goes with it.
        if crate::library::collection_item(tx, &r.text(0), &r.text(1))?.is_none() {
            tx.execute("DELETE FROM published_docs WHERE id = $1", &[id.into()])?;
            return Ok(None);
        }
        Ok::<_, ApiError>(Some((r.text(2), r.int(3) != 0)))
    });
    match found {
        Ok(Some((html, indexable))) => {
            let mut r = Response::get_response(crate::api::phrase(200), None, None);
            let t = "text/html; charset=utf-8".to_string();
            r.headers.push(Header::new(Header::_CONTENT_TYPE, t.clone()));
            if request.method != "HEAD" {
                r.content_range_list = vec![rust_web_server::range::Range::get_content_range(html.into_bytes(), t)];
            }
            (r, indexable)
        }
        Ok(None) => (text(404, "no such page"), false),
        Err(_) => (text(500, "the page couldn't be read"), false),
    }
}
