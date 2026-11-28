//! Old guide URLs: the guides moved from `/terms/<name>.html` to
//! `/guides/<name>/` (2026-11-06, "terms" read as legal terms). Every old
//! address answers with a 301 to its new one, so links and search results
//! keep working, except the guides removed on purpose ([`GONE`]): 410.

use rust_web_server::header::Header;
use rust_web_server::prelude::*;

/// Guides removed on purpose (owner, 2026-11-29: no comparisons with other products on the site):
/// their addresses, new and old, answer 410 Gone, so search engines drop them.
pub const GONE: [&str; 6] = ["hitop-vs-postman", "hitop-vs-insomnia", "hitop-vs-bruno", "hitop-vs-yaak", "postman-alternative", "migrate-from-postman"];

/// Every `/guides/` address of a removed guide (its page, with and without the slash, and its
/// Markdown copy): main.rs routes each to [`gone`].
pub const GONE_PATHS: [&str; 18] = [
    "/guides/hitop-vs-postman/", "/guides/hitop-vs-postman", "/guides/hitop-vs-postman.md",
    "/guides/hitop-vs-insomnia/", "/guides/hitop-vs-insomnia", "/guides/hitop-vs-insomnia.md",
    "/guides/hitop-vs-bruno/", "/guides/hitop-vs-bruno", "/guides/hitop-vs-bruno.md",
    "/guides/hitop-vs-yaak/", "/guides/hitop-vs-yaak", "/guides/hitop-vs-yaak.md",
    "/guides/postman-alternative/", "/guides/postman-alternative", "/guides/postman-alternative.md",
    "/guides/migrate-from-postman/", "/guides/migrate-from-postman", "/guides/migrate-from-postman.md",
];

/// 410 Gone, for a removed guide.
pub fn gone() -> Response {
    Response::get_response(STATUS_CODE_REASON_PHRASE.n410_gone, None, None)
}

/// The new address of an old guide URL, or `None` when `path` isn't one (or is a removed guide's).
pub fn guide_location(path: &str) -> Option<String> {
    let rest = match path {
        "/terms" | "/terms/" => return Some("/guides/".to_string()),
        _ => path.strip_prefix("/terms/")?,
    };
    let (name, markdown) = match rest.strip_suffix(".html") {
        Some(name) => (name, false),
        None => (rest.strip_suffix(".md")?, true),
    };
    let valid = !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !valid || GONE.contains(&name) {
        return None;
    }
    Some(if markdown { format!("/guides/{name}.md") } else { format!("/guides/{name}/") })
}

/// `GET /terms…`: a 301 to the guide's new address, 410 for a removed guide, else 404.
pub fn redirect(request: &Request) -> Response {
    let path = request.request_uri.split(['?', '#']).next().unwrap_or("");
    let name = path.strip_prefix("/terms/").and_then(|r| r.strip_suffix(".html").or_else(|| r.strip_suffix(".md")));
    if name.is_some_and(|n| GONE.contains(&n)) {
        return gone();
    }
    match guide_location(path) {
        Some(location) => {
            let mut response = Response::get_response(STATUS_CODE_REASON_PHRASE.n301_moved_permanently, None, None);
            response.headers.push(Header::new("Location", location));
            response
        }
        None => Response::get_response(STATUS_CODE_REASON_PHRASE.n404_not_found, None, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_old_guide_urls() {
        assert_eq!(guide_location("/terms/").as_deref(), Some("/guides/"));
        assert_eq!(guide_location("/terms").as_deref(), Some("/guides/"));
        assert_eq!(guide_location("/terms/rest-api-testing.html").as_deref(), Some("/guides/rest-api-testing/"));
        assert_eq!(guide_location("/terms/rest-api-testing.md").as_deref(), Some("/guides/rest-api-testing.md"));
        // Removed guides aren't redirected (main.rs answers 410 for them).
        assert_eq!(guide_location("/terms/hitop-vs-postman.html"), None);
    }

    #[test]
    fn refuses_anything_else() {
        assert_eq!(guide_location("/terms/x"), None);
        assert_eq!(guide_location("/terms/.html"), None);
        assert_eq!(guide_location("/terms/a/b.html"), None);
        assert_eq!(guide_location("/terms/%2e%2e.html"), None);
        assert_eq!(guide_location("/terms/https://evil.example.html"), None);
        assert_eq!(guide_location("/termsx/a.html"), None);
        assert_eq!(guide_location("/guides/a/"), None);
    }

    #[test]
    fn answers_301_with_location() {
        let request = Request { method: "GET".into(), request_uri: "/terms/collections-in-git.html?x=1".into(), http_version: "HTTP/1.1".into(), headers: vec![], body: Default::default() };
        let response = redirect(&request);
        assert_eq!(response.status_code, 301);
        let location = response.headers.iter().find(|h| h.name.eq_ignore_ascii_case("location")).map(|h| h.value.to_string());
        assert_eq!(location.as_deref(), Some("/guides/collections-in-git/"));
        let request = Request { request_uri: "/terms/../etc.html".into(), ..request };
        assert_eq!(redirect(&request).status_code, 404);
    }
}
