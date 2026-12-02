//! `softn.net.fetch` for the desktop runtime, made from this side.
//!
//! The webview's CSP keeps `connect-src` to the runtime itself and the few
//! hosts it downloads from, so a bundle's network access cannot be the page's
//! `fetch`. The page hands the request here instead (the renderer's
//! `netFetchHandler`, see src/nativeNetFetch.ts), together with the `net`
//! entry the person granted, and this makes the request only when that entry
//! permits the destination.
//!
//! The rules are the runtime's own (`describeNetDestination` in @softn/core's
//! egress-policy.ts): http(s) only, plain HTTP only with `allow_http`, and a
//! non-empty `allowed_hosts` names every host that may be reached. The page
//! checks the same rules before it asks; this repeats them where the request
//! is actually made, and for the redirect the page never sees, which is
//! refused rather than followed — as the page's `fetch` does with
//! `redirect: 'error'` — so an allowed host cannot forward the request to one
//! that is not.
//!
//! `net` with no host list is the internet, not the person's own computer or
//! network: an address there (loopback, private, link-local, `localhost`, a
//! `.local` name) is reached only when `allowed_hosts` names it. A request
//! made here, with no CORS between it and the answer, would otherwise read a
//! router's admin page or a development server.
//!
//! Every name is looked up here, for every request, and the request is sent to
//! the addresses that were checked and no others, so a name cannot change what
//! it leads to between the check and the request. A name the list does not
//! hold that leads to the local network is refused. One the list holds is
//! reached: as it is, when it says itself that it is local (`localhost`, a
//! `.local` name, an address), since the person read it so in the question
//! (such hosts are named first, and any past the names shown are counted);
//! after a second question, when it looks like a server on the internet and
//! leads to the local network, which the first question did not say
//! (consent.rs). Its owner can point it anywhere, and a router or a printer
//! answers to anyone who reaches it. Both desktop and mobile enforce both
//! native consent questions.
//!
//! A proxy the system or the environment sets (`HTTPS_PROXY`, the system's
//! proxy settings) is used as the client finds it, and then the proxy looks the
//! name up, not this: the checks above hold for the name as written, but what
//! it leads to is the proxy's to decide.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::time::Duration;
use url::{Host, Url};

#[cfg(target_os = "android")]
static ANDROID_ROOT_CERTS: std::sync::LazyLock<Vec<reqwest::Certificate>> =
    std::sync::LazyLock::new(|| {
        webpki_root_certs::TLS_SERVER_ROOT_CERTS
            .iter()
            .filter_map(|der| reqwest::Certificate::from_der(der.as_ref()).ok())
            .collect()
    });

/// The same cap the script runtime puts on a response it reads itself.
pub const MAX_RESPONSE_BYTES: usize = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 15_000;
const MAX_TIMEOUT_MS: u64 = 60_000;

/// One request, as the page's handler sends it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetRequest {
    pub url: String,
    #[serde(default)]
    pub method: Option<String>,
    #[serde(default)]
    pub headers: Option<HashMap<String, String>>,
    #[serde(default)]
    pub body: Option<String>,
    /// Optional base64-encoded binary request body (used by v2 containers).
    #[serde(default)]
    pub body_base64: Option<String>,
    /// When true, return lossless `bodyBase64` (and omit UTF-8 `body`) to avoid IPC double-encoding.
    #[serde(default)]
    pub binary_response: bool,
    #[serde(default)]
    pub timeout_ms: Option<f64>,
    /// The granted `net.allow_http`.
    #[serde(default)]
    pub allow_http: bool,
    /// The granted `net.allowed_hosts`; empty means every host.
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
}

/// What `softn.net.fetch` answers with: the shape the script runtime returns.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetResponse {
    pub ok: bool,
    pub status: u16,
    pub status_text: String,
    pub body: String,
    /// Base64-encoded lossless response bytes (populated only when `binaryResponse: true`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_base64: Option<String>,
    pub headers: HashMap<String, String>,
}

fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 0x3f) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 0x3f) as usize] as char } else { '=' });
    }
    out
}

fn b64_decode(input: &str) -> Result<Vec<u8>, String> {
    let max_b64 = MAX_RESPONSE_BYTES.div_ceil(3) * 4;
    let mut clean = Vec::with_capacity(input.len().min(max_b64));
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if clean.len() == max_b64 {
            return Err("Network request body is too large".to_string());
        }
        clean.push(b);
    }
    if clean.is_empty() {
        return Ok(Vec::new());
    }
    if !clean.len().is_multiple_of(4) {
        return Err("Invalid base64 request body".to_string());
    }
    let trailing_pad = if clean[clean.len() - 1] == b'=' {
        if clean[clean.len() - 2] == b'=' { 2 } else { 1 }
    } else {
        0
    };
    let decoded_len = (clean.len() / 4) * 3 - trailing_pad;
    if decoded_len > MAX_RESPONSE_BYTES {
        return Err("Network request body is too large".to_string());
    }
    let val = |b: u8| -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(decoded_len);
    let num_chunks = clean.len() / 4;
    for (idx, chunk) in clean.chunks_exact(4).enumerate() {
        let is_last = idx + 1 == num_chunks;
        let c0 = val(chunk[0]).ok_or_else(|| "Invalid base64 request body".to_string())?;
        let c1 = val(chunk[1]).ok_or_else(|| "Invalid base64 request body".to_string())?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if (pad2 || pad3) && !is_last {
            return Err("Invalid base64 request body".to_string());
        }
        if pad2 && !pad3 {
            return Err("Invalid base64 request body".to_string());
        }
        let c2 = if pad2 { 0 } else { val(chunk[2]).ok_or_else(|| "Invalid base64 request body".to_string())? };
        let c3 = if pad3 { 0 } else { val(chunk[3]).ok_or_else(|| "Invalid base64 request body".to_string())? };
        if (pad2 && (c1 & 0x0f) != 0) || (pad3 && (c2 & 0x03) != 0) {
            return Err("Invalid base64 request body".to_string());
        }
        let n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((n >> 16) & 0xff) as u8);
        if !pad2 {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if !pad3 {
            out.push((n & 0xff) as u8);
        }
    }
    Ok(out)
}

/// Whether the granted `net` entry permits this URL, in the runtime's words.
pub fn check_destination(url: &str, allow_http: bool, allowed_hosts: &[String]) -> Result<Url, String> {
    let parsed = Url::parse(url).map_err(|_| format!("Invalid URL: {}", url))?;
    match parsed.scheme() {
        "https" => {}
        "http" if allow_http => {}
        "http" => {
            return Err(format!(
                "HTTP not allowed (only HTTPS). Set net.allow_http in permission.json to allow: {}",
                url
            ))
        }
        other => return Err(format!("Scheme not allowed: {}:", other)),
    }
    // `host_str` is the WHATWG hostname the page's URL reports: lowercased,
    // punycoded, an IPv6 address in brackets. The list is compared as
    // written, exactly as the runtime compares it.
    let host = parsed.host_str().unwrap_or("");
    let listed = allowed_hosts.iter().any(|allowed| allowed == host);
    if !allowed_hosts.is_empty() && !listed {
        return Err(format!("Host not allowed: {}", host));
    }
    if !listed && parsed.host().is_some_and(|named| names_local_host(&named)) {
        return Err(local_refusal(host));
    }
    Ok(parsed)
}

fn local_refusal(host: &str) -> String {
    format!(
        "Host not allowed: {} is on this computer or its local network. Name it in net.allowed_hosts to reach it.",
        host
    )
}

/// An address on this computer or its local network: loopback, private, link-local, the
/// shared address space, benchmark/interconnect, unspecified, multicast and broadcast,
/// deprecated site-local, and IPv4 embedded in IPv6 (mapped, compatible, translated,
/// NAT64, and 6to4).
pub fn is_local_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || a == 0
                || (a == 100 && (64..=127).contains(&b))
                || (a == 198 && (b == 18 || b == 19))
                || a >= 240
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_local_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            // Deprecated IPv4-compatible `::/96` (excluding `::` and `::1`, handled below).
            if s[0..6] == [0, 0, 0, 0, 0, 0] && (s[6] != 0 || s[7] > 1) {
                let v4 = Ipv4Addr::from(((s[6] as u32) << 16) | (s[7] as u32));
                return is_local_ip(IpAddr::V4(v4));
            }
            // IPv4-translated `::ffff:0:0:0/96` (RFC 2765).
            if s[0..4] == [0, 0, 0, 0] && s[4] == 0xffff && s[5] == 0 {
                let v4 = Ipv4Addr::from(((s[6] as u32) << 16) | (s[7] as u32));
                return is_local_ip(IpAddr::V4(v4));
            }
            // NAT64 well-known prefix `64:ff9b::/96` (RFC 6052).
            if s[0] == 0x0064 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
                let v4 = Ipv4Addr::from(((s[6] as u32) << 16) | (s[7] as u32));
                return is_local_ip(IpAddr::V4(v4));
            }
            // NAT64 local-use prefix `64:ff9b:1::/48` (RFC 8215).
            if s[0] == 0x0064 && s[1] == 0xff9b && s[2] == 0x0001 {
                return true;
            }
            // 6to4 `2002::/16` embedding an IPv4 address in segments 1..=2.
            if s[0] == 0x2002 {
                let v4 = Ipv4Addr::from(((s[1] as u32) << 16) | (s[2] as u32));
                if is_local_ip(IpAddr::V4(v4)) {
                    return true;
                }
            }
            let first = s[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                || (first & 0xffc0) == 0xfec0
        }
    }
}

/// A host the URL itself says is local: an address above, `localhost`, or a name kept for
/// local networks.
fn names_local_host<S: AsRef<str>>(host: &Host<S>) -> bool {
    match host {
        Host::Ipv4(ip) => is_local_ip(IpAddr::V4(*ip)),
        Host::Ipv6(ip) => is_local_ip(IpAddr::V6(*ip)),
        Host::Domain(name) => {
            let name = name.as_ref().trim_end_matches('.').to_ascii_lowercase();
            name == "localhost"
                || [".localhost", ".local", ".internal", ".home.arpa"]
                    .iter()
                    .any(|suffix| name.ends_with(suffix))
        }
    }
}

/// Whether a host as `allowed_hosts` writes it says itself that it is on this computer or
/// the local network (the network question labels it so).
pub fn is_local_host(host: &str) -> bool {
    Host::parse(host).is_ok_and(|parsed| names_local_host(&parsed))
}

/// Where a request goes, once its name is looked up.
#[derive(Debug, PartialEq)]
pub enum Destination {
    /// The URL names an address: there is nothing to look up.
    Address,
    /// A name and the addresses checked for it, which the request is sent to and no others.
    Name {
        name: String,
        addresses: Vec<SocketAddr>,
        /// For a listed name that looks like a server on the internet and leads to this
        /// computer or the local network: every distinct such address in `addresses`. The
        /// person is asked about each before the request is made so a second unapproved
        /// local IP in the same DNS answer cannot be reached via fallback.
        local: Vec<IpAddr>,
    },
}

/// How a name is looked up: the system's resolver, or a stand-in in the tests.
pub type Lookup = fn(&str, u16) -> std::io::Result<Vec<SocketAddr>>;

pub fn system_lookup(name: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
    (name, port).to_socket_addrs().map(|found| found.collect())
}

/// What a lookup of `name` found, judged by the grant.
fn judge(name: &str, listed: bool, addresses: Vec<SocketAddr>) -> Result<Destination, String> {
    if addresses.is_empty() {
        return Err(format!("Network request failed: {} could not be found", name));
    }
    let mut local: Vec<IpAddr> = Vec::new();
    for address in &addresses {
        let ip = address.ip();
        if is_local_ip(ip) && !local.contains(&ip) {
            local.push(ip);
        }
    }
    if !local.is_empty() && !listed {
        return Err(local_refusal(name));
    }
    // A listed name that says it is local was read as local in the question.
    if names_local_host(&Host::Domain(name)) {
        local.clear();
    }
    Ok(Destination::Name { name: name.to_string(), addresses, local })
}

/// The request's destination: the grant's rules, then the name looked up and judged.
pub async fn destination(request: &NetRequest, lookup: Lookup) -> Result<Destination, String> {
    let url = check_destination(&request.url, request.allow_http, &request.allowed_hosts)?;
    let Some(Host::Domain(name)) = url.host() else { return Ok(Destination::Address) };
    let name = name.to_string();
    let listed = request.allowed_hosts.iter().any(|allowed| *allowed == name);
    let port = url.port_or_known_default().unwrap_or(443);
    let looked_up = name.clone();
    let addresses = tauri::async_runtime::spawn_blocking(move || lookup(&looked_up, port))
        .await
        .map_err(|e| format!("Network request failed: {}", e))?
        .map_err(|e| format!("Network request failed: {} could not be found ({})", name, e))?;
    judge(&name, listed, addresses)
}

/// The script's `timeout`, clamped as the runtime clamps it.
pub fn timeout_for(requested: Option<f64>) -> Duration {
    let ms = match requested {
        Some(value) if value.is_finite() => value.max(1.0).min(MAX_TIMEOUT_MS as f64) as u64,
        _ => DEFAULT_TIMEOUT_MS,
    };
    Duration::from_millis(ms)
}

fn client(timeout: Duration, destination: &Destination) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout);
    // The addresses that were checked, and only those.
    if let Destination::Name { name, addresses, .. } = destination {
        builder = builder.resolve_to_addrs(name, addresses);
    }
    #[cfg(target_os = "android")]
    let builder = builder.tls_certs_only(ANDROID_ROOT_CERTS.iter().cloned());
    builder.build().map_err(|e| format!("The network client could not start: {}", e))
}

/// The statuses the page's `fetch` treats as a redirect. The rest of the 3xx range sends the
/// request nowhere (304 answers a conditional request, 300 offers a choice) and reaches the
/// script as any other status does.
fn is_redirect(status: u16) -> bool {
    matches!(status, 301 | 302 | 303 | 307 | 308)
}

/// Headers the script does not get to write: where the request goes, and how its body is
/// framed. The page's `fetch` drops these without a word, and so does this. `Host` is the
/// one the grant depends on: sent as written it asks the allowed host's server for another
/// site at the same address, which is a destination `allowed_hosts` does not name.
fn is_reserved_header(name: &str) -> bool {
    const RESERVED: [&str; 9] = [
        "host",
        "content-length",
        "transfer-encoding",
        "connection",
        "keep-alive",
        "te",
        "trailer",
        "upgrade",
        "expect",
    ];
    let name = name.trim().to_ascii_lowercase();
    RESERVED.contains(&name.as_str()) || name.starts_with("proxy-")
}

/// The request as it will be sent: to the destination the grant permits, with the script's
/// method, headers and body.
fn outgoing(client: &reqwest::Client, request: NetRequest) -> Result<reqwest::RequestBuilder, String> {
    let url = check_destination(&request.url, request.allow_http, &request.allowed_hosts)?;
    let method = request.method.as_deref().unwrap_or("GET").to_ascii_uppercase();
    let method = reqwest::Method::from_bytes(method.as_bytes())
        .map_err(|_| format!("Invalid request method: {}", method))?;

    let mut outgoing = client.request(method, url);
    for (name, value) in request.headers.unwrap_or_default() {
        if is_reserved_header(&name) {
            continue;
        }
        outgoing = outgoing.header(name, value);
    }
    if let Some(b64) = request.body_base64.filter(|s| !s.is_empty()) {
        outgoing = outgoing.body(b64_decode(&b64)?);
    } else if let Some(body) = request.body.filter(|body| !body.is_empty()) {
        if body.len() > MAX_RESPONSE_BYTES {
            return Err("Network request body is too large".to_string());
        }
        outgoing = outgoing.body(body);
    }
    Ok(outgoing)
}

/// Make one request the granted `net` entry permits.
#[tauri::command]
pub async fn net_fetch(
    app: tauri::AppHandle,
    consent: tauri::State<'_, crate::consent::Consent>,
    identity: tauri::State<'_, crate::data_identity::DataIdentity>,
    request: NetRequest,
) -> Result<NetResponse, String> {
    // What the rules themselves refuse is refused before anyone is asked about them.
    check_destination(&request.url, request.allow_http, &request.allowed_hosts)?;
    // Until the bundle chosen last has started on its data, nothing in the page is that
    // bundle: the app before it stays mounted while it loads, and a request from it then was
    // asked about in the new one's name. The choice is read before and after, so a choice
    // made between the two reads is seen. Enforced on every platform (desktop and mobile).
    let opened = {
        let opened = consent.opened();
        if !identity.open_started() || consent.opened() != opened {
            return Err("Network access not permitted: the app that asked is no longer the one open".to_string());
        }
        opened
    };
    // The rules arrive with the request, from a page that also runs the bundle, so they may
    // be any caller's invention. Whether the network may be used under them is asked of
    // the person here (consent.rs), once for the bundle that is open.
    consent
        .require_net(&app, &crate::consent::NetPolicy::new(request.allow_http, &request.allowed_hosts), opened)
        .await?;
    let destination = destination(&request, system_lookup).await?;
    // Every distinct local address in the DNS reply requires explicit native consent keyed
    // by `(host, ip)` so DNS rebinding or multi-record fallback cannot reach an unapproved
    // local device or loopback service.
    if let Destination::Name { name, local, .. } = &destination {
        for address in local {
            consent.require_local_host(&app, name, *address, opened).await?;
        }
    }
    send(request, &destination).await
}

/// Send one request to `destination` and read its response under the size cap.
async fn send(request: NetRequest, destination: &Destination) -> Result<NetResponse, String> {
    let binary_response = request.binary_response;
    let timeout = timeout_for(request.timeout_ms);
    let mut response = outgoing(&client(timeout, destination)?, request)?
        .send()
        .await
        .map_err(|e| format!("Network request failed: {}", e))?;
    let status = response.status();
    if is_redirect(status.as_u16()) {
        return Err(format!(
            "Network request failed: the server redirected ({}), and redirects are not followed",
            status.as_u16()
        ));
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err("Network response is too large".to_string());
    }

    let mut headers: HashMap<String, String> = HashMap::new();
    for (name, value) in response.headers() {
        let value = String::from_utf8_lossy(value.as_bytes()).into_owned();
        headers
            .entry(name.as_str().to_string())
            .and_modify(|existing| {
                existing.push_str(", ");
                existing.push_str(&value);
            })
            .or_insert(value);
    }

    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Network request failed: {}", e))?
    {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("Network response is too large".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }

    let (body, body_base64) = if binary_response {
        (String::new(), Some(b64_encode(&bytes)))
    } else {
        (String::from_utf8_lossy(&bytes).into_owned(), None)
    };

    Ok(NetResponse {
        ok: status.is_success(),
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        body,
        body_base64,
        headers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts(list: &[&str]) -> Vec<String> {
        list.iter().map(|host| host.to_string()).collect()
    }

    #[test]
    fn the_local_network_is_reached_only_when_named() {
        for url in [
            "http://localhost:3000/",
            "http://127.0.0.1:18765/",
            "http://192.168.1.1/admin",
            "http://10.0.0.5/",
            "http://169.254.169.254/latest/meta-data/",
            "http://100.64.0.1/",
            "http://[::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
            "https://printer.local/",
            "https://db.internal/",
        ] {
            assert!(check_destination(url, true, &[]).is_err(), "{}", url);
        }
        assert!(check_destination("http://127.0.0.1:18765/", true, &hosts(&["127.0.0.1"])).is_ok());
        assert!(check_destination("http://localhost/", true, &hosts(&["localhost"])).is_ok());
        assert!(check_destination("https://8.8.8.8/", false, &[]).is_ok());
        assert!(check_destination("https://172.32.0.1/", false, &[]).is_ok());
    }

    #[test]
    fn a_name_that_resolves_to_the_local_network_is_refused() {
        let url = Url::parse("https://localhost./").unwrap();
        assert!(check_destination(url.as_str(), false, &[]).is_err());
        assert!(is_local_ip("127.0.0.1".parse().unwrap()));
        assert!(is_local_ip("::ffff:10.1.2.3".parse().unwrap()));
        assert!(is_local_ip("64:ff9b::127.0.0.1".parse().unwrap()));
        assert!(is_local_ip("64:ff9b::169.254.169.254".parse().unwrap()));
        assert!(is_local_ip("64:ff9b:1::1".parse().unwrap()));
        assert!(is_local_ip("fec0::1".parse().unwrap()));
        assert!(is_local_ip("::ffff:0:127.0.0.1".parse().unwrap()));
        assert!(is_local_ip("::127.0.0.1".parse().unwrap()));
        assert!(is_local_ip("2002:7f00:0001::".parse().unwrap()));
        assert!(is_local_ip("198.18.0.1".parse().unwrap()));
        assert!(!is_local_ip("64:ff9b::93.184.216.34".parse().unwrap()));
        assert!(!is_local_ip("93.184.216.34".parse().unwrap()));
    }

    #[test]
    fn an_empty_host_list_permits_every_https_host() {
        assert!(check_destination("https://api.example.com/v1", false, &[]).is_ok());
    }

    #[test]
    fn a_host_list_permits_only_the_hosts_it_names() {
        let allowed = hosts(&["api.example.com"]);
        assert!(check_destination("https://api.example.com/v1?q=1", false, &allowed).is_ok());
        assert_eq!(
            check_destination("https://evil.example.net/", false, &allowed).unwrap_err(),
            "Host not allowed: evil.example.net"
        );
        // A subdomain is another host, and a lookalike suffix is not a match.
        assert!(check_destination("https://x.api.example.com/", false, &allowed).is_err());
        assert!(check_destination("https://api.example.com.evil.net/", false, &allowed).is_err());
    }

    #[test]
    fn the_host_is_judged_as_the_url_resolves_it_not_as_written() {
        let allowed = hosts(&["api.example.com"]);
        // Credentials before the @ are not the host.
        assert!(check_destination("https://api.example.com@evil.example.net/", false, &allowed).is_err());
        // Case is normalised as the page's URL normalises it.
        assert!(check_destination("https://API.Example.com/", false, &allowed).is_ok());
        // A port does not change the host.
        assert!(check_destination("https://api.example.com:8443/", false, &allowed).is_ok());
    }

    #[test]
    fn plain_http_needs_allow_http() {
        assert!(check_destination("http://localhost:8080/", false, &[])
            .unwrap_err()
            .starts_with("HTTP not allowed"));
        assert!(check_destination("http://api.example.com:8080/", true, &[]).is_ok());
        // This computer, when the grant names it.
        assert!(check_destination("http://localhost:8080/", true, &hosts(&["localhost"])).is_ok());
        assert!(check_destination("http://localhost:8080/", true, &hosts(&["api.example.com"])).is_err());
    }

    #[test]
    fn only_http_schemes_are_requests() {
        for url in ["file:///C:/Windows/win.ini", "ftp://example.com/", "data:text/plain,hi", "javascript:alert(1)"] {
            assert!(check_destination(url, true, &[]).is_err(), "{} was allowed", url);
        }
        assert_eq!(check_destination("not a url", true, &[]).unwrap_err(), "Invalid URL: not a url");
    }

    #[test]
    fn timeouts_are_clamped_as_the_runtime_clamps_them() {
        assert_eq!(timeout_for(None), Duration::from_millis(15_000));
        assert_eq!(timeout_for(Some(f64::NAN)), Duration::from_millis(15_000));
        assert_eq!(timeout_for(Some(0.0)), Duration::from_millis(1));
        assert_eq!(timeout_for(Some(5_000.0)), Duration::from_millis(5_000));
        assert_eq!(timeout_for(Some(3_600_000.0)), Duration::from_millis(60_000));
    }

    fn request(url: &str, headers: &[(&str, &str)]) -> NetRequest {
        NetRequest {
            url: url.to_string(),
            method: Some("post".to_string()),
            headers: Some(headers.iter().map(|(name, value)| (name.to_string(), value.to_string())).collect()),
            body: Some("{}".to_string()),
            body_base64: None,
            binary_response: false,
            timeout_ms: None,
            allow_http: false,
            allowed_hosts: hosts(&["api.example.com"]),
        }
    }

    #[test]
    fn a_script_cannot_ask_an_allowed_host_for_another_site() {
        // `Host` as the script wrote it would reach a second site served from the allowed
        // host's address, which is the destination `allowed_hosts` exists to rule out.
        let client = client(timeout_for(None), &Destination::Address).unwrap();
        let built = outgoing(
            &client,
            request(
                "https://api.example.com/v1/items",
                &[("Host", "intranet.example.net"), ("X-Api-Key", "k1"), ("Content-Type", "application/json")],
            ),
        )
        .unwrap()
        .build()
        .unwrap();
        assert_eq!(built.url().host_str(), Some("api.example.com"));
        assert_eq!(built.headers().get("host"), None);
        // What the script may say is sent as written.
        assert_eq!(built.headers().get("x-api-key").unwrap(), "k1");
        assert_eq!(built.headers().get("content-type").unwrap(), "application/json");
        assert_eq!(built.method(), "POST");
    }

    #[test]
    fn a_script_does_not_frame_the_request_itself() {
        let client = client(timeout_for(None), &Destination::Address).unwrap();
        let built = outgoing(
            &client,
            request(
                "https://api.example.com/v1/items",
                &[
                    ("content-length", "0"),
                    ("Transfer-Encoding", "chunked"),
                    ("Connection", "upgrade"),
                    ("Upgrade", "websocket"),
                    ("TE", "trailers"),
                    ("Trailer", "X-Sum"),
                    ("Keep-Alive", "timeout=600"),
                    ("Expect", "100-continue"),
                    ("Proxy-Authorization", "Basic eDp5"),
                    ("Authorization", "Bearer t"),
                ],
            ),
        )
        .unwrap()
        .build()
        .unwrap();
        let sent: Vec<&str> = built.headers().keys().map(|name| name.as_str()).collect();
        assert_eq!(sent, vec!["authorization"], "only the script's own header is left");
    }

    #[test]
    fn only_a_redirect_is_refused_as_one() {
        for status in [301, 302, 303, 307, 308] {
            assert!(is_redirect(status), "{} is a redirect", status);
        }
        // 304 answers a conditional request and 300 offers a choice: neither sends the
        // request anywhere, and the page's `fetch` hands both to the script.
        for status in [200, 204, 300, 304, 305, 306, 400, 404, 500] {
            assert!(!is_redirect(status), "{} is not a redirect", status);
        }
    }

    #[test]
    fn a_request_the_grant_does_not_permit_is_never_sent() {
        let request = NetRequest {
            url: "https://evil.example.net/steal".to_string(),
            method: None,
            headers: None,
            body: None,
            body_base64: None,
            binary_response: false,
            timeout_ms: None,
            allow_http: false,
            allowed_hosts: hosts(&["api.example.com"]),
        };
        let refused = tauri::async_runtime::block_on(destination(&request, |_, _| panic!("looked up"))).unwrap_err();
        assert_eq!(refused, "Host not allowed: evil.example.net");
    }

    fn to(url: &str, allowed: &[&str]) -> NetRequest {
        NetRequest { url: url.to_string(), method: None, headers: None, body: None, body_base64: None, binary_response: false, timeout_ms: None, allow_http: true, allowed_hosts: hosts(allowed) }
    }

    fn lookup(request: &NetRequest, found: Lookup) -> Result<Destination, String> {
        tauri::async_runtime::block_on(destination(request, found))
    }

    fn public(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
        Ok(vec![SocketAddr::new("93.184.216.34".parse().unwrap(), port)])
    }

    fn router(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
        Ok(vec![SocketAddr::new("93.184.216.34".parse().unwrap(), port), SocketAddr::new("192.168.1.1".parse().unwrap(), port)])
    }

    fn nowhere(_: &str, _: u16) -> std::io::Result<Vec<SocketAddr>> {
        Ok(Vec::new())
    }

    #[test]
    fn every_name_is_sent_to_the_addresses_it_was_checked_at() {
        // Listed or not: what the request reaches is what was looked up here, not what the
        // client would look up again later.
        for allowed in [&[][..], &["api.example.com"][..]] {
            assert_eq!(
                lookup(&to("https://api.example.com:8443/v1", allowed), public),
                Ok(Destination::Name { name: "api.example.com".to_string(), addresses: vec!["93.184.216.34:8443".parse().unwrap()], local: vec![] }),
                "{:?}",
                allowed
            );
        }
        assert_eq!(lookup(&to("https://93.184.216.34/", &[]), |_, _| panic!("an address was looked up")), Ok(Destination::Address));
        assert!(lookup(&to("https://api.example.com/", &[]), nowhere).unwrap_err().contains("could not be found"));
    }

    #[test]
    fn an_unlisted_name_that_leads_to_the_local_network_is_refused() {
        let refused = lookup(&to("https://rebind.example.net/", &[]), router).unwrap_err();
        assert!(refused.contains("rebind.example.net is on this computer or its local network"), "{}", refused);
    }

    #[test]
    fn a_listed_name_that_looks_public_and_leads_home_is_asked_about() {
        let found = lookup(&to("https://api.example.com/", &["api.example.com"]), router).unwrap();
        assert!(matches!(found, Destination::Name { ref local, ref addresses, .. } if local.as_slice() == ["192.168.1.1".parse::<IpAddr>().unwrap()] && addresses.len() == 2), "{:?}", found);

        fn multi_local(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
            Ok(vec![
                SocketAddr::new("192.168.1.1".parse().unwrap(), port),
                SocketAddr::new("127.0.0.1".parse().unwrap(), port),
            ])
        }
        let multi = lookup(&to("https://api.example.com/", &["api.example.com"]), multi_local).unwrap();
        assert!(
            matches!(multi, Destination::Name { ref local, .. } if local == &vec!["192.168.1.1".parse::<IpAddr>().unwrap(), "127.0.0.1".parse::<IpAddr>().unwrap()]),
            "{:?}",
            multi
        );
    }

    #[test]
    fn a_listed_name_that_says_it_is_local_is_reached_without_a_second_question() {
        fn home(_: &str, port: u16) -> std::io::Result<Vec<SocketAddr>> {
            Ok(vec![SocketAddr::new("127.0.0.1".parse().unwrap(), port)])
        }
        for (url, listed) in [("http://localhost:3000/", "localhost"), ("https://printer.local/", "printer.local"), ("https://nas.home.arpa/", "nas.home.arpa")] {
            let found = lookup(&to(url, &[listed]), home).unwrap();
            assert!(matches!(found, Destination::Name { ref local, .. } if local.is_empty()), "{}: {:?}", url, found);
        }
        assert!(is_local_host("localhost") && is_local_host("printer.local") && is_local_host("192.168.1.20") && is_local_host("[::1]"));
        assert!(!is_local_host("api.example.com") && !is_local_host("93.184.216.34"));
    }

    #[test]
    fn b64_decode_enforces_exact_cap_and_rejects_malformed_padding() {
        // Exact 10 MiB payload must succeed even though its padded quad count rounds up to 10 MiB + 2
        let exact_bytes = vec![0x5a_u8; MAX_RESPONSE_BYTES];
        let exact_b64 = b64_encode(&exact_bytes);
        let decoded = b64_decode(&exact_b64).expect("exact MAX_RESPONSE_BYTES payload must decode");
        assert_eq!(decoded.len(), MAX_RESPONSE_BYTES);

        // One byte over the cap must fail cleanly without allocating an unbounded buffer
        let over_bytes = vec![0x5a_u8; MAX_RESPONSE_BYTES + 1];
        let over_b64 = b64_encode(&over_bytes);
        assert!(b64_decode(&over_b64).is_err());

        // Mid-stream padding and non-zero trailing pad bits must be rejected
        assert!(b64_decode("QQ==QQ==").is_err());
        assert!(b64_decode("AB==").is_err()); // 0x00, 0x01 -> lower 4 bits of 'B' are non-zero
        assert_eq!(b64_decode("QQ==").unwrap(), b"A");
    }
}
