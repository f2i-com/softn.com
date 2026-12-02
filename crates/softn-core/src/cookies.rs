//! Isolated Virtual Cookie Jar and Backend Route Matcher for Sandboxed Backends.
//!
//! Keeps every container's session cookies completely isolated from the host browser's
//! `document.cookie` and routes `/api/*` or `interceptOrigins` requests cleanly.

use crate::archive::BackendConfig;
use crate::egress::{effective_port, parse_http_url};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_COOKIES: usize = 150;
const MAX_COOKIE_BYTES: usize = 4096;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredCookie {
    pub name: String,
    pub value: String,
    pub path: String,
    pub http_only: bool,
    pub secure: bool,
    pub expires_at_ms: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VirtualCookieJar {
    cookies: BTreeMap<String, StoredCookie>,
}

fn is_valid_cookie_token(s: &str) -> bool {
    !s.is_empty()
        && s.bytes().all(|b| {
            b > 0x20
                && b < 0x7f
                && !matches!(
                    b,
                    b'(' | b')' | b'<' | b'>' | b'@' | b',' | b';' | b':' | b'\\'
                        | b'"' | b'/' | b'[' | b']' | b'?' | b'=' | b'{' | b'}'
                )
        })
}

fn is_valid_cookie_value(s: &str) -> bool {
    s.bytes().all(|b| (0x20..0x7f).contains(&b) && b != b';')
}

/// Parse RFC 1123 / IMF-fixdate / RFC 850-ish `Expires` date string into epoch milliseconds.
fn parse_http_date_ms(raw: &str) -> Option<i64> {
    // Examples: "Thu, 01 Jan 1970 00:00:00 GMT", "Wed, 21-Oct-2015 07:28:00 GMT"
    let cleaned = raw.trim().replace('-', " ");
    let parts: Vec<&str> = cleaned.split_whitespace().collect();
    // Skip optional weekday token ("Thu," or "Thursday,")
    let slice = if parts.first().is_some_and(|p| p.ends_with(',') || p.chars().all(|c| c.is_ascii_alphabetic())) {
        parts.get(1..)?
    } else {
        &parts[..]
    };
    if slice.len() < 4 {
        return None;
    }
    let day: i64 = slice[0].parse().ok()?;
    let month: i64 = match slice[1].to_ascii_lowercase().as_str() {
        "jan" => 1,
        "feb" => 2,
        "mar" => 3,
        "apr" => 4,
        "may" => 5,
        "jun" => 6,
        "jul" => 7,
        "aug" => 8,
        "sep" => 9,
        "oct" => 10,
        "nov" => 11,
        "dec" => 12,
        _ => return None,
    };
    let mut year: i64 = slice[2].parse().ok()?;
    if year < 70 {
        year += 2000;
    } else if year < 100 {
        year += 1900;
    }
    if !(1601..=9999).contains(&year) {
        return None;
    }
    let hms: Vec<&str> = slice[3].split(':').collect();
    if hms.len() != 3 {
        return None;
    }
    let hour: i64 = hms[0].parse().ok()?;
    let min: i64 = hms[1].parse().ok()?;
    let sec: i64 = hms[2].parse().ok()?;
    if !(1..=31).contains(&day) || !(0..=23).contains(&hour) || !(0..=59).contains(&min) || !(0..=60).contains(&sec) {
        return None;
    }
    // Howard Hinnant days_from_civil algorithm
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days
        .checked_mul(86400)?
        .checked_add(hour * 3600 + min * 60 + sec)?;
    secs.checked_mul(1000)
}

fn cookie_storage_key(name: &str, path: &str) -> String {
    format!("{path}\0{name}")
}

impl VirtualCookieJar {
    pub fn new() -> Self {
        Self::default()
    }

    /// Parse and store a `Set-Cookie` header value. `now_ms` is the current epoch time in ms.
    pub fn set_cookie(&mut self, header: &str, request_path: &str, now_ms: i64) {
        if header.len() > MAX_COOKIE_BYTES {
            return;
        }
        let mut parts = header.split(';');
        let Some(pair) = parts.next() else {
            return;
        };
        let Some((raw_name, raw_val)) = pair.split_once('=') else {
            return;
        };
        let name = raw_name.trim().to_string();
        let value = raw_val.trim().to_string();
        if !is_valid_cookie_token(&name) || !is_valid_cookie_value(&value) {
            return;
        }
        let req_path_only = request_path.split(&['?', '#'][..]).next().unwrap_or("/");
        let default_path = match req_path_only.rfind('/') {
            Some(idx) if idx > 0 => req_path_only[..idx].to_string(),
            _ => "/".to_string(),
        };
        let mut cookie = StoredCookie {
            name: name.clone(),
            value,
            path: default_path,
            http_only: false,
            secure: false,
            expires_at_ms: None,
        };
        let mut has_max_age = false;
        let mut expired = false;

        for attr in parts {
            let trimmed = attr.trim();
            if trimmed.eq_ignore_ascii_case("httponly") {
                cookie.http_only = true;
            } else if trimmed.eq_ignore_ascii_case("secure") {
                cookie.secure = true;
            } else if let Some((k, v)) = trimmed.split_once('=') {
                let kl = k.trim().to_ascii_lowercase();
                let vv = v.trim();
                if kl == "path" && vv.starts_with('/') && !vv.bytes().any(|b| b < 0x20 || b == 0x7f) {
                    cookie.path = vv.to_string();
                } else if kl == "max-age" {
                    if let Ok(secs) = vv.parse::<i64>() {
                        has_max_age = true;
                        if secs <= 0 {
                            expired = true;
                        } else {
                            expired = false;
                            cookie.expires_at_ms = Some(now_ms.saturating_add(secs.saturating_mul(1000)));
                        }
                    }
                } else if kl == "expires" && !has_max_age {
                    if let Some(exp_ms) = parse_http_date_ms(vv) {
                        if exp_ms <= now_ms {
                            expired = true;
                        } else {
                            cookie.expires_at_ms = Some(exp_ms);
                        }
                    }
                }
            }
        }

        let key = cookie_storage_key(&cookie.name, &cookie.path);
        if expired {
            self.cookies.remove(&key);
            return;
        }
        if !self.cookies.contains_key(&key) && self.cookies.len() >= MAX_COOKIES {
            // Evict expired cookies first; if still full, prefer evicting non-HttpOnly cookies so
            // guest JS cookie-tossing cannot evict HttpOnly session cookies.
            self.cookies.retain(|_, c| c.expires_at_ms.is_none_or(|exp| exp > now_ms));
            if self.cookies.len() >= MAX_COOKIES {
                let victim = self
                    .cookies
                    .iter()
                    .find(|(_, c)| !c.http_only)
                    .map(|(k, _)| k.clone())
                    .or_else(|| if cookie.http_only { self.cookies.keys().next().cloned() } else { None });
                if let Some(evict_key) = victim {
                    self.cookies.remove(&evict_key);
                } else {
                    return;
                }
            }
        }
        self.cookies.insert(key, cookie);
    }

    /// Build a `Cookie` request header for `request_path`, pruning expired cookies.
    pub fn cookie_header(&mut self, request_path: &str, now_ms: i64, include_http_only: bool) -> String {
        self.cookie_header_for_scheme(request_path, now_ms, include_http_only, true)
    }

    /// Build a `Cookie` request header respecting the `Secure` attribute when `is_secure` is false.
    pub fn cookie_header_for_scheme(
        &mut self,
        request_path: &str,
        now_ms: i64,
        include_http_only: bool,
        is_secure: bool,
    ) -> String {
        self.cookies.retain(|_, c| c.expires_at_ms.is_none_or(|exp| exp > now_ms));
        let clean_path = request_path.split(&['?', '#'][..]).next().unwrap_or("/");
        let mut matched: Vec<&StoredCookie> = self
            .cookies
            .values()
            .filter(|c| (include_http_only || !c.http_only) && (!c.secure || is_secure) && path_matches(clean_path, &c.path))
            .collect();
        // RFC 6265 §5.4: longer (more specific) paths first, then deterministic name order
        matched.sort_by(|a, b| b.path.len().cmp(&a.path.len()).then_with(|| a.name.cmp(&b.name)));
        matched
            .into_iter()
            .map(|c| format!("{}={}", c.name, c.value))
            .collect::<Vec<_>>()
            .join("; ")
    }

    pub fn list(&self) -> Vec<StoredCookie> {
        self.cookies.values().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.cookies.clear();
    }
}

fn path_matches(request_path: &str, cookie_path: &str) -> bool {
    if cookie_path == "/" {
        return true;
    }
    if request_path == cookie_path {
        return true;
    }
    if let Some(rest) = request_path.strip_prefix(cookie_path) {
        return cookie_path.ends_with('/') || rest.starts_with('/');
    }
    false
}

/// Normalize a backend request path (resolving `.` and `..`, decoding `%2e` / `%2f` checks).
/// Returns `None` if traversal escapes root or contains backslashes/control bytes.
fn normalize_backend_path(raw: &str) -> Option<String> {
    if raw.bytes().any(|b| b < 0x20 || b == 0x7f || b == b'\\') {
        return None;
    }
    let had_trailing_slash = raw.len() > 1 && raw.ends_with('/');
    let mut stack: Vec<&str> = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        let lower = seg.to_ascii_lowercase();
        if lower.contains("%2f") || lower.contains("%5c") || lower.contains("%00") {
            return None;
        }
        if seg == ".." || lower == "%2e%2e" || lower == ".%2e" || lower == "%2e." {
            stack.pop()?;
            continue;
        }
        if lower == "%2e" {
            continue;
        }
        stack.push(seg);
    }
    if stack.is_empty() {
        Some("/".to_string())
    } else if had_trailing_slash {
        Some(format!("/{}/", stack.join("/")))
    } else {
        Some(format!("/{}", stack.join("/")))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MatchedBackendTarget {
    pub path: String,
    pub query: String,
}

/// Determine whether a frontend `fetch(url)` should be routed to the container's sandboxed backend.
pub fn match_backend_target(url: &str, config: &BackendConfig) -> Option<MatchedBackendTarget> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.starts_with("//") {
        return None;
    }

    let (raw_path, query) = if trimmed.starts_with('/') {
        split_path_query(trimmed)
    } else {
        let parsed = parse_http_url(trimmed)?;
        let is_virtual = parsed.scheme == "https"
            && parsed.host == "app.softn.local"
            && effective_port(&parsed) == 443;
        let intercepted = is_virtual
            || config.intercept_origins.iter().any(|o| {
                let Some(ref_url) = parse_http_url(o.trim().trim_end_matches('/')) else {
                    return false;
                };
                parsed.scheme == ref_url.scheme
                    && parsed.host == ref_url.host
                    && effective_port(&parsed) == effective_port(&ref_url)
            });
        if !intercepted {
            return None;
        }
        split_path_query(&parsed.path_and_query)
    };

    let path = normalize_backend_path(&raw_path)?;

    let mode = config.mode.as_deref().unwrap_or("api");
    let default_routes: &[&str] = if mode == "ssr" { &["/"] } else { &["/api/", "/ws"] };
    let routes: Vec<&str> = if config.routes.is_empty() {
        default_routes.to_vec()
    } else {
        config.routes.iter().map(String::as_str).collect()
    };

    let matched = routes.iter().any(|prefix| {
        let clean = prefix.strip_suffix('*').unwrap_or(prefix);
        if clean == "/" || clean.is_empty() {
            true
        } else if clean.ends_with('/') {
            path.starts_with(clean) || path == clean.trim_end_matches('/')
        } else {
            path == clean || path.starts_with(&format!("{clean}/"))
        }
    });

    if matched {
        Some(MatchedBackendTarget { path, query })
    } else {
        None
    }
}

fn split_path_query(s: &str) -> (String, String) {
    let no_hash = s.split('#').next().unwrap_or(s);
    match no_hash.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (no_hash.to_string(), String::new()),
    }
}

pub fn status_text_for(code: u16) -> &'static str {
    match code {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        301 => "Moved Permanently",
        302 => "Found",
        304 => "Not Modified",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        410 => "Gone",
        422 => "Unprocessable Entity",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "OK",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn virtual_cookie_jar_isolates_httponly_and_expiry() {
        let mut jar = VirtualCookieJar::new();
        jar.set_cookie("sid=abc123; Path=/api; HttpOnly; Max-Age=60", "/api/login", 1_000);
        jar.set_cookie("theme=dark; Path=/", "/", 1_000);
        assert_eq!(jar.cookie_header("/api/orders", 2_000, true), "sid=abc123; theme=dark");
        assert_eq!(jar.cookie_header("/api/orders", 2_000, false), "theme=dark");
        assert_eq!(jar.cookie_header("/api/orders", 70_000, true), "theme=dark");
    }

    #[test]
    fn routes_api_and_intercepted_origins() {
        let cfg = BackendConfig {
            runtime: "php".into(),
            entry: "backend/index.php".into(),
            root: Some("backend".into()),
            mode: Some("api".into()),
            routes: vec!["/api/".into()],
            intercept_origins: vec!["http://localhost:8080".into()],
            env: BTreeMap::new(),
            php_mode: None,
        };
        assert_eq!(
            match_backend_target("/api/items?limit=10", &cfg),
            Some(MatchedBackendTarget {
                path: "/api/items".into(),
                query: "limit=10".into(),
            })
        );
        assert_eq!(
            match_backend_target("http://localhost:8080/api/health", &cfg),
            Some(MatchedBackendTarget {
                path: "/api/health".into(),
                query: "".into(),
            })
        );
        assert_eq!(match_backend_target("/assets/app.js", &cfg), None);
        // Security regressions: host prefix confusion, protocol-relative URL, path traversal
        assert_eq!(match_backend_target("https://app.softn.local.evil.com/api/items", &cfg), None);
        assert_eq!(match_backend_target("//evil.com/api/items", &cfg), None);
        assert_eq!(match_backend_target("/api/../../secret", &cfg), None);
        let wildcard_cfg = BackendConfig {
            routes: vec!["/api/*".into()],
            ..cfg
        };
        assert_eq!(
            match_backend_target("/api/items?x=1", &wildcard_cfg),
            Some(MatchedBackendTarget {
                path: "/api/items".into(),
                query: "x=1".into(),
            })
        );
    }

    #[test]
    fn cookie_jar_honors_expires_and_rejects_crlf() {
        let mut jar = VirtualCookieJar::new();
        jar.set_cookie("sid=ok; Path=/; Expires=Wed, 21 Oct 2099 07:28:00 GMT", "/", 1_700_000_000_000);
        jar.set_cookie("bad=a\r\nX-Inject: 1; Path=/", "/", 1_700_000_000_000);
        assert_eq!(jar.cookie_header("/", 1_700_000_000_000, true), "sid=ok");
        jar.set_cookie("sid=deleted; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT", "/", 1_700_000_000_000);
        assert_eq!(jar.cookie_header("/", 1_700_000_000_000, true), "");
    }
}
