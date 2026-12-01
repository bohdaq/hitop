//! Published docs pages (published.rs): opt-in per library collection, a snapshot of hitop-core's
//! public docs page (credential-like values hidden), served as HTML no script runs in; noindex
//! unless allowed; gone with the collection or the account; plan limits.

mod common;

use common::*;
use serde_json::json;

fn put_collection(s: &Server, token: &str, id: u64, name: &str, token_value: &str) {
    let r = s.call("PUT", &format!("/v1/library/collection/{id}"), Some(token), Some(json!({ "baseVersion": 0, "data": {
        "id": id, "name": name,
        "variables": { "baseUrl": "https://api.shop.test", "apiToken": token_value },
        "requests": [
            { "id": id * 10 + 1, "name": "<script>alert(1)</script> Orders", "method": "GET", "url": "${baseUrl}/orders?api_key=K9secret&page=2",
              "headers": [{ "name": "Authorization", "value": format!("Bearer {token_value}"), "enabled": true }, { "name": "Accept", "value": "application/json", "enabled": true }],
              "body": "", "examples": [{ "name": "OK", "status": 200, "body": "{\"access_token\":\"at_live_9\",\"id\":7}" }] }
        ]
    } })));
    assert_eq!(r.status, 200, "{}", r.json);
}

fn page_path(url: &str) -> String {
    url[url.find("/docs/").expect("a /docs/ URL")..].to_string()
}

fn page_text(r: &Reply) -> String {
    String::from_utf8_lossy(&r.raw).into_owned()
}

#[test]
fn a_collection_is_published_as_a_snapshot_with_credentials_hidden() {
    let s = Server::new("published");
    let ada = s.sign_in("ada@example.com");
    put_collection(&s, &ada, 1, "Shop API", "tok_live_123");
    assert_eq!(s.call("GET", "/v1/library/collection/1/docs", Some(&ada), None).status, 404, "not published at first");

    // The preview is exactly the page that goes public.
    let preview = s.call("POST", "/v1/library/collection/1/docs/preview", Some(&ada), Some(json!({ "indexable": false })));
    assert_eq!(preview.status, 200, "{}", preview.json);
    let html = preview.json["html"].as_str().unwrap().to_string();
    for secret in ["tok_live_123", "K9secret", "at_live_9"] {
        assert!(!html.contains(secret), "{secret} in the preview");
    }
    assert!(html.contains("application/json") && html.contains("page=2") && html.contains("noindex"), "{html}");
    assert!(!html.contains("<script>alert"), "a script is text");

    let on = s.call("PUT", "/v1/library/collection/1/docs", Some(&ada), Some(json!({ "indexable": false })));
    assert_eq!(on.status, 201, "{}", on.json);
    let url = on.json["url"].as_str().unwrap().to_string();
    assert!(url.starts_with("http") && url.contains("/docs/"), "{url}");
    let path = page_path(&url);
    assert_eq!(path.len(), "/docs/".len() + 24);

    let page = s.call("GET", &path, None, None);
    assert_eq!(page.status, 200);
    assert_eq!(page_text(&page), html, "the published page is the preview");
    assert!(page.content_type.as_deref().unwrap_or("").starts_with("text/html"), "{:?}", page.content_type);
    let csp = page.header("Content-Security-Policy").unwrap_or("");
    assert!(csp.contains("default-src 'none'") && csp.contains("frame-ancestors 'none'") && !csp.contains("script-src"), "{csp}");
    assert_eq!(page.header("X-Content-Type-Options"), Some("nosniff"));
    assert_eq!(page.header("X-Robots-Tag"), Some("noindex, nofollow"));
    assert_eq!(s.call("GET", "/v1/library/collection/1/docs", Some(&ada), None).json["url"], json!(url));

    // A later save doesn't publish by itself; an update does, at the same address.
    let saved = s.call("GET", "/v1/library", Some(&ada), None);
    let version = saved.json["items"].as_array().unwrap().iter().find(|i| i["id"] == "1").unwrap()["version"].as_i64().unwrap();
    let r = s.call("PUT", "/v1/library/collection/1", Some(&ada), Some(json!({ "baseVersion": version, "data": { "id": 1, "name": "Shop API v2", "requests": [] } })));
    assert_eq!(r.status, 200, "{}", r.json);
    assert!(page_text(&s.call("GET", &path, None, None)).contains("<title>Shop API: API documentation</title>"), "still the snapshot");
    let updated = s.call("PUT", "/v1/library/collection/1/docs", Some(&ada), Some(json!({ "indexable": true })));
    assert_eq!((updated.status, updated.json["url"].as_str()), (200, Some(url.as_str())));
    let page = s.call("GET", &path, None, None);
    assert!(page_text(&page).contains("<title>Shop API v2: API documentation</title>"));
    assert_eq!(page.header("X-Robots-Tag"), None, "indexing allowed");
    assert!(!page_text(&page).contains("noindex"));

    // Only the owner unpublishes; then the page is gone.
    let bob = s.sign_in("bob@example.com");
    s.call("DELETE", "/v1/library/collection/1/docs", Some(&bob), None);
    assert_eq!(s.call("GET", &path, None, None).status, 200, "Bob can't unpublish Ada's page");
    assert_eq!(s.call("PUT", "/v1/library/collection/1/docs", Some(&bob), Some(json!({}))).status, 404, "nor publish a collection he doesn't have");
    assert_eq!(s.call("DELETE", "/v1/library/collection/1/docs", Some(&ada), None).status, 200);
    assert_eq!(s.call("GET", &path, None, None).status, 404);
    for bad in ["/docs/0123456789abcdef01234567", "/docs/x", "/docs/../v1/me"] {
        assert_eq!(s.call("GET", bad, None, None).status, 404, "{bad}");
    }
    assert_eq!(s.call("POST", &path, None, Some(json!({}))).status, 405);
}

#[test]
fn a_page_goes_with_its_collection_and_its_account_and_an_operator_can_take_it_down() {
    let s = Server::new("published-gone");
    let ada = s.sign_in("ada@example.com");
    put_collection(&s, &ada, 1, "One", "t1");
    put_collection(&s, &ada, 2, "Two", "t2");
    put_collection(&s, &ada, 3, "Three", "t3");
    let path = |id: u64| page_path(s.call("PUT", &format!("/v1/library/collection/{id}/docs"), Some(&ada), Some(json!({}))).json["url"].as_str().unwrap());
    let (one, two, three) = (path(1), path(2), path(3));
    assert_eq!(s.call("DELETE", "/v1/library/collection/1?baseVersion=1", Some(&ada), None).status, 200);
    assert_eq!(s.call("GET", &one, None, None).status, 404, "deleting the collection unpublishes it");
    assert!(s.app.state().db.tx(|tx| tx.query_one("SELECT COUNT(*) FROM published_docs WHERE collection_id = '1'", &[])).unwrap().map_or(0, |r| r.int(0)) == 0);

    let id = &two["/docs/".len()..];
    assert!(hitop_sync_server::published::unpublish(s.app.state(), id).unwrap());
    assert_eq!(s.call("GET", &two, None, None).status, 404, "taken down by the operator");
    assert!(!hitop_sync_server::published::unpublish(s.app.state(), id).unwrap());

    let r = s.call("DELETE", "/v1/me", Some(&ada), Some(json!({ "confirm": "ada@example.com" })));
    assert_eq!(r.status, 200, "{}", r.json);
    assert_eq!(s.call("GET", &three, None, None).status, 404, "deleting the account unpublishes everything");
}

#[test]
fn free_publishes_three_pages_and_paid_plans_more() {
    let s = Server::with("published-plans", |c| c.plan_limits = true);
    let ada = s.sign_in("ada@example.com");
    for id in 1..=4 {
        put_collection(&s, &ada, id, &format!("C{id}"), "t");
    }
    for id in 1..=3 {
        assert_eq!(s.call("PUT", &format!("/v1/library/collection/{id}/docs"), Some(&ada), Some(json!({}))).status, 201);
    }
    let r = s.call("PUT", "/v1/library/collection/4/docs", Some(&ada), Some(json!({})));
    assert_eq!((r.status, r.json["error"].as_str(), r.json["limit"].as_str(), r.json["max"].as_i64()), (402, Some("limit"), Some("publishedDocs"), Some(3)), "{}", r.json);
    assert_eq!(s.call("PUT", "/v1/library/collection/1/docs", Some(&ada), Some(json!({ "indexable": true }))).status, 200, "updating a published page isn't a new one");
    let me = s.call("GET", "/v1/me", Some(&ada), None);
    let personal = format!("personal-{}", me.json["id"].as_str().unwrap());
    hitop_sync_server::limits::set_plan(s.app.state(), &personal, "pro", 0).unwrap();
    assert_eq!(s.call("PUT", "/v1/library/collection/4/docs", Some(&ada), Some(json!({}))).status, 201);
}
