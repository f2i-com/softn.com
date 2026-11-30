//! Hardened SSRF, IPv4/IPv6/IMDS, embedding-host, and network egress policy.
//!
//! Enforces strict zero-egress by default: external URLs require explicit `net`
//! capability grant, an allowlisted host rule, and must never target private/local
//! networks, cloud metadata endpoints (IMDS), or the embedding host origin.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EgressPolicy {
    pub net_granted: bool,
    pub allowed_hosts: Vec<String>,
    pub allow_private_net: bool,
    pub embedding_origin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedUrl {
    pub scheme: String,
    pub host: String,
    pub port: Option<u16>,
    pub path_and_query: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EgressDecision {
    pub allowed: bool,
    pub reason: Option<String>,
    pub normalized_url: Option<String>,
}

impl EgressDecision {
    fn allow(url: String) -> Self {
        Self {
            allowed: true,
            reason: None,
            normalized_url: Some(url),
        }
    }
    fn deny(reason: impl Into<String>) -> Self {
        Self {
            allowed: false,
            reason: Some(reason.into()),
            normalized_url: None,
        }
    }
}

/// Lightweight RFC 3986 / WHATWG-compatible HTTP(S)/WS(S) URL parser (zero external crates).
pub fn parse_http_url(raw: &str) -> Option<ParsedUrl> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return None;
    }
    let colon = trimmed.find("://")?;
    let scheme = trimmed[..colon].to_ascii_lowercase();
    if !matches!(scheme.as_str(), "http" | "https" | "ws" | "wss") {
        return None;
    }
    let rest = &trimmed[colon + 3..];
    let authority_end = rest.find(&['/', '?', '#'][..]).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty()
        || !authority.is_ascii()
        || authority.contains('@')
        || authority.contains('\\')
        || authority.contains('%')
        || authority.contains(' ')
    {
        // Reject userinfo (`user:pass@host`), backslashes, spaces, percent-encoding, and non-ASCII
        // confusables in authority to prevent WHATWG/IDNA SSRF and embedding-origin bypasses.
        return None;
    }
    let path_and_query = if authority_end < rest.len() {
        rest[authority_end..].to_string()
    } else {
        "/".to_string()
    };

    let (host_raw, port) = if authority.starts_with('[') {
        let close = authority.find(']')?;
        let host_part = &authority[..=close];
        let after = &authority[close + 1..];
        let port = if after.is_empty() {
            None
        } else if let Some(p_str) = after.strip_prefix(':') {
            if p_str.is_empty() {
                None
            } else {
                let p = p_str.parse::<u16>().ok()?;
                if p == 0 {
                    return None;
                }
                Some(p)
            }
        } else {
            return None;
        };
        (host_part, port)
    } else if let Some(c) = authority.rfind(':') {
        let host_part = &authority[..c];
        if host_part.contains(':') {
            return None;
        }
        let p_str = &authority[c + 1..];
        let port = if p_str.is_empty() {
            None
        } else {
            let p = p_str.parse::<u16>().ok()?;
            if p == 0 {
                return None;
            }
            Some(p)
        };
        (host_part, port)
    } else {
        (authority, None)
    };

    let host = host_raw.to_ascii_lowercase().trim_end_matches('.').to_string();
    if host.is_empty() {
        return None;
    }
    if host.starts_with('[') {
        if !host.ends_with(']') || parse_ipv6_groups(&host).is_none() {
            return None;
        }
    } else {
        if !host
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        {
            return None;
        }
        for label in host.split('.') {
            if label.is_empty() || label.starts_with('-') || label.ends_with('-') {
                return None;
            }
        }
    }
    Some(ParsedUrl {
        scheme,
        host,
        port,
        path_and_query,
    })
}

pub fn effective_port(url: &ParsedUrl) -> u16 {
    if let Some(p) = url.port {
        return p;
    }
    match url.scheme.as_str() {
        "https" | "wss" => 443,
        "http" | "ws" => 80,
        _ => 0,
    }
}

pub fn parse_ipv4_octets(host: &str) -> Option<[u8; 4]> {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut out = [0u8; 4];
    for (idx, part) in parts.iter().enumerate() {
        if part.is_empty()
            || part.len() > 3
            || (part.len() > 1 && part.starts_with('0'))
            || !part.bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        out[idx] = part.parse::<u8>().ok()?;
    }
    Some(out)
}

/// Also detect non-standard IPv4 encodings (hex `0x7f000001`, octal `0177.0.0.1`, integer `2130706433`).
fn is_obfuscated_numeric_ip(host: &str) -> bool {
    if host.is_empty() || host.starts_with('[') {
        return false;
    }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() > 4 {
        return false;
    }
    // If every label looks like decimal, octal, or hex number, treat as obfuscated IP literal.
    parts.iter().all(|p| {
        if p.is_empty() {
            return false;
        }
        if let Some(hex) = p.strip_prefix("0x").or_else(|| p.strip_prefix("0X")) {
            !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit())
        } else {
            p.bytes().all(|b| b.is_ascii_digit())
        }
    }) && (parts.len() != 4 || parts.iter().any(|p| p.len() > 1 && p.starts_with('0')))
}

pub fn parse_ipv6_groups(host: &str) -> Option<[u16; 8]> {
    let inner = host.strip_prefix('[').and_then(|s| s.strip_suffix(']')).unwrap_or(host);
    if !inner.contains(':') {
        return None;
    }
    let inner = match inner.find('%') {
        Some(idx) => &inner[..idx],
        None => inner,
    };

    let owned_expanded: String;
    let work = if let Some(last_colon) = inner.rfind(':') {
        let tail = &inner[last_colon + 1..];
        if tail.contains('.') {
            let v4 = parse_ipv4_octets(tail)?;
            let hi = ((v4[0] as u16) << 8) | (v4[1] as u16);
            let lo = ((v4[2] as u16) << 8) | (v4[3] as u16);
            owned_expanded = format!("{}{:x}:{:x}", &inner[..=last_colon], hi, lo);
            owned_expanded.as_str()
        } else {
            inner
        }
    } else {
        inner
    };

    let halves: Vec<&str> = work.split("::").collect();
    if halves.len() > 2 {
        return None;
    }

    let parse_side = |s: &str| -> Option<Vec<u16>> {
        if s.is_empty() {
            return Some(Vec::new());
        }
        let mut vals = Vec::new();
        for part in s.split(':') {
            if part.is_empty() || part.len() > 4 || !part.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            vals.push(u16::from_str_radix(part, 16).ok()?);
        }
        Some(vals)
    };

    let left = parse_side(halves[0])?;
    let right = if halves.len() == 2 {
        parse_side(halves[1])?
    } else {
        Vec::new()
    };

    let mut out = [0u16; 8];
    if halves.len() == 1 {
        if left.len() != 8 {
            return None;
        }
        out.copy_from_slice(&left);
        return Some(out);
    }

    if left.len() + right.len() >= 8 {
        return None;
    }
    for (i, v) in left.iter().enumerate() {
        out[i] = *v;
    }
    let right_start = 8 - right.len();
    for (i, v) in right.iter().enumerate() {
        out[right_start + i] = *v;
    }
    Some(out)
}

fn embedded_ipv4_from_ipv6(g: &[u16; 8]) -> Option<[u8; 4]> {
    let is_v4_mapped = g[0..5].iter().all(|&x| x == 0) && g[5] == 0xffff;
    let is_v4_translated = g[0..4].iter().all(|&x| x == 0) && g[4] == 0xffff && g[5] == 0;
    let is_v4_compat = g[0..6].iter().all(|&x| x == 0) && (g[6] != 0 || g[7] > 1);
    let is_nat64 =
        g[0] == 0x0064 && g[1] == 0xff9b && (g[2] == 0 || g[2] == 1) && g[3..6].iter().all(|&x| x == 0);
    if is_v4_mapped || is_v4_translated || is_v4_compat || is_nat64 {
        Some([
            (g[6] >> 8) as u8,
            (g[6] & 0xff) as u8,
            (g[7] >> 8) as u8,
            (g[7] & 0xff) as u8,
        ])
    } else {
        None
    }
}

fn is_metadata_or_unspecified_ipv4(v4: [u8; 4]) -> bool {
    v4[0] == 0
        || (v4[0] == 169 && v4[1] == 254)
        || (v4[0] == 100 && v4[1] == 100 && v4[2] == 100 && v4[3] == 200)
}

pub fn is_metadata_or_unspecified_host(host: &str) -> bool {
    if matches!(
        host,
        "metadata.google.internal" | "metadata.goog" | "instance-data"
    ) {
        return true;
    }
    if let Some(v4) = parse_ipv4_octets(host) {
        return is_metadata_or_unspecified_ipv4(v4);
    }
    if let Some(v6) = parse_ipv6_groups(host) {
        if v6.iter().all(|&n| n == 0) {
            return true;
        }
        if (v6[0] & 0xffc0) == 0xfe80 {
            return true;
        }
        // AWS IPv6 IMDS fd00:ec2::254
        if v6 == [0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254] {
            return true;
        }
        if let Some(emb) = embedded_ipv4_from_ipv6(&v6) {
            return is_metadata_or_unspecified_ipv4(emb);
        }
    }
    false
}

fn is_private_or_local_ipv4(v4: [u8; 4]) -> bool {
    let [a, b, c, _] = v4;
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b)) // CGNAT 100.64.0.0/10
        || (a == 169 && b == 254) // link-local / IMDS
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 192 && b == 168)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

pub fn is_private_or_local_host(host: &str) -> bool {
    if host.is_empty() {
        return true;
    }
    if host == "localhost"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".home.arpa")
        || host.ends_with(".localdomain")
        || host.ends_with(".lan")
        || host.ends_with(".home")
        || host.ends_with(".corp")
        || host.ends_with(".intranet")
        || host.ends_with(".private")
    {
        return true;
    }
    // Single-label hostnames resolve on local search domains.
    if !host.contains('.') && !host.starts_with('[') {
        return true;
    }
    if is_obfuscated_numeric_ip(host) {
        return true;
    }
    if let Some(v4) = parse_ipv4_octets(host) {
        return is_private_or_local_ipv4(v4);
    }
    if host.starts_with('[') && host.contains('%') {
        return true;
    }
    if let Some(v6) = parse_ipv6_groups(host) {
        if v6.iter().all(|&n| n == 0) {
            return true; // ::
        }
        if v6 == [0, 0, 0, 0, 0, 0, 0, 1] {
            return true; // ::1
        }
        if (v6[0] & 0xfe00) == 0xfc00 {
            return true; // fc00::/7 ULA
        }
        if (v6[0] & 0xffc0) == 0xfe80 || (v6[0] & 0xffc0) == 0xfec0 {
            return true; // link-local & site-local
        }
        if (v6[0] & 0xff00) == 0xff00 {
            return true; // multicast
        }
        if v6[0] == 0x0100 && v6[1] == 0 && v6[2] == 0 && v6[3] == 0 {
            return true; // discard
        }
        if v6[0] == 0x0064 && v6[1] == 0xff9b && (v6[2] == 0 || v6[2] == 1) {
            return true; // NAT64
        }
        if v6[0] == 0x2001 && (v6[1] == 0x0000 || v6[1] == 0x0db8) {
            return true; // Teredo / documentation
        }
        if v6[0] == 0x2001 && v6[1] == 0x0002 && v6[2] == 0 {
            return true;
        }
        if v6[0] == 0x2001 && ((v6[1] & 0xfff0) == 0x0010 || (v6[1] & 0xfff0) == 0x0020) {
            return true;
        }
        if v6[0] == 0x2002 || v6[0] == 0x5f00 {
            return true; // 6to4 / SRv6
        }
        if let Some(emb) = embedded_ipv4_from_ipv6(&v6) {
            return is_private_or_local_ipv4(emb);
        }
        return false;
    }
    // Fail closed on unparseable bracketed IPv6 literals.
    host.starts_with('[')
}

pub fn is_loopback_host(host: &str) -> bool {
    if host == "localhost" || host.ends_with(".localhost") {
        return true;
    }
    if let Some(v4) = parse_ipv4_octets(host) {
        return v4[0] == 127;
    }
    if let Some(v6) = parse_ipv6_groups(host) {
        if v6 == [0, 0, 0, 0, 0, 0, 0, 1] {
            return true;
        }
        if let Some(emb) = embedded_ipv4_from_ipv6(&v6) {
            return emb[0] == 127;
        }
    }
    false
}

fn same_transport_scheme(a: &str, b: &str) -> bool {
    fn norm(s: &str) -> &str {
        match s {
            "ws" => "http",
            "wss" => "https",
            other => other,
        }
    }
    norm(a) == norm(b)
}

fn same_host_or_loopback_alias(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if is_loopback_host(a) && is_loopback_host(b) {
        return true;
    }
    if let (Some(ga), Some(gb)) = (parse_ipv6_groups(a), parse_ipv6_groups(b)) {
        if ga == gb {
            return true;
        }
        if let (Some(v4a), Some(v4b)) = (embedded_ipv4_from_ipv6(&ga), embedded_ipv4_from_ipv6(&gb)) {
            return v4a == v4b;
        }
    }
    if let (Some(ga), Some(v4b)) = (parse_ipv6_groups(a), parse_ipv4_octets(b)) {
        if embedded_ipv4_from_ipv6(&ga) == Some(v4b) {
            return true;
        }
    }
    if let (Some(v4a), Some(gb)) = (parse_ipv4_octets(a), parse_ipv6_groups(b)) {
        if embedded_ipv4_from_ipv6(&gb) == Some(v4a) {
            return true;
        }
    }
    false
}

fn targets_embedding_host(target: &ParsedUrl, embedding_origin: Option<&str>, origin_only: bool) -> bool {
    let Some(emb_raw) = embedding_origin else {
        return false;
    };
    let Some(emb) = parse_http_url(emb_raw) else {
        return false;
    };
    if !same_host_or_loopback_alias(&target.host, &emb.host) {
        return false;
    }
    if origin_only && is_loopback_host(&target.host) {
        effective_port(target) == effective_port(&emb)
    } else if origin_only {
        // Block the embedding host across both http and https to prevent downgrade/cross-scheme leaks.
        same_transport_scheme(&target.scheme, &emb.scheme)
            || effective_port(target) == effective_port(&emb)
            || matches!(
                (target.scheme.as_str(), emb.scheme.as_str()),
                ("http" | "ws", "https" | "wss") | ("https" | "wss", "http" | "ws")
            )
    } else {
        true
    }
}

pub fn host_matches_rule(host: &str, rule: &str) -> bool {
    let norm_rule = rule.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
    if norm_rule.is_empty() {
        return false;
    }
    if norm_rule == "*" {
        return true;
    }
    if let Some(suffix) = norm_rule.strip_prefix("*.") {
        if suffix.is_empty() || !suffix.contains('.') {
            return false;
        }
        return host.ends_with(&format!(".{suffix}")) && host.len() > suffix.len() + 1;
    }
    host == norm_rule
}

/// Evaluate whether an external URL may be contacted under `policy`.
///
/// `origin_only` should be `true` for active `fetch`/`WebSocket` checks and `false` for passive
/// subresources (`<img>`, CSS `url()`) where even alternate ports on the embedding host are blocked.
pub fn check_external_url(raw_url: &str, policy: &EgressPolicy, origin_only: bool) -> EgressDecision {
    let Some(parsed) = parse_http_url(raw_url) else {
        return EgressDecision::deny("Invalid or unsupported URL scheme");
    };
    if is_obfuscated_numeric_ip(&parsed.host) {
        return EgressDecision::deny("Blocked obfuscated numeric IP literal");
    }
    if is_metadata_or_unspecified_host(&parsed.host) {
        return EgressDecision::deny("Blocked cloud metadata or unspecified address");
    }
    if targets_embedding_host(&parsed, policy.embedding_origin.as_deref(), origin_only) {
        return EgressDecision::deny("Blocked request targeting embedding host");
    }
    if !policy.net_granted {
        return EgressDecision::deny("Network capability not granted");
    }
    let is_private = is_private_or_local_host(&parsed.host);
    if is_private && !policy.allow_private_net {
        return EgressDecision::deny("Blocked private or local network address");
    }
    if !policy.allowed_hosts.is_empty()
        && !policy
            .allowed_hosts
            .iter()
            .any(|rule| host_matches_rule(&parsed.host, rule))
    {
        return EgressDecision::deny(format!("Host '{}' is not in net.allowed_hosts", parsed.host));
    }
    let normalized = match parsed.port {
        Some(p) => format!("{}://{}:{}{}", parsed.scheme, parsed.host, p, parsed.path_and_query),
        None => format!("{}://{}{}", parsed.scheme, parsed.host, parsed.path_and_query),
    };
    EgressDecision::allow(normalized)
}

/// Check whether a `data:` URI is safe for passive media/CSS subresources (no HTML/JS/SVG scripts).
pub fn is_safe_data_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("data:") else {
        return false;
    };
    let Some((header, _payload)) = rest.split_once(',') else {
        return false;
    };
    let mime = header.split(';').next().unwrap_or("").trim();
    const SAFE_DATA_MIMES: &[&str] = &[
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/gif",
        "image/webp",
        "image/avif",
        "image/x-icon",
        "image/vnd.microsoft.icon",
        "font/woff",
        "font/woff2",
        "font/ttf",
        "font/otf",
        "audio/mpeg",
        "audio/wav",
        "audio/ogg",
        "audio/webm",
        "video/mp4",
        "video/webm",
    ];
    SAFE_DATA_MIMES.contains(&mime)
}

/// Validate an embedded `<iframe>` target URL: strictly `https:`, non-private, non-embedding, and net-granted.
pub fn check_frame_url(raw_url: &str, policy: &EgressPolicy) -> EgressDecision {
    let Some(parsed) = parse_http_url(raw_url) else {
        return EgressDecision::deny("Invalid frame URL");
    };
    if parsed.scheme != "https" {
        return EgressDecision::deny("Embedded frames require https://");
    }
    if is_private_or_local_host(&parsed.host) {
        return EgressDecision::deny("Embedded frames cannot target private or local hosts");
    }
    check_external_url(raw_url, policy, false)
}

/// Helper to build an `EgressPolicy` from granted capabilities and `permission.json`.
pub fn policy_from_permissions(
    granted: &BTreeSet<String>,
    allowed_hosts: Vec<String>,
    embedding_origin: Option<String>,
) -> EgressPolicy {
    EgressPolicy {
        net_granted: granted.contains("net"),
        allowed_hosts,
        allow_private_net: false,
        embedding_origin,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_ssrf_imds_ipv6_and_embedding_host() {
        let policy = EgressPolicy {
            net_granted: true,
            allowed_hosts: vec!["*".to_string()],
            allow_private_net: false,
            embedding_origin: Some("https://softn.com".to_string()),
        };
        assert!(!check_external_url("http://169.254.169.254/latest/meta-data", &policy, true).allowed);
        assert!(!check_external_url("http://[::ffff:127.0.0.1]/admin", &policy, true).allowed);
        assert!(!check_external_url("http://[::ffff:012.0.0.1]/internal", &policy, true).allowed);
        assert!(!check_external_url("http://[fd00:ec2::254]/latest", &policy, true).allowed);
        assert!(!check_external_url("http://0x7f000001/", &policy, true).allowed);
        assert!(!check_external_url("http://0177.0.0.1/", &policy, true).allowed);
        assert!(!check_external_url("https://softn.com/api/secret", &policy, true).allowed);
        assert!(!check_external_url("wss://softn.com/api/sync/app", &policy, true).allowed);
        assert!(!check_external_url("https://user:pass@api.example.com/", &policy, true).allowed);
        let explicit_obfuscated = EgressPolicy {
            net_granted: true,
            allowed_hosts: vec!["0xa9fea9fe".to_string(), "2852039166".to_string()],
            allow_private_net: false,
            embedding_origin: None,
        };
        assert!(!check_external_url("http://0xa9fea9fe/latest/meta-data", &explicit_obfuscated, true).allowed);
        assert!(!check_external_url("http://2852039166/latest/meta-data", &explicit_obfuscated, true).allowed);
        assert!(check_external_url("https://api.example.com/v1/items", &policy, true).allowed);
    }

    #[test]
    fn enforces_host_allowlist_and_wildcards() {
        let policy = EgressPolicy {
            net_granted: true,
            allowed_hosts: vec!["*.github.com".to_string(), "example.org".to_string()],
            allow_private_net: false,
            embedding_origin: None,
        };
        assert!(check_external_url("https://api.github.com/repos", &policy, true).allowed);
        assert!(!check_external_url("https://github.com/repos", &policy, true).allowed);
        assert!(check_external_url("https://example.org/data.json", &policy, true).allowed);
        assert!(!check_external_url("https://evil.org/steal", &policy, true).allowed);
    }

    #[test]
    fn blocks_svg_and_html_data_urls() {
        assert!(is_safe_data_url("data:image/png;base64,iVBORw0KGgo="));
        assert!(!is_safe_data_url("data:text/html,<script>alert(1)</script>"));
        assert!(!is_safe_data_url("data:image/svg+xml,<svg onload=alert(1)>"));
    }
}
