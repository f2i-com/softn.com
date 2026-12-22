//! Over a real socket: who may reach the host by which name, what a page on
//! another site may do, and the shapes errors come back in.
use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// A legacy bundle with one public route whose handler answers the status it
/// is asked for.
fn legacy_app(server: serde_json::Value) -> Arc<AppContext> {
    legacy_app_running(server, "function echo(req) { return { status: (req.body && req.body.status) || 200, body: { ok: true } }; }")
}

/// The same bundle with a script of the test's own behind `/api/echo`.
fn legacy_app_running(server: serde_json::Value, script: &str) -> Arc<AppContext> {
    legacy_app_serving(server, serde_json::json!([{"method":"POST","path":"/api/echo","handler":"echo","public":true}]), script)
}

/// And with routes of the test's own.
fn legacy_app_serving(server: serde_json::Value, routes: serde_json::Value, script: &str) -> Arc<AppContext> {
    let root = crate::test_dirs::temp_path("softn-hardening", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(bundle.join("server")).unwrap();
    let manifest = serde_json::json!({"id":"com.example.hardening","name":"Hardening","version":"1",
        "config":{"server":server},
        "server":{"routes":routes}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(bundle.join("server/main.logic"), script).unwrap();
    AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap()
}

/// HEAD on a GET route is the GET without its body, on both hosts: the
/// handler is asked what it is asked for a GET, and answers as it does. It
/// was told the method was "HEAD" here, so one that looks at `req.method`
/// answered something else (and the PHP host refused HEAD outright, 405).
#[tokio::test]
async fn head_on_a_get_route_is_the_get_without_its_body() {
    let addr = serve(legacy_app_serving(
        serde_json::json!({}),
        serde_json::json!([
            {"method":"GET","path":"/api/thing","handler":"thing","public":true},
            {"method":"POST","path":"/api/only-post","handler":"thing","public":true},
        ]),
        "function thing(req) { return req.method === 'GET' ? { status: 200, body: { ok: true } } : { status: 418, body: { method: req.method } }; }",
    )).await;
    let host = addr.to_string();
    let ask = |method: &str, path: &str| format!("{method} {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    let (status, _, body) = send(addr, ask("GET", "/api/thing")).await;
    assert_eq!((status, body.as_str()), (200, r#"{"ok":true}"#));
    let (status, head, body) = send(addr, ask("HEAD", "/api/thing")).await;
    assert_eq!(status, 200, "the handler was asked for something other than a GET: {head}");
    assert_eq!(body, "");
    // A path that declares no GET has no HEAD either.
    assert_eq!(send(addr, ask("HEAD", "/api/only-post")).await.0, 405);
    assert_eq!(send(addr, ask("HEAD", "/api/nothing")).await.0, 404);
}

/// An object's keys keep the order they were written in, on the way in and
/// on the way out, as on the PHP host (which passes the handler's JSON on
/// untouched). They used to be sorted: a body's keys reached the handler in
/// alphabetical order, the query's too, and whatever the handler returned
/// went out sorted again, so a page that drew its columns from the first
/// row's keys drew them in another order on this host.
#[tokio::test]
async fn object_keys_keep_their_order_in_and_out() {
    let addr = serve(legacy_app_running(serde_json::json!({}), r#"function echo(req) {
        return { status: 200, body: { zebra: Object.keys(req.body), apple: Object.keys(req.query), mango: req.body, kiwi: req.query } };
    }"#)).await;
    let body = r#"{"zebra":1,"apple":{"y":1,"x":2},"mango":3}"#;
    let (status, _, answer) = send(addr, post(&addr.to_string(), "/api/echo?zebra=1&apple=2&zebra=3", None, body, "application/json")).await;
    assert_eq!(status, 200, "{answer}");
    assert_eq!(
        answer,
        r#"{"zebra":["zebra","apple","mango"],"apple":["zebra","apple"],"mango":{"zebra":1,"apple":{"y":1,"x":2},"mango":3},"kiwi":{"zebra":"3","apple":"2"}}"#
    );
}

async fn serve(ctx: Arc<AppContext>) -> SocketAddr {
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_single_tenant_router(ctx, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    addr
}

/// Status, lower-cased head, and body of one raw request.
async fn send(addr: SocketAddr, request: String) -> (u16, String, String) {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read(&mut chunk))
            .await
            .unwrap()
            .unwrap_or(0);
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        let text = String::from_utf8_lossy(&buf);
        if let Some(end) = text.find("\r\n\r\n") {
            let head = text[..end].to_ascii_lowercase();
            let wanted = if head.starts_with("http/1.1 101") {
                2
            } else {
                head.lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .and_then(|n| n.trim().parse::<usize>().ok())
                    .unwrap_or(0)
            };
            if buf.len() >= end + 4 + wanted {
                break;
            }
        }
    }
    let text = String::from_utf8_lossy(&buf).to_string();
    let status = text[9..12].parse().unwrap();
    let (head, body) = text
        .split_once("\r\n\r\n")
        .map(|(h, b)| (h.to_ascii_lowercase(), b.to_string()))
        .unwrap_or_default();
    (status, head, body)
}

fn post(host: &str, path: &str, origin: Option<&str>, body: &str, content_type: &str) -> String {
    let origin = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
    format!(
        "POST {path} HTTP/1.1\r\nHost: {host}\r\n{origin}Content-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

fn upgrade(host: &str, query: &str, origin: &str) -> String {
    format!(
        "GET /sync{query} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"
    )
}

fn json_error(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v["error"].is_string())
}

/// DNS rebinding: a page at http://evil.example:PORT whose name now resolves
/// to this host sends its own name as Host and as Origin. That is not this
/// host's page, whatever the two agree on.
#[tokio::test]
async fn a_rebound_name_is_not_the_hosts_own() {
    let addr = serve(legacy_app(serde_json::json!({}))).await;
    let evil = format!("evil.example:{}", addr.port());
    let origin = format!("http://{evil}");
    assert_eq!(send(addr, upgrade(&evil, "", &origin)).await.0, 403);
    assert_eq!(send(addr, post(&evil, "/api/echo", Some(&origin), "{}", "application/json")).await.0, 403);
    let (status, _, body) = send(addr, post(&evil, "/api/echo", None, "{}", "application/json")).await;
    assert_eq!(status, 403);
    assert!(json_error(&body), "{body}");
    // Names a browser cannot be tricked into: an address literal and localhost.
    let own = addr.to_string();
    assert_eq!(send(addr, upgrade(&own, "", &format!("http://{own}"))).await.0, 101);
    let local = format!("localhost:{}", addr.port());
    assert_eq!(
        send(addr, post(&local, "/api/echo", Some(&format!("http://{local}")), "{}", "application/json")).await.0,
        200
    );
    // The health check answers whatever name a probe uses.
    assert_eq!(
        send(addr, format!("GET /health HTTP/1.1\r\nHost: {evil}\r\nConnection: close\r\n\r\n")).await.0,
        200
    );
}

/// A page on another site may not run a handler: CORS only hides the answer,
/// and a text/plain POST needs no preflight.
#[tokio::test]
async fn a_foreign_origin_cannot_run_a_handler_or_take_a_ticket() {
    let addr = serve(legacy_app(serde_json::json!({"allowedOrigins":["https://app.example"]}))).await;
    let host = addr.to_string();
    assert_eq!(send(addr, post(&host, "/api/echo", Some("https://evil.example"), "{}", "text/plain")).await.0, 403);
    assert_eq!(send(addr, post(&host, "/api/echo", Some("https://app.example"), "{}", "application/json")).await.0, 200);
    assert_eq!(
        send(addr, post(&host, "/api/echo", Some(&format!("http://{host}")), "{}", "application/json")).await.0,
        200
    );
    assert_eq!(send(addr, post(&host, "/sync/ticket", Some("https://evil.example"), "", "application/json")).await.0, 403);
}

/// A page on a listed origin can use the API from a browser. Its preflight
/// used to be told `Access-Control-Allow-Headers: *`, which by the Fetch
/// standard never covers `Authorization`: the header every app's session
/// travels in, and the one the client sends to `/sync/ticket`. And an origin
/// listed as `https://App.example/` passed the host's own check, which
/// compares it trimmed and in lower case, while the CORS answer compared
/// bytes: the handler ran and its answer went back with no
/// `Access-Control-Allow-Origin`, so the page was told the request had failed.
#[tokio::test]
async fn a_listed_origin_passes_its_preflight_and_may_read_the_answer() {
    let addr = serve(legacy_app(serde_json::json!({"allowedOrigins":["https://plain.example", "https://App.example/"]}))).await;
    let host = addr.to_string();
    let preflight = |path: &str, origin: &str, headers: &str| {
        format!("OPTIONS {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nAccess-Control-Request-Method: POST\r\nAccess-Control-Request-Headers: {headers}\r\nConnection: close\r\n\r\n")
    };
    let header = |head: &str, name: &str| -> Option<String> {
        head.lines().find_map(|line| line.strip_prefix(&format!("{name}:")).map(|value| value.trim().to_string()))
    };
    let names = |head: &str| -> Vec<String> {
        header(head, "access-control-allow-headers").unwrap_or_default().split(',').map(|name| name.trim().to_string()).collect()
    };

    // The headers a preflight asks for are the ones it is told it may send.
    for path in ["/api/echo", "/sync/ticket"] {
        let (status, head, _) = send(addr, preflight(path, "https://plain.example", "authorization, content-type")).await;
        assert_eq!(status, 200, "{path}");
        assert_eq!(header(&head, "access-control-allow-origin").as_deref(), Some("https://plain.example"), "{path}");
        assert_eq!(names(&head), ["authorization", "content-type"], "{path}: {head}");
    }

    // The origin the host's check lets through is one the browser is told to accept.
    let (_, head, _) = send(addr, preflight("/api/echo", "https://app.example", "authorization")).await;
    assert_eq!(header(&head, "access-control-allow-origin").as_deref(), Some("https://app.example"), "{head}");
    let (status, head, _) = send(addr, post(&host, "/api/echo", Some("https://app.example"), "{}", "application/json")).await;
    assert_eq!(status, 200);
    assert_eq!(header(&head, "access-control-allow-origin").as_deref(), Some("https://app.example"), "the handler ran and the page may not read its answer: {head}");

    // A page nobody listed is told nothing, before and after.
    let (_, head, _) = send(addr, preflight("/api/echo", "https://evil.example", "authorization")).await;
    assert_eq!(header(&head, "access-control-allow-origin"), None, "{head}");
    let (status, head, _) = send(addr, post(&host, "/api/echo", Some("https://evil.example"), "{}", "application/json")).await;
    assert_eq!(status, 403);
    assert_eq!(header(&head, "access-control-allow-origin"), None, "{head}");
}

#[tokio::test]
async fn ticket_bursts_pass_and_throttling_says_when_to_retry() {
    let addr = serve(legacy_app(serde_json::json!({}))).await;
    let host = addr.to_string();
    for i in 0..20 {
        assert_eq!(send(addr, post(&host, "/sync/ticket", None, "", "application/json")).await.0, 200, "ticket {i}");
    }
    let (status, head, body) = send(addr, post(&host, "/sync/ticket", None, "", "application/json")).await;
    assert_eq!(status, 429);
    assert!(head.contains("retry-after:"), "{head}");
    assert!(json_error(&body), "{body}");
}

#[tokio::test]
async fn errors_are_json_and_scripts_cannot_answer_a_non_http_status() {
    let addr = serve(legacy_app(serde_json::json!({"maxBodySize": 64}))).await;
    let host = addr.to_string();
    let (status, _, body) = send(addr, format!("GET /api/nope HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n")).await;
    assert_eq!(status, 404);
    assert!(json_error(&body), "{body}");
    let (status, _, body) = send(addr, format!("GET /api/echo HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n")).await;
    assert_eq!(status, 405);
    assert!(json_error(&body), "{body}");
    let (status, _, body) = send(addr, post(&host, "/api/echo", None, &"x".repeat(100), "application/json")).await;
    assert_eq!(status, 413);
    assert!(json_error(&body), "{body}");
    for bad in [999, 600, 101] {
        let (status, _, _) = send(addr, post(&host, "/api/echo", None, &format!("{{\"status\":{bad}}}"), "application/json")).await;
        assert_eq!(status, 500, "a handler answered {bad}");
    }
}

#[tokio::test]
async fn sync_connections_are_capped() {
    let addr = serve(legacy_app(serde_json::json!({"maxSyncConnections": 1}))).await;
    let host = addr.to_string();
    let origin = format!("http://{host}");
    let mut first = tokio::net::TcpStream::connect(addr).await.unwrap();
    first.write_all(upgrade(&host, "", &origin).as_bytes()).await.unwrap();
    let mut buf = [0u8; 12];
    first.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf[9..12], b"101");
    assert_eq!(send(addr, upgrade(&host, "", &origin)).await.0, 503);
    drop(first);
    // The slot comes back when the socket goes.
    let mut freed = false;
    for _ in 0..100 {
        if send(addr, upgrade(&host, "", &origin)).await.0 == 101 {
            freed = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(freed);
}

/// Slowloris: a client that sends its headers a byte at a time used to hold
/// the connection for ever (axum::serve gives hyper no timer, so hyper's
/// header-read timeout never ran).
#[tokio::test]
async fn a_client_that_never_finishes_its_headers_is_disconnected() {
    let ctx = legacy_app(serde_json::json!({}));
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_single_tenant_router(ctx, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, std::time::Duration::from_millis(300), std::future::pending()));
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Slow: ").await.unwrap();
    let mut buf = Vec::new();
    let closed = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read_to_end(&mut buf)).await;
    assert!(closed.is_ok(), "the connection was still open five seconds later");
}

/// A client that connects and sends nothing, or only `P` (which could begin
/// HTTP/2's preface), used to keep its connection, and its place among the
/// host's connections, for ever: hyper-util's auto builder read the version
/// with no timer, before HTTP/1's header timeout began.
#[tokio::test]
async fn a_client_that_sends_nothing_is_disconnected() {
    let ctx = legacy_app(serde_json::json!({}));
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_single_tenant_router(ctx, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let limits = ServeLimits { connections: 2, ..ServeLimits::with_header_timeout(std::time::Duration::from_millis(300)) };
    tokio::spawn(serve_router_with(listener, router, limits, std::future::pending()));
    let mut silent = tokio::net::TcpStream::connect(addr).await.unwrap();
    let mut preface = tokio::net::TcpStream::connect(addr).await.unwrap();
    preface.write_all(b"P").await.unwrap();
    for stream in [&mut silent, &mut preface] {
        let mut buf = Vec::new();
        let closed = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read_to_end(&mut buf)).await;
        assert!(closed.is_ok(), "the connection was still open five seconds later");
    }
    // Both places are free again.
    let get = "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n".to_string();
    assert_eq!(send(addr, get).await.0, 200);
}

/// A trusted proxy answers for the names it forwards; `--allowed-hosts` and
/// the hosts of `allowedOrigins` name the host directly.
#[tokio::test]
async fn listed_names_and_trusted_proxies_are_served() {
    let ctx = legacy_app(serde_json::json!({"allowedOrigins":["https://app.example"]}));
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let options = ServeOptions {
        dev_mode: false,
        trusted_proxy: TrustedProxy::Nobody,
        allowed_hosts: ServeOptions::parse_allowed_hosts(&["Tables.Example:8443".into()]).unwrap(),
    };
    let router = build_single_tenant_router(ctx.clone(), &options, conn_tx.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    let get = |host: &str| format!("GET /manifest.json HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    assert_eq!(send(addr, get("tables.example")).await.0, 200);
    assert_eq!(send(addr, get("app.example:443")).await.0, 200);
    assert_eq!(send(addr, get("other.example")).await.0, 403);
    // Through a proxy the operator trusts, the proxy vouches for the name.
    let proxied = ServeOptions { trusted_proxy: TrustedProxy::parse(Some("127.0.0.1")).unwrap(), ..test_options(false) };
    let router = build_single_tenant_router(ctx, &proxied, conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    assert_eq!(send(addr, get("softn.example")).await.0, 200);
    // And the page it serves under that name is the host's own.
    let request = "POST /api/echo HTTP/1.1\r\nHost: 127.0.0.1:9877\r\nX-Forwarded-Host: softn.example\r\nOrigin: https://softn.example\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
    assert_eq!(send(addr, request.to_string()).await.0, 200);
}

#[tokio::test]
async fn each_tenant_is_held_to_its_own_names() {
    let root = crate::test_dirs::temp_path("softn-tenant-hosts", "");
    for (dir, id, origin) in [("a", "alpha", "https://alpha.example"), ("b", "beta", "https://beta.example")] {
        let bundle = root.join("bundles").join(dir);
        std::fs::create_dir_all(&bundle).unwrap();
        let manifest = serde_json::json!({"id":id,"name":id,"version":"1","config":{"server":{"allowedOrigins":[origin]}}});
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    }
    let manager = TenantManager::load(&root.join("bundles"), Some(&root.join("data")), Some(1), false).unwrap();
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_multi_tenant_router(manager, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    let get = |path: &str, host: &str| format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    assert_eq!(send(addr, get("/alpha/manifest.json", "alpha.example")).await.0, 200);
    assert_eq!(send(addr, get("/alpha/manifest.json", "beta.example")).await.0, 403, "beta's list does not speak for alpha");
    assert_eq!(send(addr, get("/health", "anything.example")).await.0, 200);
    let (status, _, body) = send(addr, get("/nobody/manifest.json", "127.0.0.1")).await;
    assert_eq!(status, 404);
    assert!(json_error(&body), "{body}");
}

/// API v1 hands a handler the client's address only with the
/// `trusted-client-ip` capability, as the PHP host does.
#[test]
fn only_a_trusted_client_ip_grant_reveals_the_address() {
    let block = |capabilities: serde_json::Value| -> crate::bundle::ServerBlock {
        serde_json::from_value(serde_json::json!({"requires":{"apiVersion":1,"capabilities":capabilities}})).unwrap()
    };
    assert!(!RouteContext::of(&block(serde_json::json!(["sql"]))).client_ip);
    assert!(RouteContext::of(&block(serde_json::json!(["sql", "trusted-client-ip"]))).client_ip);
    let legacy: crate::bundle::ServerBlock = serde_json::from_value(serde_json::json!({})).unwrap();
    assert!(RouteContext::of(&legacy).client_ip);
}

#[tokio::test]
async fn a_handler_without_the_grant_sees_no_client_ip() {
    let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
        db: None, http: None, fs: None, env: None, sql: None, crypto: None,
        allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
    }, Some(1)).unwrap();
    runtime
        .init("function ip(req) { return {status:200, body:{has: req.client_ip !== undefined, ip: req.client_ip || null}}; }".into())
        .unwrap();
    for (granted, expected) in [
        (false, serde_json::json!({"has":false,"ip":null})),
        (true, serde_json::json!({"has":true,"ip":"203.0.113.9"})),
    ] {
        let (status, Json(body)) = execute_api_handler(runtime.clone(), "ip".into(), ApiRouteOptions {
            transaction: TransactionMode::None, input_limit: 100, private_api: true, host_auth: false, client_ip: granted, poll: false, upload: false,
        }, "203.0.113.9".parse().unwrap(), axum::http::Method::GET, "/api/ip".parse().unwrap(),
            axum::http::HeaderMap::new(), axum::extract::Query(Vec::new()), Vec::new().into()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body, expected);
    }
}

#[test]
fn host_names_and_allowed_host_flags_are_parsed() {
    assert_eq!(host_name("App.Example:8080"), "app.example");
    assert_eq!(host_name("[::1]:3000"), "::1");
    assert_eq!(host_name("localhost."), "localhost");
    assert_eq!(
        ServeOptions::parse_allowed_hosts(&["a.example, B.example:443".into()]).unwrap(),
        vec!["a.example", "b.example"]
    );
    for bad in ["https://a.example", "a.example/path", "*.example"] {
        assert!(ServeOptions::parse_allowed_hosts(&[bad.into()]).is_err(), "{bad}");
    }
    let policy = RequestPolicy::from_manifest(
        &serde_json::from_value(serde_json::json!({"name":"x","version":"1"})).unwrap(),
        &test_options(false),
    );
    for own in ["127.0.0.1:3000", "[::1]:3000", "localhost:3000", "app.localhost", "192.168.1.10"] {
        assert!(policy.host_allowed(own), "{own}");
    }
    for foreign in ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example"] {
        assert!(!policy.host_allowed(foreign), "{foreign}");
    }
}

/// A polled route answers with an ETag, and with an empty 304 when the client
/// already has that body; the handler runs either way.
#[test]
fn a_polled_route_answers_not_modified_for_an_unchanged_body() {
    let body = serde_json::json!({"rooms": [1, 2]});
    let first = api_response(true, None, StatusCode::OK, body.clone());
    assert_eq!(first.status(), StatusCode::OK);
    let etag = first.headers().get("etag").unwrap().clone();
    assert_eq!(first.headers().get("x-softn-poll-interval").unwrap(), "5000");
    let again = api_response(true, Some(&etag), StatusCode::OK, body.clone());
    assert_eq!(again.status(), StatusCode::NOT_MODIFIED);
    let changed = api_response(true, Some(&etag), StatusCode::OK, serde_json::json!({"rooms": [1]}));
    assert_eq!(changed.status(), StatusCode::OK);
    // Not a polled route, or not a 200: as it was.
    assert!(api_response(false, Some(&etag), StatusCode::OK, body.clone()).headers().get("etag").is_none());
    assert_eq!(api_response(true, Some(&etag), StatusCode::UNAUTHORIZED, body).status(), StatusCode::UNAUTHORIZED);
}

/// `upload: "photo"`: the host sanitizes `data_url` and the handler gets the
/// result as `req.upload` with an empty body; a bad photo never reaches it.
#[tokio::test]
async fn a_photo_upload_route_hands_the_handler_a_sanitized_photo() {
    use base64::Engine;
    let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
        db: None, http: None, fs: None, env: None, sql: None, crypto: None,
        allow_time: false, development: true, allow_photos: true, app_config: serde_json::Value::Null,
    }, Some(1)).unwrap();
    runtime
        .init("function photo(req) { return {status:200, body:{sanitized: req.upload.sanitized, thumb: req.upload.thumbnail.slice(0, 23), keys: Object.keys(req.body).length}}; }".into())
        .unwrap();
    let options = ApiRouteOptions {
        transaction: TransactionMode::None, input_limit: crate::bundle::PHOTO_UPLOAD_BODY_LIMIT, private_api: true,
        host_auth: false, client_ip: false, poll: false, upload: true,
    };
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(64, 64).write_to(&mut png, image::ImageFormat::Png).unwrap();
    let data_url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner()));
    let call = |body: serde_json::Value| {
        let mut headers = axum::http::HeaderMap::new();
        headers.insert("content-type", "application/json".parse().unwrap());
        execute_api_handler(runtime.clone(), "photo".into(), options, "127.0.0.1".parse().unwrap(),
            axum::http::Method::POST, "/api/photo".parse().unwrap(), headers,
            axum::extract::Query(Vec::new()), serde_json::to_vec(&body).unwrap().into())
    };
    let (status, Json(body)) = call(serde_json::json!({"data_url": data_url})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body, serde_json::json!({"sanitized": true, "thumb": "data:image/jpeg;base64,", "keys": 0}));
    let (status, Json(body)) = call(serde_json::json!({"data_url": "data:image/svg+xml;base64,PHN2Zy8+"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "photo_rejected");
}

/// The PHP host's answers for the same conditions.
#[tokio::test]
async fn failures_answer_with_the_php_hosts_codes() {
    let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
        db: None, http: None, fs: None, env: None, sql: None, crypto: None,
        allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
    }, Some(1)).unwrap();
    runtime.init("function boom() { throw new Error('private detail'); }".into()).unwrap();
    let (status, Json(body)) = execute_api_handler(runtime.clone(), "boom".into(), ApiRouteOptions {
        transaction: TransactionMode::None, input_limit: 100, private_api: true, host_auth: false,
        client_ip: false, poll: false, upload: false,
    }, "127.0.0.1".parse().unwrap(), axum::http::Method::GET, "/api/boom".parse().unwrap(),
        axum::http::HeaderMap::new(), axum::extract::Query(Vec::new()), Vec::new().into()).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body["code"], "host_error");
    assert!(!body.to_string().contains("private detail"));
    assert_eq!(runner_unavailable().0, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(runner_unavailable().1 .0["code"], "runner_unavailable");
}

#[tokio::test]
async fn a_client_over_the_request_rate_is_told_to_wait() {
    let addr = serve(legacy_app(serde_json::json!({"requestsPerMinute": 3}))).await;
    let host = addr.to_string();
    for i in 0..3 {
        assert_eq!(send(addr, post(&host, "/api/echo", None, "{}", "application/json")).await.0, 200, "request {i}");
    }
    let (status, head, body) = send(addr, post(&host, "/api/echo", None, "{}", "application/json")).await;
    assert_eq!(status, 429);
    assert!(head.contains("retry-after:"), "{head}");
    assert!(body.contains("rate_limited"), "{body}");
}

#[tokio::test]
async fn an_ipv6_host_binds() {
    assert!(bind("127.0.0.1", 0).await.is_ok());
    assert!(bind("localhost", 0).await.is_ok());
    // `::1` used to be spliced into "::1:3000", which never binds. A machine
    // without IPv6 cannot bind it either way; the error then names it.
    match bind("::1", 0).await {
        Ok(listener) => assert!(listener.local_addr().unwrap().is_ipv6()),
        Err(e) => assert!(e.contains("::1"), "{e}"),
    }
}

// ── Slow bodies, refused requests and one visitor's sockets ──

/// Headers for a POST whose body is `length` bytes, none of which are sent.
fn post_head(host: &str, path: &str, origin: Option<&str>, length: usize) -> String {
    let origin = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
    format!("POST {path} HTTP/1.1\r\nHost: {host}\r\n{origin}Content-Type: application/json\r\nContent-Length: {length}\r\n\r\n")
}

/// Send `head`, then its body a byte every 100 ms, and read until the host
/// closes the connection or `wait` passes. The status and body of what came
/// back, and whether the connection was closed within `wait`.
async fn trickle(addr: SocketAddr, head: String, wait: std::time::Duration) -> (u16, String, bool) {
    let stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let (mut reader, mut writer) = stream.into_split();
    writer.write_all(head.as_bytes()).await.unwrap();
    let dribble = tokio::spawn(async move {
        for _ in 0..600 {
            if writer.write_all(b" ").await.is_err() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    });
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let closed = tokio::time::timeout(wait, async {
        loop {
            match reader.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        }
    })
    .await
    .is_ok();
    dribble.abort();
    let text = String::from_utf8_lossy(&buf).to_string();
    let status = text.get(9..12).and_then(|s| s.parse().ok()).unwrap_or(0);
    let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
    (status, body, closed)
}

/// A client that keeps a body coming, a byte at a time and never 60 seconds
/// apart, used to hold the connection and its task for as long as it liked:
/// only the gap between pieces had a limit. The body as a whole now has one.
#[tokio::test]
async fn a_body_that_trickles_past_its_deadline_is_answered_408_and_closed() {
    let addr = serve(legacy_app(serde_json::json!({"bodyTimeoutSeconds": 1}))).await;
    let host = addr.to_string();
    let started = std::time::Instant::now();
    let (status, body, closed) = trickle(addr, post_head(&host, "/api/echo", None, 1000), std::time::Duration::from_secs(8)).await;
    assert_eq!(status, 408, "{body}");
    assert!(body.contains("request_timeout"), "{body}");
    assert!(closed, "the connection was still open eight seconds later");
    assert!(started.elapsed() >= std::time::Duration::from_millis(900), "answered before the deadline");
}

/// The status `head` (whose body is never sent) is answered with within five
/// seconds, or `None`.
async fn answer_without_body(addr: SocketAddr, head: String) -> Option<u16> {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let read = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while !String::from_utf8_lossy(&buf).contains("\r\n\r\n") {
            match stream.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        }
    })
    .await;
    read.ok()?;
    String::from_utf8_lossy(&buf).get(9..12).and_then(|s| s.parse().ok())
}

/// A page on another site, a name this host does not answer to, or a client
/// over its rate is refused on its headers: the host does not first read a
/// body of up to the route's limit, nor wait for one that never comes.
#[tokio::test]
async fn a_refused_request_is_answered_before_its_body_is_read() {
    let addr = serve(legacy_app(serde_json::json!({"allowedOrigins":["https://app.example"], "requestsPerMinute": 1}))).await;
    let host = addr.to_string();
    let big = 1_000_000;
    assert_eq!(answer_without_body(addr, post_head(&host, "/api/echo", Some("https://evil.example"), big)).await, Some(403));
    assert_eq!(answer_without_body(addr, post_head(&host, "/sync/ticket", Some("https://evil.example"), big)).await, Some(403));
    assert_eq!(answer_without_body(addr, post_head("evil.example", "/api/echo", None, big)).await, Some(403));
    // Spend the one request a minute; the next is refused unread.
    assert_eq!(send(addr, post(&host, "/api/echo", None, "{}", "application/json")).await.0, 200);
    assert_eq!(answer_without_body(addr, post_head(&host, "/api/echo", None, big)).await, Some(429));
}

/// Open a sync socket and keep it; the handshake's status.
async fn hold_socket(addr: SocketAddr, request: String) -> (u16, tokio::net::TcpStream) {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut buf = [0u8; 12];
    stream.read_exact(&mut buf).await.unwrap();
    (String::from_utf8_lossy(&buf[9..12]).parse().unwrap(), stream)
}

/// Retry `request` until it upgrades (the slot is returned when a socket's
/// task notices the close), for up to five seconds.
async fn upgrades_again(addr: SocketAddr, request: String) -> bool {
    for _ in 0..100 {
        if send(addr, request.clone()).await.0 == 101 {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    false
}

/// `maxSyncConnections` is the app's; one visitor may hold no more than
/// `maxSyncConnectionsPerVisitor` of it, and gets its places back on close.
#[tokio::test]
async fn one_visitor_cannot_hold_every_sync_socket() {
    let addr = serve(legacy_app(serde_json::json!({"maxSyncConnectionsPerVisitor": 1}))).await;
    let host = addr.to_string();
    let origin = format!("http://{host}");
    let (status, first) = hold_socket(addr, upgrade(&host, "", &origin)).await;
    assert_eq!(status, 101);
    let (status, _, body) = send(addr, upgrade(&host, "", &origin)).await;
    assert_eq!(status, 429);
    assert!(body.contains("too_many_connections"), "{body}");
    drop(first);
    assert!(upgrades_again(addr, upgrade(&host, "", &origin)).await, "the visitor's place came back");
}

/// Behind a trusted proxy the visitor is the forwarded client, as for the
/// rate limits: two clients of one proxy are two visitors.
#[tokio::test]
async fn behind_a_trusted_proxy_each_forwarded_client_is_a_visitor() {
    let ctx = legacy_app(serde_json::json!({"maxSyncConnectionsPerVisitor": 1}));
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let options = ServeOptions { trusted_proxy: TrustedProxy::parse(Some("127.0.0.1")).unwrap(), ..test_options(false) };
    let router = build_single_tenant_router(ctx, &options, conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    let host = addr.to_string();
    let forwarded = |client: &str| {
        upgrade(&host, "", &format!("http://{host}")).replace("\r\n\r\n", &format!("\r\nX-Forwarded-For: {client}\r\n\r\n"))
    };
    let (status, _a) = hold_socket(addr, forwarded("198.51.100.1")).await;
    assert_eq!(status, 101);
    let (status, _b) = hold_socket(addr, forwarded("198.51.100.2")).await;
    assert_eq!(status, 101, "another client of the same proxy is another visitor");
    assert_eq!(send(addr, forwarded("198.51.100.1")).await.0, 429);
    // One IPv6 /64 is one visitor.
    let (status, _c) = hold_socket(addr, forwarded("2001:db8:0:1::1")).await;
    assert_eq!(status, 101);
    assert_eq!(send(addr, forwarded("2001:db8:0:1::2")).await.0, 429);
}

/// A multi-tenant host holds each tenant to the same three rules.
#[tokio::test]
async fn a_tenant_gets_the_body_deadline_the_early_refusal_and_the_visitor_cap() {
    let root = crate::test_dirs::temp_path("softn-tenant-limits", "");
    let bundle = root.join("bundles").join("limits");
    std::fs::create_dir_all(bundle.join("server")).unwrap();
    let manifest = serde_json::json!({"id":"limits","name":"Limits","version":"1",
        "config":{"server":{"allowedOrigins":["https://tenant.example"], "bodyTimeoutSeconds": 1, "maxSyncConnectionsPerVisitor": 1}},
        "server":{"routes":[{"method":"POST","path":"/api/echo","handler":"echo","public":true}]}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(bundle.join("server/main.logic"), "function echo(req) { return { status: 200, body: { ok: true } }; }").unwrap();
    let manager = TenantManager::load(&root.join("bundles"), Some(&root.join("data")), Some(1), false).unwrap();
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_multi_tenant_router(manager, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
    let host = addr.to_string();

    assert_eq!(send(addr, post(&host, "/limits/api/echo", None, "{}", "application/json")).await.0, 200);
    let (status, body, closed) = trickle(addr, post_head(&host, "/limits/api/echo", None, 1000), std::time::Duration::from_secs(8)).await;
    assert_eq!(status, 408, "{body}");
    assert!(closed);

    let big = 1_000_000;
    assert_eq!(answer_without_body(addr, post_head(&host, "/limits/api/echo", Some("https://evil.example"), big)).await, Some(403));
    assert_eq!(answer_without_body(addr, post_head(&host, "/limits/sync/ticket", Some("https://evil.example"), big)).await, Some(403));
    assert_eq!(answer_without_body(addr, post_head("evil.example", "/limits/api/echo", None, big)).await, Some(403));

    let socket = |origin: &str| upgrade(&host, "", origin).replacen("GET /sync", "GET /limits/sync", 1);
    let (status, first) = hold_socket(addr, socket("https://tenant.example")).await;
    assert_eq!(status, 101);
    assert_eq!(send(addr, socket("https://tenant.example")).await.0, 429);
    drop(first);
    assert!(upgrades_again(addr, socket("https://tenant.example")).await);
}

/// A legacy bundle (the document store is always granted) whose manifest has
/// settings of its own, two of them named like the operator's flags.
fn settings_app() -> Arc<AppContext> {
    let root = crate::test_dirs::temp_path("softn-settings", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(bundle.join("server")).unwrap();
    std::fs::create_dir_all(bundle.join("assets")).unwrap();
    std::fs::write(bundle.join("assets/note.txt"), "<script>alert(1)</script>").unwrap();
    let manifest = serde_json::json!({"id":"com.example.settings","name":"Settings","version":"1",
        "config":{"app":{"plan":"pro","limits":{"notes":3},"development":true,"photos":true}},
        "server":{"routes":[
            {"method":"POST","path":"/api/settings","handler":"settings","public":true},
            {"method":"POST","path":"/api/notes","handler":"notes","public":true}]}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(
        bundle.join("server/main.logic"),
        r#"
        function settings(req) {
            var before = softn.config.limits.notes;
            try { softn.config.limits.notes = 99; } catch (e) {}
            try { softn.config.plan = "free"; } catch (e) {}
            return { status: 200, body: { plan: softn.config.plan, before: before, notes: softn.config.limits.notes,
                development: softn.config.development, photos: softn.config.photos } };
        }
        function notes(req) {
            if (db.query("notes").length === 0) {
                db.create("notes", { owner: "ann", done: true });
                db.create("notes", { owner: "bob", done: true });
                db.create("notes", { owner: "ann", done: false });
                db.create("notes", { owner: "ann" });
            }
            var count = function (filter) { return db.query("notes", filter).length; };
            return { status: 200, body: { all: count(), ann: count({ owner: "ann" }), annDone: count({ owner: "ann", done: true }),
                nobody: count({ owner: "zed" }), absent: count({ done: undefined }), empty: count({}), none: count(null) } };
        }"#,
    )
    .unwrap();
    AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap()
}

/// `softn.config` is the manifest's `config.app` under the operator's flags,
/// as on the PHP host, and a handler cannot change it for the next request.
#[tokio::test]
async fn a_script_reads_the_apps_settings_and_cannot_change_them_or_the_operators_flags() {
    let addr = serve(settings_app()).await;
    let host = addr.to_string();
    for round in 0..2 {
        let (status, _, body) = send(addr, post(&host, "/api/settings", None, "{}", "application/json")).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&body).unwrap(),
            serde_json::json!({"plan":"pro","before":3,"notes":3,"development":false,"photos":false}),
            "request {round}"
        );
    }
}

/// `db.query(collection, filter)` keeps the records whose data has every
/// field of the filter, as it does in a page's logic.
#[tokio::test]
async fn a_filtered_query_answers_with_the_matching_records_only() {
    let addr = serve(settings_app()).await;
    let host = addr.to_string();
    let (status, _, body) = send(addr, post(&host, "/api/notes", None, "{}", "application/json")).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&body).unwrap(),
        serde_json::json!({"all":4,"ann":3,"annDone":1,"nobody":0,"absent":0,"empty":4,"none":4})
    );
}

/// Every answer says its type is not to be guessed: a handler's, a file of
/// the bundle, an error, a refusal and the health check.
#[tokio::test]
async fn no_answer_leaves_its_type_to_the_browser() {
    let addr = serve(settings_app()).await;
    let host = addr.to_string();
    let get = |path: &str, name: &str| format!("GET {path} HTTP/1.1\r\nHost: {name}\r\nConnection: close\r\n\r\n");
    for (request, expected) in [
        (post(&host, "/api/settings", None, "{}", "application/json"), 200),
        (get("/assets/note.txt", &host), 200),
        (get("/manifest.json", &host), 200),
        (get("/health", &host), 200),
        (get("/api/nope", &host), 404),
        (get("/api/settings", &host), 405),
        (get("/assets/note.txt", "evil.example"), 403),
    ] {
        let (status, head, _) = send(addr, request.clone()).await;
        assert_eq!(status, expected, "{request}");
        assert!(head.contains("x-content-type-options: nosniff"), "{request}\n{head}");
    }
}

/// The health check says how many script workers there are to take a call, and fails when
/// there is none: it answered "ok" of a host whose every request timed out.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_health_check_counts_the_script_workers() {
    use crate::runtime::recovery_tests::{eventually, pool, Service};
    let service = Service::default();
    let runtime = pool(&service, 1);
    let mut ctx = legacy_app(serde_json::json!({}));
    Arc::get_mut(&mut ctx).unwrap().runtime = Some(runtime.clone());
    let addr = serve(ctx).await;
    let health = || async move {
        let (status, _, body) = send(addr, "GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n".to_string()).await;
        (status, serde_json::from_str::<serde_json::Value>(&body).unwrap_or(body.into()))
    };
    assert_eq!(health().await, (200, serde_json::json!({"status":"ok","workers":{"live":1,"of":1}})));
    // Its one worker meets a fault, and the service its script needs is away.
    tokio::task::block_in_place(|| {
        assert!(runtime.call("fault", vec![]).is_err());
        eventually("the worker is out", || runtime.live_workers() == 0);
    });
    assert_eq!(health().await, (503, serde_json::json!({"status":"no script workers","workers":{"live":0,"of":1}})));
    service.down.store(false, std::sync::atomic::Ordering::SeqCst);
    tokio::task::block_in_place(|| eventually("it is back", || runtime.live_workers() == 1));
    assert_eq!(health().await.0, 200);

    // One app of several: the host is up, and says that one of them is not.
    let (status, Json(body)) = worker_health(serde_json::json!({"tenants":2}), [&pool(&service, 1), &{
        let out = pool(&service, 1);
        tokio::task::block_in_place(|| {
            assert!(out.call("fault", vec![]).is_err());
            eventually("the worker is out", || out.live_workers() == 0);
        });
        out
    }].into_iter());
    assert_eq!((status, body), (StatusCode::OK, serde_json::json!({"tenants":2,"status":"degraded","workers":{"live":1,"of":2},"withoutWorkers":1})));
    // An app with no script has no workers to count.
    let (status, Json(body)) = worker_health(serde_json::json!({}), std::iter::empty());
    assert_eq!((status, body), (StatusCode::OK, serde_json::json!({"status":"ok"})));
}

/// A handler's answer and the host's own errors carry what the PHP host's
/// do: not to be stored, and nothing in them to load, run or be framed. A
/// file of the bundle is the page's, and carries neither.
#[tokio::test]
async fn api_answers_are_not_stored_and_are_never_a_page() {
    let addr = serve(settings_app()).await;
    let host = addr.to_string();
    let get = |path: &str| format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    for (request, expected) in [
        (post(&host, "/api/settings", None, "{}", "application/json"), 200),
        (get("/api/nope"), 404),
        (get("/api/settings"), 405),
    ] {
        let (status, head, _) = send(addr, request.clone()).await;
        assert_eq!(status, expected, "{request}");
        assert!(head.contains("cache-control: no-store"), "{request}\n{head}");
        assert!(head.contains("content-security-policy: default-src 'none'; frame-ancestors 'none'"), "{request}\n{head}");
    }
    let (status, head, _) = send(addr, get("/assets/note.txt")).await;
    assert_eq!(status, 200);
    assert!(!head.contains("content-security-policy") && !head.contains("no-store"), "{head}");
    // A polled route's 200 and its 304 alike.
    let polled = api_response(true, None, StatusCode::OK, serde_json::json!({"n": 1}));
    assert_eq!(polled.headers().get("cache-control").unwrap(), "no-store");
    let etag = polled.headers().get("etag").unwrap().clone();
    let unchanged = api_response(true, Some(&etag), StatusCode::OK, serde_json::json!({"n": 1}));
    assert_eq!(unchanged.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(unchanged.headers().get("cache-control").unwrap(), "no-store");
    assert!(unchanged.headers().get("content-security-policy").is_some());
}

/// `req.headers.authorization` and `req.headers["idempotency-key"]` are
/// always there on API v1, as on the PHP host, so a handler may slice one
/// without first asking whether it was sent.
#[test]
fn an_api_v1_handler_always_has_the_two_headers_it_reads() {
    let mut headers = axum::http::HeaderMap::new();
    headers.insert("x-request-id", "abc".parse().unwrap());
    let seen = script_headers(&headers, false, true);
    assert_eq!(seen["authorization"], "");
    assert_eq!(seen["idempotency-key"], "");
    assert_eq!(seen["x-request-id"], "abc");
    // What was sent is what is seen.
    headers.insert("authorization", "Bearer session".parse().unwrap());
    headers.insert("idempotency-key", "k1".parse().unwrap());
    let seen = script_headers(&headers, false, true);
    assert_eq!(seen["authorization"], "Bearer session");
    assert_eq!(seen["idempotency-key"], "k1");
    // The host's own token is withheld, and the name is still there.
    assert_eq!(script_headers(&headers, true, true)["authorization"], "");
    // A legacy bundle sees what was sent and nothing added, as before.
    let legacy = script_headers(&axum::http::HeaderMap::new(), false, false);
    assert!(legacy.get("authorization").is_none() && legacy.get("idempotency-key").is_none());
}

/// A header sent on several lines reaches a handler as one value, the lines in order and
/// joined with ", ", as Apache hands them to the PHP host (`softn_request_headers` reads
/// `$_SERVER`). Only the last line used to arrive: behind a proxy that adds a line of its own
/// to `X-Forwarded-For`, a handler read the proxy's line and nothing of the client's.
#[test]
fn a_header_sent_on_several_lines_reaches_a_handler_as_one_value() {
    let mut headers = axum::http::HeaderMap::new();
    headers.append("x-forwarded-for", "198.51.100.1".parse().unwrap());
    headers.append("accept-language", "en-AU".parse().unwrap());
    headers.append("x-forwarded-for", "10.0.0.8".parse().unwrap());
    headers.append("accept-language", "en;q=0.8".parse().unwrap());
    headers.append("x-request-id", "abc".parse().unwrap());
    let seen = script_headers(&headers, false, false);
    assert_eq!(seen["x-forwarded-for"], "198.51.100.1, 10.0.0.8");
    assert_eq!(seen["accept-language"], "en-AU, en;q=0.8");
    assert_eq!(seen["x-request-id"], "abc");
    // In the order the names first came.
    assert_eq!(seen.keys().collect::<Vec<_>>(), ["x-forwarded-for", "accept-language", "x-request-id"]);
}

/// A photo is decoded only while one of the host's decodes is free; past
/// that the upload is told to come back, not queued.
#[tokio::test]
async fn photo_decodes_are_bounded() {
    use base64::Engine;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(64, 64).write_to(&mut png, image::ImageFormat::Png).unwrap();
    let data_url = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png.into_inner()));
    let permits: &'static tokio::sync::Semaphore = Box::leak(Box::new(tokio::sync::Semaphore::new(1)));

    let held = permits.try_acquire().unwrap();
    assert!(matches!(sanitize_upload(permits, Some(data_url.clone())).await, Err(UploadRefused::Busy)));
    drop(held);
    let upload = sanitize_upload(permits, Some(data_url)).await;
    assert!(upload.is_ok_and(|u| u["sanitized"] == true));
    // The place comes back whatever the decode made of the bytes.
    assert!(matches!(sanitize_upload(permits, Some("data:image/png;base64,AAAA".into())).await, Err(UploadRefused::Rejected)));
    assert!(matches!(sanitize_upload(permits, None).await, Err(UploadRefused::Rejected)));
    assert_eq!(permits.available_permits(), 1);
}

/// A write that makes no progress is failed; one that is slow is not.
#[tokio::test]
async fn a_write_nobody_reads_is_failed_and_a_slow_one_is_not() {
    let limit = std::time::Duration::from_millis(150);
    // Nobody reads: the 64-byte pipe fills and the rest never leaves.
    let (near, far) = tokio::io::duplex(64);
    let mut guarded = StallGuard::new(near, limit);
    let stalled = tokio::time::timeout(std::time::Duration::from_secs(5), guarded.write_all(&[7u8; 4096])).await;
    let error = stalled.expect("the write was still pending: nothing bounds it").unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::TimedOut);
    drop(far);

    // Read 32 bytes every 30 ms: a kilobyte takes about a second, several
    // times the limit, and never goes the limit without a byte being taken.
    let (near, mut far) = tokio::io::duplex(64);
    let mut guarded = StallGuard::new(near, limit);
    let reader = tokio::spawn(async move {
        let mut taken = 0usize;
        let mut chunk = [0u8; 32];
        while taken < 1024 {
            tokio::time::sleep(std::time::Duration::from_millis(30)).await;
            taken += far.read(&mut chunk).await.unwrap();
        }
        taken
    });
    let started = std::time::Instant::now();
    guarded.write_all(&[7u8; 1024]).await.expect("a slow reader is not a stalled one");
    assert!(started.elapsed() > limit * 3, "the write was not slow enough to show anything");
    assert_eq!(reader.await.unwrap(), 1024);
}

async fn serve_with(ctx: Arc<AppContext>, limits: ServeLimits, shutdown: tokio::sync::oneshot::Receiver<()>) -> (SocketAddr, tokio::task::JoinHandle<Result<(), String>>) {
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_single_tenant_router(ctx, &test_options(false), conn_tx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(serve_router_with(listener, router, limits, async move { let _ = shutdown.await; }));
    (addr, server)
}

/// Past the limit a connection waits to be taken up; it is not served, and
/// it does not cost the host a task and a descriptor while it waits.
#[tokio::test]
async fn connections_past_the_limit_wait_their_turn() {
    let limits = ServeLimits { connections: 2, ..ServeLimits::with_header_timeout(std::time::Duration::from_secs(30)) };
    let (_stop, stopped) = tokio::sync::oneshot::channel();
    let (addr, _server) = serve_with(legacy_app(serde_json::json!({})), limits, stopped).await;
    let host = addr.to_string();
    // Two connections that have begun a request and not finished it.
    let mut holders = Vec::new();
    for _ in 0..2 {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(format!("GET /health HTTP/1.1\r\nHost: {host}\r\n").as_bytes()).await.unwrap();
        holders.push(stream);
    }
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    // A third is connected by the kernel and waits for a place.
    let mut third = tokio::net::TcpStream::connect(addr).await.unwrap();
    third.write_all(format!("GET /health HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
    let mut answer = [0u8; 12];
    let early = tokio::time::timeout(std::time::Duration::from_millis(400), third.read_exact(&mut answer)).await;
    assert!(early.is_err(), "the third connection was served while two held the only places");
    // A place comes free, and it is served.
    holders.pop();
    tokio::time::timeout(std::time::Duration::from_secs(5), third.read_exact(&mut answer)).await
        .expect("the third connection was never taken up").unwrap();
    assert_eq!(&answer, b"HTTP/1.1 200");
}

/// An open sync socket holds its connection's place: it was given back at
/// the upgrade, so sockets went uncounted beside the limit, each a
/// descriptor of the process.
#[tokio::test]
async fn an_open_sync_socket_keeps_its_place() {
    let limits = ServeLimits { connections: 1, ..ServeLimits::with_header_timeout(std::time::Duration::from_secs(30)) };
    let (_stop, stopped) = tokio::sync::oneshot::channel();
    let (addr, _server) = serve_with(legacy_app(serde_json::json!({})), limits, stopped).await;
    let host = addr.to_string();
    let mut socket = tokio::net::TcpStream::connect(addr).await.unwrap();
    socket.write_all(upgrade(&host, "", &format!("http://{host}")).as_bytes()).await.unwrap();
    let mut switched = [0u8; 12];
    socket.read_exact(&mut switched).await.unwrap();
    assert_eq!(&switched, b"HTTP/1.1 101");
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let mut next = tokio::net::TcpStream::connect(addr).await.unwrap();
    next.write_all(format!("GET /health HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
    let mut answer = [0u8; 12];
    let early = tokio::time::timeout(std::time::Duration::from_millis(400), next.read_exact(&mut answer)).await;
    assert!(early.is_err(), "a connection was served while the sync socket held the only place");
    // The socket closes, and its place comes free.
    drop(socket);
    tokio::time::timeout(std::time::Duration::from_secs(5), next.read_exact(&mut answer)).await
        .expect("the place never came back when the socket closed").unwrap();
    assert_eq!(&answer, b"HTTP/1.1 200");
}

/// Open sync sockets keep their connections' places, and the per-app limit
/// was more than the process's places: sockets alone could take every one,
/// and no HTTP request was answered. They hold at most `sync_sockets`.
#[tokio::test]
async fn sync_sockets_leave_places_for_requests() {
    let limits = ServeLimits { connections: 3, sync_sockets: 1, ..ServeLimits::with_header_timeout(std::time::Duration::from_secs(30)) };
    let (_stop, stopped) = tokio::sync::oneshot::channel();
    let (addr, _server) = serve_with(legacy_app(serde_json::json!({})), limits, stopped).await;
    let host = addr.to_string();
    let origin = format!("http://{host}");
    let mut first = tokio::net::TcpStream::connect(addr).await.unwrap();
    first.write_all(upgrade(&host, "", &origin).as_bytes()).await.unwrap();
    let mut buf = [0u8; 12];
    first.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf[9..12], b"101");
    // A second socket is refused, while a request is still answered.
    let (status, head, _) = send(addr, upgrade(&host, "", &origin)).await;
    assert_eq!(status, 503);
    assert!(head.contains("retry-after:"), "{head}");
    let get = format!("GET /health HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    assert_eq!(send(addr, get).await.0, 200);
    // The place comes back when the socket goes.
    drop(first);
    let mut freed = false;
    for _ in 0..100 {
        let mut again = tokio::net::TcpStream::connect(addr).await.unwrap();
        again.write_all(upgrade(&host, "", &origin).as_bytes()).await.unwrap();
        let mut buf = [0u8; 12];
        if again.read_exact(&mut buf).await.is_ok() && &buf[9..12] == b"101" {
            freed = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(freed);
}

/// Shutdown gives the requests in flight their time and then returns.
#[tokio::test]
async fn shutdown_does_not_wait_for_ever_on_a_connection_that_will_not_finish() {
    let limits = ServeLimits {
        drain: std::time::Duration::from_millis(300),
        ..ServeLimits::with_header_timeout(std::time::Duration::from_secs(120))
    };
    let (stop, stopped) = tokio::sync::oneshot::channel();
    let (addr, server) = serve_with(legacy_app(serde_json::json!({})), limits, stopped).await;
    // A request begun and never finished: it has two minutes to send its headers.
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(format!("POST /api/echo HTTP/1.1\r\nHost: {addr}\r\n").as_bytes()).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    stop.send(()).unwrap();
    let ended = tokio::time::timeout(std::time::Duration::from_secs(5), server).await;
    assert!(ended.is_ok(), "the server was still waiting on a connection that will not finish");
    drop(stream);
}

/// A store that says how it was asked: with a filter, or for everything.
struct AskedHow {
    asked: Arc<std::sync::Mutex<Vec<String>>>,
}

impl crate::bridges::DbBridge for AskedHow {
    fn query(&self, collection: &str) -> Result<Vec<crate::bridges::DbRecord>, String> {
        self.asked.lock().unwrap().push(format!("all of {collection}"));
        Ok(["ann", "bob"].iter().map(|owner| crate::bridges::DbRecord {
            id: owner.to_string(), collection: collection.to_string(),
            data: serde_json::json!({"owner": owner}), created_at: String::new(), updated_at: String::new(),
        }).collect())
    }
    fn query_where(&self, collection: &str, filter: &serde_json::Map<String, serde_json::Value>) -> Result<Vec<crate::bridges::DbRecord>, String> {
        self.asked.lock().unwrap().push(format!("{collection} where {}", serde_json::Value::Object(filter.clone())));
        // Wider than the filter on purpose: the script's own filter is what decides.
        self.query(collection).map(|rows| { self.asked.lock().unwrap().pop(); rows })
    }
    fn create(&mut self, _: &str, _: &str) -> Result<crate::bridges::DbRecord, String> { Err("not in this test".into()) }
    fn update(&mut self, _: &str, _: &str) -> Result<Option<crate::bridges::DbRecord>, String> { Err("not in this test".into()) }
    fn update_if(&mut self, _: &str, _: &str, _: &str, _: &str) -> Result<crate::bridges::DbUpdateIf, String> { Err("not in this test".into()) }
    fn delete(&mut self, _: &str) -> Result<(), String> { Err("not in this test".into()) }
    fn hard_delete(&mut self, _: &str, _: &str) -> Result<(), String> { Err("not in this test".into()) }
    fn get(&self, _: &str, _: &str) -> Result<Option<crate::bridges::DbRecord>, String> { Ok(None) }
    fn start_sync(&mut self, _: &str) {}
    fn stop_sync(&mut self, _: Option<&str>) {}
    fn get_sync_status(&self, _: Option<&str>) -> crate::bridges::DbSyncStatus {
        crate::bridges::DbSyncStatus { connected: false, peers: 0, room: String::new() }
    }
    fn get_saved_sync_room(&self) -> Option<String> { None }
}

/// `db.query(collection, filter)` reaches the store as a filtered read, so
/// the store's limit counts what matches; and what the store hands back is
/// still held to the filter by the script's own comparison.
#[tokio::test]
async fn a_scripts_filter_is_applied_by_the_store_and_again_by_the_script() {
    let asked = Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = asked.clone();
    let runtime = crate::runtime::ServerRuntime::new(move || crate::host::BridgeSet {
        db: Some(Box::new(AskedHow { asked: seen.clone() })),
        http: None, fs: None, env: None, sql: None, crypto: None,
        allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
    }, Some(1)).unwrap();
    runtime.init(r#"function counts(req) {
        var n = function (filter) { return db.query("people", filter).length; };
        return { status: 200, body: { ann: n({ owner: "ann" }), all: n(), empty: n({}), none: n(null), odd: n(5), absent: n({ owner: undefined }) } };
    }"#.into()).unwrap();
    let (status, Json(body)) = execute_api_handler(runtime.clone(), "counts".into(), ApiRouteOptions {
        transaction: TransactionMode::None, input_limit: 100, private_api: false, host_auth: false, client_ip: false, poll: false, upload: false,
    }, "127.0.0.1".parse().unwrap(), axum::http::Method::GET, "/api/counts".parse().unwrap(),
        axum::http::HeaderMap::new(), axum::extract::Query(Vec::new()), Vec::new().into()).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    // The store answered the filtered read with both people; the script kept the one that matches.
    assert_eq!(body, serde_json::json!({"ann": 1, "all": 2, "empty": 2, "none": 2, "odd": 2, "absent": 0}));
    assert_eq!(*asked.lock().unwrap(), vec![
        r#"people where {"owner":"ann"}"#.to_string(),
        "all of people".into(), "all of people".into(), "all of people".into(), "all of people".into(),
        // `{owner: undefined}` is `{}` as JSON: nothing for the store to filter by.
        "all of people".into(),
    ]);
}

/// The store itself: only what matches comes back, without the script's help.
#[test]
fn the_native_store_reads_a_filtered_collection() {
    let dir = crate::test_dirs::temp_path("softn-filtered", "");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("xdb.sqlite");
    let db = crate::pool::ServerDb::open(&path, 2).unwrap();
    let mut bridges = crate::host::BridgeSet {
        db: Some(Box::new(crate::bridges::db::NativeDbBridge::new(db))),
        http: None, fs: None, env: None, sql: None, crypto: None,
        allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
    };
    let call = |bridges: &mut crate::host::BridgeSet, args: &[&str]| -> serde_json::Value {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        serde_json::from_str(&crate::host::dispatch(bridges, "db.query", &args).unwrap()).unwrap()
    };
    for owner in ["ann", "bob", "ann"] {
        crate::host::dispatch(&mut bridges, "db.create", &["notes".to_string(), serde_json::json!({"owner": owner}).to_string()]).unwrap();
    }
    assert_eq!(call(&mut bridges, &["notes"]).as_array().unwrap().len(), 3);
    assert_eq!(call(&mut bridges, &["notes", r#"{"owner":"ann"}"#]).as_array().unwrap().len(), 2);
    assert_eq!(call(&mut bridges, &["notes", r#"{"owner":"zed"}"#]).as_array().unwrap().len(), 0);
    // Not an object, or no fields: the whole collection, as before.
    assert_eq!(call(&mut bridges, &["notes", "{}"]).as_array().unwrap().len(), 3);
    assert_eq!(call(&mut bridges, &["notes", "[1]"]).as_array().unwrap().len(), 3);
    assert_eq!(call(&mut bridges, &["notes", "not json"]).as_array().unwrap().len(), 3);
}

/// One WebSocket text frame as a client sends it: masked.
fn client_text_frame(text: &str) -> Vec<u8> {
    let payload = text.as_bytes();
    assert!(payload.len() < 126);
    let mask = [0x12u8, 0x34, 0x56, 0x78];
    let mut frame = vec![0x81, 0x80 | payload.len() as u8];
    frame.extend_from_slice(&mask);
    frame.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    frame
}

/// A client that asks for a large pull and then takes nothing has a message
/// or two of it read and held for it, not the pull. The pull was read as fast
/// as the store gave it into the connection's queue of 512 messages of up to
/// a megabyte each, all held until the socket was given up on, two minutes
/// on; PRIVATE_BACKEND.md said one.
#[tokio::test]
async fn a_pull_nobody_reads_is_not_read_ahead_of_the_socket() {
    let ctx = legacy_app(serde_json::json!({}));
    {
        // Each record is its own message: two do not fit under a megabyte.
        let text = "x".repeat(600 * 1024);
        ctx.db.write().with_batch(|db| {
            for i in 0..64 {
                db.upsert_record(xdb::Record {
                    id: format!("n{i:02}"), collection: "notes".into(), data: serde_json::json!({"text": text}),
                    created_at: "2026-01-01T00:00:00Z".into(), updated_at: "2026-01-01T00:00:00Z".into(), deleted: false,
                })?;
            }
            Ok(())
        }).unwrap();
    }
    let sync = ctx.sync_manager.clone();
    let addr = serve(ctx).await;
    let host = addr.to_string();
    // A small window, so that the pull is held up here and not in the kernel.
    let socket = tokio::net::TcpSocket::new_v4().unwrap();
    socket.set_recv_buffer_size(4096).unwrap();
    let mut stream = socket.connect(addr).await.unwrap();
    stream.write_all(upgrade(&host, "", &format!("http://{host}")).as_bytes()).await.unwrap();
    let mut status = [0u8; 12];
    stream.read_exact(&mut status).await.unwrap();
    assert_eq!(&status[9..12], b"101");
    stream.write_all(&client_text_frame(r#"{"type":"sync_pull","collections":["notes"]}"#)).await.unwrap();

    // As far as the host will read ahead, it has in two seconds.
    let read = || sync.pull_messages.load(std::sync::atomic::Ordering::Relaxed);
    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
    let held = read();
    assert!(held > 0, "the pull was never started");
    assert!(held <= 8, "{held} of the pull's 64 messages were read for a client that takes nothing");
    drop(stream);
}

/// The sync token opens `/sync` and `/sync/ticket` and nothing else. A
/// browser holds it (it is `config.server.token`), so it must not open what
/// the operator's token opens. The browser used to be handed the operator's
/// token for sync, and could call every route the operator could.
#[tokio::test]
async fn the_sync_token_opens_sync_and_no_operator_route() {
    let addr = serve(legacy_app_serving(
        serde_json::json!({"auth_token":"operator-secret","token":"sync-only","allowedOrigins":["https://app.example"]}),
        serde_json::json!([{"method":"POST","path":"/api/admin","handler":"admin"}]),
        "function admin(req) { return { status: 200, body: { admin: true } }; }",
    )).await;
    let host = addr.to_string();
    let with = |path: &str, token: &str| format!(
        "POST {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
    );
    // The operator's route: the operator's token, and not the sync token.
    assert_eq!(send(addr, with("/api/admin", "operator-secret")).await.0, 200);
    assert_eq!(send(addr, with("/api/admin", "sync-only")).await.0, 401);
    // Sync: either opens it, as scripts the operator runs still use its token.
    for token in ["sync-only", "operator-secret"] {
        let (status, _, body) = send(addr, with("/sync/ticket", token)).await;
        assert_eq!(status, 200, "{token}: {body}");
        assert!(body.contains("ticket"), "{body}");
    }
    assert_eq!(send(addr, with("/sync/ticket", "neither")).await.0, 401);
}

/// A container backend's response does not set what a browser keeps for the
/// whole origin. `NEL` with `Report-To` passed through: one tenant's backend
/// could have the browser report every later request to the shared origin,
/// the other tenants' among them, to a server of its choosing.
#[test]
fn a_container_backend_cannot_set_what_the_browser_keeps_for_the_origin() {
    for name in [
        "nel", "report-to", "reporting-endpoints", "alt-svc", "origin-agent-cluster", "accept-ch", "critical-ch",
        "clear-site-data", "service-worker-allowed", "strict-transport-security", "access-control-allow-origin",
    ] {
        assert!(container_response_header_withheld(name), "{name}");
    }
    for name in ["content-type", "cache-control", "set-cookie", "location", "etag", "link", "x-custom"] {
        assert!(!container_response_header_withheld(name), "{name}");
    }
}

/// Nor what has the browser ask its user for a password in the host's name:
/// `WWW-Authenticate` on a 401 (and `Proxy-Authenticate` on a 407) raises the
/// browser's own dialog, titled with the host, and the app is sent what is
/// typed into it. Both passed through, here and on the PHP host. Every CORS
/// answer is the host's as well, the ones not thought of included.
#[test]
fn a_container_backend_cannot_raise_the_browsers_sign_in_dialog_or_answer_cors() {
    for name in [
        "www-authenticate", "proxy-authenticate", "access-control-allow-origin", "access-control-allow-private-network",
        "access-control-allow-credentials", "access-control-anything-else",
    ] {
        assert!(container_response_header_withheld(name), "{name}");
    }
    for name in ["authorization", "authentication-info", "x-www-authenticate", "accept", "access-control"] {
        assert!(!container_response_header_withheld(name), "{name}");
    }
}

/// A sync token that is the operator's token is refused at startup: every
/// browser of the app would hold the operator's secret.
#[test]
fn a_sync_token_that_is_the_operator_token_is_refused() {
    let root = crate::test_dirs::temp_path("softn-sync-token", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(&bundle).unwrap();
    let manifest = serde_json::json!({"id":"com.example.same","name":"Same","version":"1",
        "config":{"server":{"auth_token":"one-secret","token":"one-secret"}}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    let refused = AppContext::load(bundle, Some(root.join("data")), Some(1), false).err().unwrap_or_default();
    assert!(refused.contains("is the operator token"), "{refused}");
}

/// `len` bytes that say where they are: byte `i` is `i % 251`.
fn numbered(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}

/// A legacy bundle with `assets/clip.bin` of `len` numbered bytes and no routes.
fn clip_app(len: usize) -> Arc<AppContext> {
    let root = crate::test_dirs::temp_path("softn-clip", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(bundle.join("server")).unwrap();
    std::fs::create_dir_all(bundle.join("assets")).unwrap();
    std::fs::write(bundle.join("assets/clip.bin"), numbered(len)).unwrap();
    let manifest = serde_json::json!({"id":"com.example.clip","name":"Clip","version":"1","server":{"routes":[]}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(bundle.join("server/main.logic"), "function unused(req) { return {status: 200, body: {}}; }").unwrap();
    AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap()
}

/// A container app whose frontend holds `public/clip.mp4` of `len` numbered bytes.
fn clip_container_app(len: usize) -> Arc<AppContext> {
    let root = crate::test_dirs::temp_path("softn-clip-container", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(bundle.join("public")).unwrap();
    std::fs::create_dir_all(bundle.join("backend")).unwrap();
    let manifest = serde_json::json!({"id":"com.example.clip-container","name":"Clip","version":"1","engine":2,
        "main":"public/index.html","frontendRoot":"public",
        "backend":{"runtime":"javascript","entry":"backend/server.js","mode":"api","routes":["/api/"]}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(bundle.join("public/index.html"), "<!doctype html><video src=\"clip.mp4\"></video>").unwrap();
    std::fs::write(bundle.join("public/clip.mp4"), numbered(len)).unwrap();
    std::fs::write(bundle.join("backend/server.js"), "function handleRequest(req) { return { status: 200, json: {} }; }").unwrap();
    AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap()
}

/// Status, lower-cased head and the body's bytes of one raw request, read to the end.
async fn send_bytes(addr: SocketAddr, request: String) -> (u16, String, Vec<u8>) {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    tokio::time::timeout(std::time::Duration::from_secs(10), stream.read_to_end(&mut buf)).await.unwrap().unwrap();
    let end = buf.windows(4).position(|w| w == b"\r\n\r\n").expect("an answer's head");
    let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
    let status = head[9..12].parse().unwrap();
    (status, head, buf[end + 4..].to_vec())
}

/// A PHP app behind a front controller (`RewriteRule ^ index.php`, as Laravel, Slim and
/// WordPress ship it) reads the address it was asked for in `REQUEST_URI`, as Apache, the PHP
/// host and the browser's container give it, and the rewritten query in `QUERY_STRING` and
/// `$_GET`. It read the rewritten one, `/index.php`, so every page of the app was its home page.
#[tokio::test]
async fn a_php_front_controller_reads_the_address_it_was_asked_for() {
    let root = crate::test_dirs::temp_path("softn-front-controller", "");
    let bundle = root.join("bundle");
    std::fs::create_dir_all(&bundle).unwrap();
    let manifest = serde_json::json!({"id":"com.example.front","name":"Front","version":"1","engine":2,
        "backend":{"runtime":"php","entry":"index.php","mode":"ssr"}});
    std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(
        bundle.join(".htaccess"),
        "RewriteEngine On\nRewriteRule ^old/(.*)$ index.php?legacy=$1 [QSA,L]\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteRule ^ index.php [L]\n",
    )
    .unwrap();
    std::fs::write(
        bundle.join("index.php"),
        r#"<?php
header('Content-Type: application/json');
echo json_encode(['uri' => $_SERVER['REQUEST_URI'], 'query' => $_SERVER['QUERY_STRING'], 'get' => $_GET, 'script' => $_SERVER['SCRIPT_NAME']]);
"#,
    )
    .unwrap();
    let ctx = AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap();
    let addr = serve(ctx).await;
    for (asked, uri, query, get) in [
        ("/blog/hello?x=1", "/blog/hello?x=1", "x=1", serde_json::json!({"x": "1"})),
        ("/blog/hello", "/blog/hello", "", serde_json::json!([])),
        ("/old/post-7?page=2", "/old/post-7?page=2", "legacy=post-7&page=2", serde_json::json!({"legacy": "post-7", "page": "2"})),
        ("/index.php?y=2", "/index.php?y=2", "y=2", serde_json::json!({"y": "2"})),
    ] {
        let (status, _, body) = send(addr, format!("GET {asked} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert_eq!(status, 200, "{asked}: {body}");
        let seen: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            seen,
            serde_json::json!({"uri": uri, "query": query, "get": get, "script": "/index.php"}),
            "{asked}"
        );
    }
}

/// A media player asks for a file in pieces (`Range`), and Safari will not play a video
/// whose server does not answer them: a bundle's file, and a container app's, are sent in the
/// range asked for (206), or answered 416 for a range past their end, and say they take
/// ranges. A range this host does not read (another unit, several at once, one for another
/// version of the file by `If-Range`) is answered with the whole file, as a server may. Both
/// answered every range with the whole file, as a 200.
#[tokio::test]
async fn a_bundle_file_is_sent_in_the_range_a_player_asks_for() {
    const LEN: usize = 300_000;
    let whole = numbered(LEN);
    for (label, ctx, path) in [
        ("a legacy bundle's file", clip_app(LEN), "/assets/clip.bin"),
        ("a container app's file", clip_container_app(LEN), "/clip.mp4"),
    ] {
        let addr = serve(ctx).await;
        let ask = |method: &str, extra: &str| {
            format!("{method} {path} HTTP/1.1\r\nHost: {addr}\r\n{extra}Connection: close\r\n\r\n")
        };
        let (status, head, body) = send_bytes(addr, ask("GET", "")).await;
        assert_eq!(status, 200, "{label}");
        assert!(head.contains("accept-ranges: bytes"), "{label}: {head}");
        assert_eq!(body, whole, "{label}");
        let etag = head.lines().find_map(|l| l.strip_prefix("etag: ")).unwrap().to_string();

        for (range, from, to) in [
            ("bytes=0-99", 0, 99),
            ("bytes=299990-", 299_990, LEN - 1),
            ("bytes=-5", LEN - 5, LEN - 1),
            ("bytes=100-100", 100, 100),
            ("bytes=299000-999999", 299_000, LEN - 1),
            ("Bytes = 10 - 19", 10, 19),
            ("bytes=-999999", 0, LEN - 1),
        ] {
            let (status, head, body) = send_bytes(addr, ask("GET", &format!("Range: {range}\r\n"))).await;
            assert_eq!(status, 206, "{label}: {range}\n{head}");
            assert!(head.contains(&format!("content-range: bytes {from}-{to}/{LEN}")), "{label}: {range}\n{head}");
            assert!(head.contains(&format!("content-length: {}", to - from + 1)), "{label}: {range}\n{head}");
            assert_eq!(body.as_slice(), &whole[from..=to], "{label}: {range}");
            // The same range, asked for this version of the file.
            let (status, _, body) = send_bytes(addr, ask("GET", &format!("Range: {range}\r\nIf-Range: {etag}\r\n"))).await;
            assert_eq!((status, body.len()), (206, to - from + 1), "{label}: {range} with its If-Range");
        }
        for range in ["bytes=300000-", "bytes=300000-300010", "bytes=-0"] {
            let (status, head, _) = send_bytes(addr, ask("GET", &format!("Range: {range}\r\n"))).await;
            assert_eq!(status, 416, "{label}: {range}\n{head}");
            assert!(head.contains(&format!("content-range: bytes */{LEN}")), "{label}: {range}\n{head}");
        }
        for extra in [
            "Range: bytes=0-1,5-6\r\n".to_string(),
            "Range: items=0-1\r\n".to_string(),
            "Range: bytes=9-5\r\n".to_string(),
            "Range: bytes=x-5\r\n".to_string(),
            "Range: bytes=0-99\r\nIf-Range: \"another-version\"\r\n".to_string(),
            "Range: bytes=0-99\r\nIf-Range: Wed, 21 Oct 2015 07:28:00 GMT\r\n".to_string(),
            format!("Range: bytes=0-99\r\nIf-Range: W/{etag}\r\n"),
        ] {
            let (status, _, body) = send_bytes(addr, ask("GET", &extra)).await;
            assert_eq!((status, body.len()), (200, LEN), "{label}: {extra}");
        }
        // HEAD says what the GET would, and sends none of it.
        let (status, head, body) = send_bytes(addr, ask("HEAD", "Range: bytes=0-99\r\n")).await;
        assert_eq!((status, body.len()), (206, 0), "{label}");
        assert!(head.contains("content-length: 100") && head.contains(&format!("content-range: bytes 0-99/{LEN}")), "{label}: {head}");
        // A copy that is current is not sent again, a range of it or not.
        let (status, _, body) = send_bytes(addr, ask("GET", &format!("Range: bytes=0-99\r\nIf-None-Match: {etag}\r\n"))).await;
        assert_eq!((status, body.len()), (304, 0), "{label}");
    }
}

/// A large file of a bundle is sent as the client takes it: a download held up by its client
/// holds a piece of the file, not the file. Each was read whole into memory and held until the
/// client had taken the last byte, so a few clients that asked for a 64 MiB video and read
/// slowly held hundreds of megabytes between them, and one visitor could keep 64 such downloads.
///
/// The figure is the process's, so it is measured in a process of its own, this test binary
/// started again to run this test alone.
#[test]
fn a_large_file_is_read_as_the_client_takes_it() {
    const ALONE: &str = "SOFTN_TEST_ALLOCATION_ALONE";
    if std::env::var_os(ALONE).is_none() {
        let run = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "http::hardening_tests::a_large_file_is_read_as_the_client_takes_it", "--test-threads=1", "--nocapture"])
            .env(ALONE, "1")
            .output()
            .unwrap();
        let said = format!("{}{}", String::from_utf8_lossy(&run.stdout), String::from_utf8_lossy(&run.stderr));
        assert!(run.status.success() && said.contains("1 passed"), "the measurement, run alone:\n{said}");
        return;
    }
    const LEN: usize = 24 << 20;
    const DOWNLOADS: usize = 4;
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    std::mem::forget(conn_rx);
    let router = build_single_tenant_router(clip_app(LEN), &test_options(false), conn_tx);
    // The answers as the host hands them to the connection, which writes each as its client
    // takes it (the system's own buffers on this side of a slow link hold a few megabytes
    // at most). Their bodies are not read here: that is the client taking nothing yet.
    let (answers, grew) = crate::alloc::peak::growth(|| {
        runtime.block_on(async {
            let mut answers = Vec::new();
            for _ in 0..DOWNLOADS {
                let mut request = axum::http::Request::get("/assets/clip.bin")
                    .header("host", "127.0.0.1:3000")
                    .body(axum::body::Body::empty())
                    .unwrap();
                request.extensions_mut().insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 50_000))));
                let answer = tower::ServiceExt::oneshot(router.clone(), request).await.unwrap();
                assert_eq!(answer.status(), StatusCode::OK);
                answers.push(answer);
            }
            answers
        })
    });
    println!("{DOWNLOADS} unread downloads of a {} MiB file: {} KiB held", LEN >> 20, grew >> 10);
    assert!(
        grew < 8 << 20,
        "{DOWNLOADS} downloads of a {} MiB file held {} MiB while their clients took nothing",
        LEN >> 20,
        grew >> 20
    );
    // And each is the whole file when its client does take it.
    let expected = numbered(LEN);
    runtime.block_on(async {
        for answer in answers {
            assert_eq!(answer.headers()["content-length"], LEN.to_string());
            let body = axum::body::to_bytes(answer.into_body(), usize::MAX).await.unwrap();
            assert!(body == expected, "a download was not the file");
        }
    });
}