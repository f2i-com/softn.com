use crate::app::AppContext;
use crate::bundle;
use crate::bundle::{AuthorizationMode, TransactionMode};
use crate::tenant::{TenantContext, TenantManager};
use crate::util;
use crate::ws;
use axum::extract::rejection::BytesRejection;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequest, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Json};
use axum::routing::get;
use axum::Router;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::{AllowHeaders, AllowOrigin, Any, CorsLayer};
use tower_http::trace::TraceLayer;

/// How long a client may take to send a request's headers, and how long an
/// idle keep-alive connection is kept.
const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(30);
/// The longest a request body may go without a byte arriving (a gap limit,
/// reset by every piece of the body). The body as a whole is held to the
/// app's `bodyTimeoutSeconds` ([`limit_body_time`]); this one frees a stalled
/// client sooner when that is raised.
const REQUEST_BODY_TIMEOUT: Duration = Duration::from_secs(60);

/// A request body held to a deadline for the whole of it, set when the
/// request's headers were read. `tower_http`'s body timeout starts again with
/// every piece, so a client sending a byte every 59 seconds used to hold a
/// connection, and a task, for as long as it liked.
struct DeadlineBody {
    inner: axum::body::Body,
    deadline: std::pin::Pin<Box<tokio::time::Sleep>>,
    limit: Duration,
}

/// The error a body past its deadline ends with. `body_rejection` answers it
/// 408 `request_timeout`, as it does the gap limit's.
#[derive(Debug)]
struct BodyDeadlineElapsed(Duration);

impl std::fmt::Display for BodyDeadlineElapsed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "the request body timed out: it took longer than {} s to arrive", self.0.as_secs())
    }
}

impl std::error::Error for BodyDeadlineElapsed {}

impl hyper::body::Body for DeadlineBody {
    type Data = axum::body::Bytes;
    type Error = axum::BoxError;

    fn poll_frame(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Result<hyper::body::Frame<Self::Data>, Self::Error>>> {
        let this = self.get_mut();
        if std::future::Future::poll(this.deadline.as_mut(), cx).is_ready() {
            return std::task::Poll::Ready(Some(Err(Box::new(BodyDeadlineElapsed(this.limit)))));
        }
        std::pin::Pin::new(&mut this.inner).poll_frame(cx).map_err(Into::into)
    }

    fn is_end_stream(&self) -> bool {
        self.inner.is_end_stream()
    }

    fn size_hint(&self) -> hyper::body::SizeHint {
        self.inner.size_hint()
    }
}

/// Hold every request's body to `limit` from now (see [`DeadlineBody`]).
async fn limit_body_time(
    State(limit): State<Duration>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let deadline = Box::pin(tokio::time::sleep(limit));
    next.run(request.map(|inner| axum::body::Body::new(DeadlineBody { inner, deadline, limit }))).await
}

/// How the process was asked to serve, from the command line.
#[derive(Clone, Debug)]
pub struct ServeOptions {
    /// `--dev`: permissive CORS and sync origins when a bundle lists none.
    pub dev_mode: bool,
    pub trusted_proxy: TrustedProxy,
    /// `--allowed-hosts`: names this host answers to besides address literals
    /// and `localhost`, lower-case and without a port.
    pub allowed_hosts: Vec<String>,
}

impl ServeOptions {
    /// Check `--allowed-hosts` entries: host names, a port allowed and ignored.
    pub fn parse_allowed_hosts(values: &[String]) -> Result<Vec<String>, String> {
        let mut hosts = Vec::new();
        for value in values.iter().flat_map(|v| v.split(',')) {
            let value = value.trim();
            if value.is_empty() {
                continue;
            }
            let name = host_name(value);
            if value.contains("://") || value.contains(['/', ' ', '*']) || name.is_empty() {
                return Err(format!(
                    "--allowed-hosts: '{value}' is not a host name (write app.example, not https://app.example/)"
                ));
            }
            hosts.push(name);
        }
        Ok(hosts)
    }
}

/// The host part of a `Host` header or URL authority: lower-case, without
/// its port, IPv6 brackets or a trailing dot.
fn host_name(authority: &str) -> String {
    let authority = authority.trim().to_ascii_lowercase();
    let name = match authority.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or("").to_string(),
        None => match authority.rsplit_once(':') {
            Some((host, port)) if port.bytes().all(|b| b.is_ascii_digit()) => host.to_string(),
            _ => authority.clone(),
        },
    };
    name.trim_end_matches('.').to_string()
}

/// Bind the listener. `--host` may be an IPv4 or IPv6 address (with or
/// without brackets) or a name such as `localhost`; `format!("{host}:{port}")`
/// could not bind `::1`.
async fn bind(host: &str, port: u16) -> Result<tokio::net::TcpListener, String> {
    let literal = host.trim_start_matches('[').trim_end_matches(']');
    let result = match literal.parse::<std::net::IpAddr>() {
        Ok(ip) => tokio::net::TcpListener::bind(SocketAddr::new(ip, port)).await,
        Err(_) => tokio::net::TcpListener::bind((host, port)).await,
    };
    result.map_err(|e| format!("Failed to bind {host}:{port}: {e}"))
}

// ── Single-tenant serve ──

pub async fn serve(ctx: Arc<AppContext>, host: &str, port: u16, options: ServeOptions) -> Result<(), String> {
    options.trusted_proxy.announce();
    let policy = RequestPolicy::from_manifest(&ctx.manifest, &options);
    policy.announce_hosts(None, &options.trusted_proxy);
    if crate::private_backend::sync_enabled(&ctx.manifest) {
        policy.announce_sync(None, &ctx.sync_manager);
    }
    let shutdown_tx = ctx.shutdown.clone();
    // Start background ticket cleanup so expired tickets are pruned even when
    // no new issue/redeem requests arrive (prevents attacker lock-out via
    // ticket table exhaustion).
    ctx.sync_manager.spawn_ticket_cleanup();
    // Connection drain: each WebSocket connection holds a clone of conn_tx.
    // After shutdown, we wait for all clones to drop (= all connections closed)
    // instead of using a fixed sleep, avoiding the race condition where
    // 250ms isn't enough for writer tasks to flush Close frames under load.
    let (conn_tx, mut conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    let router = build_single_tenant_router(ctx, &options, conn_tx);
    let listener = bind(host, port).await?;
    tracing::info!("Listening on http://{}", listener.local_addr().map(|a| a.to_string()).unwrap_or_default());

    serve_router_with_proxy(
        listener,
        router,
        ServeLimits::with_header_timeout(HEADER_READ_TIMEOUT),
        &options.trusted_proxy,
        shutdown_signal(shutdown_tx, "Shutting down..."),
    )
    .await?;

    // Wait for all WebSocket connections to close (senders dropped),
    // with a timeout to prevent hanging indefinitely on stuck connections.
    let _ = tokio::time::timeout(Duration::from_secs(40), conn_rx.recv()).await;

    Ok(())
}

// ── Multi-tenant serve ──

pub async fn serve_multi(manager: Arc<TenantManager>, host: &str, port: u16, options: ServeOptions) -> Result<(), String> {
    options.trusted_proxy.announce();

    // Start ticket cleanup for each tenant
    for tenant in manager.tenants() {
        tenant.sync_manager.spawn_ticket_cleanup();
        let policy = RequestPolicy::from_manifest(&tenant.manifest, &options);
        policy.announce_hosts(Some(&tenant.tenant_id), &options.trusted_proxy);
        if crate::private_backend::sync_enabled(&tenant.manifest) {
            policy.announce_sync(Some(&tenant.tenant_id), &tenant.sync_manager);
        }
    }

    let shutdown_tx = manager.shutdown.clone();
    let (conn_tx, mut conn_rx) = tokio::sync::mpsc::channel::<()>(1);
    let router = build_multi_tenant_router(manager.clone(), &options, conn_tx);
    let listener = bind(host, port).await?;
    let addr = listener.local_addr().map(|a| a.to_string()).unwrap_or_default();

    let tenant_ids = manager.tenant_ids();
    tracing::info!("Multi-tenant mode: {} tenant(s) on http://{}", tenant_ids.len(), addr);
    if tenant_ids.len() > 1 {
        tracing::warn!(
            "Multi-tenant path-prefix mode serves {} tenants on one browser origin; isolate untrusted browser apps behind separate hostnames/subdomains so web storage and DOM origins are not shared.",
            tenant_ids.len()
        );
    }
    for id in &tenant_ids {
        tracing::info!("  /{}/... -> tenant '{}'", id, id);
    }

    serve_router_with_proxy(
        listener,
        router,
        ServeLimits::with_header_timeout(HEADER_READ_TIMEOUT),
        &options.trusted_proxy,
        shutdown_signal(shutdown_tx, "Shutting down multi-tenant server..."),
    )
    .await?;

    let _ = tokio::time::timeout(Duration::from_secs(40), conn_rx.recv()).await;

    Ok(())
}

/// What bounds a connection, beyond the time it has to send its headers.
#[derive(Clone, Copy)]
pub struct ServeLimits {
    /// How long a client may take to send a request's headers, and how long
    /// an idle keep-alive connection is kept.
    pub header_timeout: Duration,
    /// How long a write may make no progress at all before the connection is
    /// dropped (see [`StallGuard`]).
    pub write_stall: Duration,
    /// Connections served at once. The rest wait in the listen queue.
    pub connections: usize,
    /// Concurrent connections one direct (non-proxy) visitor IP (or IPv6 /64)
    /// may hold at once, preventing a single peer from exhausting `connections`.
    pub connections_per_visitor: usize,
    /// How many of those places open sync sockets may hold, every app's
    /// together. A socket keeps its connection's place for as long as it is
    /// open, and the per-app limit (1,024 by default) was more than the
    /// process's 768 places: 48 addresses of 16 sockets each, or 768 open
    /// tabs, left no place for an HTTP request. Past it an upgrade is 503.
    pub sync_sockets: usize,
    /// How long shutdown waits for the requests in flight.
    pub drain: Duration,
}

impl ServeLimits {
    pub const fn with_header_timeout(header_timeout: Duration) -> Self {
        Self {
            header_timeout,
            write_stall: Duration::from_secs(30),
            // Under the 1024 descriptors a process is given by default, with
            // room for the databases and files the host itself holds open.
            connections: 768,
            connections_per_visitor: 64,
            sync_sockets: 384,
            // A handler in flight may take MAX_CALL_WAIT plus its margin.
            drain: Duration::from_secs(40),
        }
    }
}

/// A stream whose writes may not stall.
///
/// A response is written as fast as the client reads it. A client that asks
/// for a file or a large answer and then reads nothing leaves the write
/// pending for ever: hyper has a timeout for reading headers and none for
/// writing, so each such connection held a task, a descriptor and an open
/// file until the process ran out of them. This counts the time a write has
/// made no progress at all, and fails it past `limit`; any byte the peer
/// takes starts the count again, so a slow link is not a stalled one. It
/// sits under hyper, and so under an upgraded WebSocket as well.
pub(crate) struct StallGuard<S> {
    inner: S,
    limit: Duration,
    stalled: Option<std::pin::Pin<Box<tokio::time::Sleep>>>,
}

impl<S> StallGuard<S> {
    pub(crate) fn new(inner: S, limit: Duration) -> Self {
        Self { inner, limit, stalled: None }
    }

    /// The write under way is pending: start the count, or see whether it has run out.
    fn wait<T>(&mut self, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<T>> {
        let limit = self.limit;
        let sleep = self.stalled.get_or_insert_with(|| Box::pin(tokio::time::sleep(limit)));
        match std::future::Future::poll(sleep.as_mut(), cx) {
            std::task::Poll::Ready(()) => {
                self.stalled = None;
                std::task::Poll::Ready(Err(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    "the peer stopped reading",
                )))
            }
            std::task::Poll::Pending => std::task::Poll::Pending,
        }
    }

    fn progress<T>(&mut self, result: std::task::Poll<std::io::Result<T>>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<T>> {
        match result {
            std::task::Poll::Ready(done) => {
                self.stalled = None;
                std::task::Poll::Ready(done)
            }
            std::task::Poll::Pending => self.wait(cx),
        }
    }
}

impl<S: tokio::io::AsyncRead + Unpin> tokio::io::AsyncRead for StallGuard<S> {
    fn poll_read(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>, buf: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
        std::pin::Pin::new(&mut self.inner).poll_read(cx, buf)
    }
}

impl<S: tokio::io::AsyncWrite + Unpin> tokio::io::AsyncWrite for StallGuard<S> {
    fn poll_write(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>, buf: &[u8]) -> std::task::Poll<std::io::Result<usize>> {
        let this = &mut *self;
        let result = std::pin::Pin::new(&mut this.inner).poll_write(cx, buf);
        this.progress(result, cx)
    }

    fn poll_write_vectored(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>, bufs: &[std::io::IoSlice<'_>]) -> std::task::Poll<std::io::Result<usize>> {
        let this = &mut *self;
        let result = std::pin::Pin::new(&mut this.inner).poll_write_vectored(cx, bufs);
        this.progress(result, cx)
    }

    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }

    fn poll_flush(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        let this = &mut *self;
        let result = std::pin::Pin::new(&mut this.inner).poll_flush(cx);
        this.progress(result, cx)
    }

    fn poll_shutdown(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        let this = &mut *self;
        let result = std::pin::Pin::new(&mut this.inner).poll_shutdown(cx);
        this.progress(result, cx)
    }
}

/// Accept connections and serve `router` on each until `shutdown` resolves,
/// then let the requests in flight finish.
#[allow(dead_code)]
pub async fn serve_router<F>(
    listener: tokio::net::TcpListener,
    router: Router,
    header_timeout: Duration,
    shutdown: F,
) -> Result<(), String>
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    serve_router_with(listener, router, ServeLimits::with_header_timeout(header_timeout), shutdown).await
}

/// [`serve_router`] with every limit given.
///
/// This is `axum::serve` with a timer and three bounds it does not have.
/// axum builds each hyper connection without a timer, which leaves hyper's
/// header-read timeout switched off: a client could hold a connection, and a
/// file descriptor, for ever by sending a request's headers a byte at a time.
/// The same timeout closes keep-alive connections that sit idle. The other
/// side of that was still open: a client that never reads its answer
/// ([`StallGuard`]), any number of such connections at once
/// (`limits.connections`), and a shutdown that waited on them without end
/// (`limits.drain`). Upgraded (WebSocket) connections leave hyper and are
/// bounded by the sync layer's own limits, over the same guarded stream.
struct VisitorConnGuard {
    map: Arc<std::sync::Mutex<HashMap<std::net::IpAddr, usize>>>,
    key: std::net::IpAddr,
}

impl Drop for VisitorConnGuard {
    fn drop(&mut self) {
        let mut guard = self.map.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(count) = guard.get_mut(&self.key) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                guard.remove(&self.key);
            }
        }
    }
}

#[allow(dead_code)]
pub async fn serve_router_with<F>(
    listener: tokio::net::TcpListener,
    router: Router,
    limits: ServeLimits,
    shutdown: F,
) -> Result<(), String>
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    serve_router_with_proxy(listener, router, limits, &TrustedProxy::Nobody, shutdown).await
}

async fn serve_router_with_proxy<F>(
    listener: tokio::net::TcpListener,
    router: Router,
    limits: ServeLimits,
    trusted_proxy: &TrustedProxy,
    shutdown: F,
) -> Result<(), String>
where
    F: std::future::Future<Output = ()> + Send + 'static,
{
    let (signal_tx, signal_rx) = tokio::sync::watch::channel(());
    let (close_tx, close_rx) = tokio::sync::watch::channel(());
    let places = Arc::new(tokio::sync::Semaphore::new(limits.connections.max(1)));
    let sockets = Arc::new(tokio::sync::Semaphore::new(limits.sync_sockets.min(limits.connections).max(1)));
    let per_visitor_limit = limits.connections_per_visitor.max(1);
    let visitor_conns: Arc<std::sync::Mutex<HashMap<std::net::IpAddr, usize>>> =
        Arc::new(std::sync::Mutex::new(HashMap::new()));
    tokio::pin!(shutdown);
    loop {
        // A place before the connection is taken: at the limit the rest wait
        // in the listen queue, which costs the host nothing, instead of each
        // taking a task and a descriptor until `accept` itself fails.
        let place = tokio::select! {
            place = places.clone().acquire_owned() => match place {
                Ok(place) => place,
                Err(_) => break,
            },
            _ = &mut shutdown => break,
        };
        let (stream, peer) = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok(pair) => pair,
                Err(e) => {
                    // Out of file descriptors, most often: back off rather
                    // than spin, as axum::serve does.
                    tracing::warn!("accept failed: {e}");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            },
            _ = &mut shutdown => break,
        };
        let visitor_guard = if !trusted_proxy.is_proxy(peer.ip()) {
            let key = crate::limiter::limiter_key(peer.ip());
            let mut map = visitor_conns.lock().unwrap_or_else(|p| p.into_inner());
            let count = map.entry(key).or_insert(0);
            if *count >= per_visitor_limit {
                tracing::debug!(peer = %key, limit = per_visitor_limit, "Refused connection past per-visitor concurrent limit");
                drop(map);
                drop(stream);
                drop(place);
                continue;
            }
            *count += 1;
            drop(map);
            Some(Arc::new(VisitorConnGuard {
                map: visitor_conns.clone(),
                key,
            }))
        } else {
            None
        };
        let _ = stream.set_nodelay(true);
        let router = router.clone();
        let mut signal_rx = signal_rx.clone();
        let close_rx = close_rx.clone();
        let sockets = sockets.clone();
        tokio::spawn(async move {
            // Held by the connection, and by a sync socket it is upgraded to
            // (`upgrade_response`): hyper's connection ends at the upgrade,
            // and the place with it, so open sync sockets, each a
            // descriptor, went uncounted beside the connections limit.
            let place = Arc::new(place);
            let visitor = visitor_guard;
            let service = hyper::service::service_fn(move |mut request: hyper::Request<hyper::body::Incoming>| {
                request.extensions_mut().insert(ConnectInfo(peer));
                request.extensions_mut().insert(ConnectionPlace {
                    _place: place.clone(),
                    _visitor: visitor.clone(),
                    sockets: sockets.clone(),
                });
                tower::ServiceExt::oneshot(router.clone(), request.map(axum::body::Body::new))
            });
            // HTTP/1 itself, not hyper-util's auto builder: that one first
            // reads which version the client speaks, with no timer, so a
            // connection that sent nothing (or only `P`, the start of
            // HTTP/2's preface) held its place for ever, and 768 of them
            // took the host. HTTP/1's header timer starts before the first
            // byte. The host is built without HTTP/2.
            let mut builder = hyper::server::conn::http1::Builder::new();
            builder.timer(hyper_util::rt::TokioTimer::new()).header_read_timeout(limits.header_timeout);
            let stream = StallGuard::new(stream, limits.write_stall);
            let connection = builder.serve_connection(hyper_util::rt::TokioIo::new(stream), service).with_upgrades();
            tokio::pin!(connection);
            tokio::select! {
                _ = connection.as_mut() => {}
                _ = signal_rx.changed() => {
                    connection.as_mut().graceful_shutdown();
                    let _ = connection.as_mut().await;
                }
            }
            drop(close_rx);
        });
    }
    drop(listener);
    let _ = signal_tx.send(());
    drop(close_rx);
    // The requests in flight get their time and no more: one connection that
    // would not finish used to keep the process from ever exiting on its own.
    if tokio::time::timeout(limits.drain, close_tx.closed()).await.is_err() {
        tracing::warn!("Shutdown: connections still open after {}s were left behind", limits.drain.as_secs());
    }
    Ok(())
}

// ── Single-tenant router ──

fn build_single_tenant_router(ctx: Arc<AppContext>, options: &ServeOptions, conn_tx: tokio::sync::mpsc::Sender<()>) -> Router {
    // CORS answers for the origins the policy lets through, and no others.
    let policy = RequestPolicy::from_manifest(&ctx.manifest, options);
    let cors = build_cors(&policy);

    let mut router = Router::new()
        .route("/health", get(health))
        .route("/manifest.json", get(serve_manifest));
    if crate::private_backend::sync_enabled(&ctx.manifest) {
        router = router.route("/sync", get(ws_upgrade))
            .route("/sync/ticket", axum::routing::post(issue_ticket));
    }

    let max_body = max_body_size(&ctx.manifest);

    // Register custom API routes from manifest
    if let Some(server) = &ctx.manifest.server {
        if let Some(routes) = &server.routes {
            router = register_api_routes(router, routes, &RouteContext::of(server), &ctx.manifest);
        }
    }

    // Serve client bundle files (legacy bundles use ALLOWED_STATIC_DIRS with symlink-rejecting
    // containment; v2 container bundles serve safe frontendRoot assets via ZIPP safe-sandbox)
    let has_container_backend = ctx.container_backend.is_some();
    if !has_container_backend {
        let bundle_path = ctx.bundle_path.clone();
        for &prefix in ALLOWED_STATIC_DIRS {
            let dir = bundle_path.join(prefix);
            router = router.nest_service(
                &format!("/{}", prefix),
                safe_static_dir_router(dir),
            );
        }
    }

    let guard = HostGuard { policy: policy.clone(), proxy: options.trusted_proxy.clone(), exempt_health: true };
    let body_time = bundle::body_timeout(&ctx.manifest);
    let router = if has_container_backend {
        router
            .route("/", axum::routing::any(container_fallback_single))
            .fallback(container_fallback_single)
    } else {
        router
            .fallback(not_found)
            .method_not_allowed_fallback(method_not_allowed)
    };
    router
        .layer(DefaultBodyLimit::max(max_body))
        .layer(tower_http::timeout::RequestBodyTimeoutLayer::new(REQUEST_BODY_TIMEOUT))
        .layer(axum::middleware::from_fn_with_state(body_time, limit_body_time))
        .layer(cors)
        .layer(axum::Extension(policy))
        .layer(axum::middleware::from_fn_with_state(guard, guard_host))
        .layer(TraceLayer::new_for_http().make_span_with(request_span))
        .layer(axum::Extension(conn_tx))
        .layer(axum::Extension(options.trusted_proxy.clone()))
        .layer(axum::middleware::from_fn(no_sniff))
        .with_state(ctx)
}

/// `X-Content-Type-Options: nosniff` on every answer, the refusals included.
///
/// The host serves a bundle's own files beside its API. Without the header a
/// browser may decide for itself what a response is: a file an app stored and
/// serves back as text or as an image, opened in a tab, can be run as a page
/// on this origin, with the app's cookies and its API. With it, a response is
/// only ever what its Content-Type says.
async fn no_sniff(request: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    let mut response = next.run(request).await;
    // Always enforce `nosniff` so a sandboxed container backend can never weaken it.
    response.headers_mut().insert(
        axum::http::header::X_CONTENT_TYPE_OPTIONS,
        axum::http::HeaderValue::from_static("nosniff"),
    );
    response
}

/// The most any route of this bundle accepts, which is what the body
/// extractor is held to; each route then holds its body to its own limit
/// (`bundle::route_body_limit`: the smaller of the route's and the app's
/// `maxBodySize` when either is declared, as on the PHP host).
fn max_body_size(manifest: &crate::bundle::ServerManifest) -> usize {
    let app = manifest.config.as_ref()
        .and_then(|c| c.get("server"))
        .and_then(|s| s.get("maxBodySize"))
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .unwrap_or(crate::bundle::DEFAULT_BODY_LIMIT);
    manifest.server.as_ref()
        .and_then(|s| s.routes.as_ref())
        .into_iter()
        .flatten()
        .map(|route| crate::bundle::route_body_limit(route, manifest))
        .fold(app, usize::max)
        .min(crate::bundle::MAX_BODY_LIMIT)
}

// ── Multi-tenant router ──

fn build_multi_tenant_router(
    manager: Arc<TenantManager>,
    options: &ServeOptions,
    conn_tx: tokio::sync::mpsc::Sender<()>,
) -> Router {
    // Global routes (not tenant-scoped).
    // Convert to Router<()> via .with_state() so we can merge with tenant
    // sub-routers that also have their own state baked in.
    // The tenant listing names every bundle on the host. That is a convenience
    // for a development box and nothing a public multi-tenant host should
    // hand out unauthenticated, so it is served in --dev only.
    let global: Router<Arc<TenantManager>> = Router::new().route("/health", get(health_multi));
    let global = if options.dev_mode {
        // Held to the command line's hosts: no tenant's list speaks for it.
        let guard = HostGuard {
            policy: RequestPolicy { allowed_hosts: options.allowed_hosts.clone(), ..RequestPolicy::default() },
            proxy: options.trusted_proxy.clone(),
            exempt_health: true,
        };
        global.route("/tenants", get(list_tenants).layer(axum::middleware::from_fn_with_state(guard, guard_host)))
    } else {
        global
    };
    let mut app: Router<()> = global.with_state(manager.clone());

    // Build a sub-router for each tenant, nested under /<tenant-id>/
    for tenant in manager.tenants() {
        let tenant_id = tenant.tenant_id.clone();
        let tenant_arc = tenant.clone();

        // The same rule as a single app: a tenant's own list is honoured in
        // --dev too, and --dev opens only a tenant that lists nothing.
        let policy = RequestPolicy::from_manifest(&tenant.manifest, options);
        let cors = build_cors(&policy);
        let max_body = max_body_size(&tenant.manifest);

        let mut tenant_router: Router<Arc<TenantContext>> = Router::new()
            .route("/manifest.json", get(tenant_serve_manifest));
        if crate::private_backend::sync_enabled(&tenant.manifest) {
            tenant_router = tenant_router.route("/sync", get(tenant_ws_upgrade))
                .route("/sync/ticket", axum::routing::post(tenant_issue_ticket));
        }

        // Register tenant's API routes
        if let Some(server) = &tenant.manifest.server {
            if let Some(routes) = &server.routes {
                tenant_router = register_api_routes_tenant(tenant_router, routes, &RouteContext::of(server), &tenant.manifest);
            }
        }

        // Static files (legacy bundles use ALLOWED_STATIC_DIRS with symlink-rejecting containment;
        // container bundles serve safe frontend assets + ZIPP-sandboxed backend routes)
        let has_container_backend = tenant.container_backend.is_some();
        if !has_container_backend {
            for &prefix in ALLOWED_STATIC_DIRS {
                let dir = tenant.bundle_path.join(prefix);
                tenant_router = tenant_router.nest_service(
                    &format!("/{}", prefix),
                    safe_static_dir_router(dir),
                );
            }
        }

        // Convert tenant router to Router<()> by baking in its state. The
        // host guard is the tenant's: another tenant's allowedOrigins must
        // not make a name acceptable here.
        let guard = HostGuard { policy: policy.clone(), proxy: options.trusted_proxy.clone(), exempt_health: false };
        let body_time = bundle::body_timeout(&tenant.manifest);
        let tenant_router = if has_container_backend {
            tenant_router
                .route("/", axum::routing::any(container_fallback_tenant))
                .fallback(container_fallback_tenant)
        } else {
            tenant_router
                .fallback(not_found)
                .method_not_allowed_fallback(method_not_allowed)
        };
        let tenant_router_root = if has_container_backend {
            let cors_root = build_cors(&policy);
            let guard_root = HostGuard { policy: policy.clone(), proxy: options.trusted_proxy.clone(), exempt_health: false };
            Some(
                Router::new()
                    .route(&format!("/{}/", tenant_id), axum::routing::any(container_root_tenant))
                    .layer(DefaultBodyLimit::max(max_body))
                    .layer(tower_http::timeout::RequestBodyTimeoutLayer::new(REQUEST_BODY_TIMEOUT))
                    .layer(axum::middleware::from_fn_with_state(body_time, limit_body_time))
                    .layer(cors_root)
                    .layer(axum::Extension(policy.clone()))
                    .layer(axum::middleware::from_fn_with_state(guard_root, guard_host))
                    .with_state(tenant_arc.clone()),
            )
        } else {
            None
        };
        let tenant_router: Router<()> = tenant_router
            .layer(DefaultBodyLimit::max(max_body))
            .layer(tower_http::timeout::RequestBodyTimeoutLayer::new(REQUEST_BODY_TIMEOUT))
            .layer(axum::middleware::from_fn_with_state(body_time, limit_body_time))
            .layer(cors)
            .layer(axum::Extension(policy))
            .layer(axum::middleware::from_fn_with_state(guard, guard_host))
            .with_state(tenant_arc);

        let path = format!("/{}", tenant_id);
        tracing::debug!("Nesting tenant router at {}", path);
        app = app.nest(&path, tenant_router);
        if let Some(root_router) = tenant_router_root {
            app = app.merge(root_router);
        }
    }

    app
        .fallback(not_found)
        .layer(TraceLayer::new_for_http().make_span_with(request_span))
        .layer(axum::Extension(conn_tx))
        .layer(axum::Extension(options.trusted_proxy.clone()))
        .layer(axum::middleware::from_fn(no_sniff))
}

/// What every route of one bundle shares.
#[derive(Clone, Copy)]
struct RouteContext {
    /// API v1 (`server.requires` present).
    private_api: bool,
    /// Whether a handler is told the client's address: always for a legacy
    /// bundle, and for API v1 only with the `trusted-client-ip` capability,
    /// as on the PHP host.
    client_ip: bool,
}

impl RouteContext {
    fn of(server: &crate::bundle::ServerBlock) -> Self {
        let client_ip = match &server.requires {
            None => true,
            Some(required) => required.capabilities.iter().any(|c| c == "trusted-client-ip"),
        };
        Self { private_api: server.requires.is_some(), client_ip }
    }
}

/// Register API routes from manifest onto a single-tenant router.
fn register_api_routes(mut router: Router<Arc<AppContext>>, routes: &[crate::bundle::RouteDefinition], context: &RouteContext, manifest: &crate::bundle::ServerManifest) -> Router<Arc<AppContext>> {
    let mut registered = std::collections::HashSet::<String>::new();

    for route in routes {
        let handler_name = route.handler.clone();
        let method = route.method.to_uppercase();
        let path = normalize_route_path(&route.path);

        if let Some(reason) = validate_route_path(&path) {
            tracing::warn!("Skipping route {} {} -> {}: {}", method, path, handler_name, reason);
            continue;
        }

        let route_key = format!("{} {}", method, path);
        if !registered.insert(route_key.clone()) {
            tracing::warn!("Skipping duplicate route: {} -> {}", route_key, handler_name);
            continue;
        }

        tracing::info!("Registering route: {} {} -> {}", method, path, handler_name);

        // A GET route answers HEAD too (axum's `get`), and the handler is then
        // asked exactly what it is asked for a GET: see `asked_method`.
        let declares_get = method == "GET";
        let make_handler = |name: String, is_public: bool, options: ApiRouteOptions| {
            move |
                State(ctx): State<Arc<AppContext>>,
                info: ConnectInfo<SocketAddr>,
                axum::Extension(proxy): axum::Extension<TrustedProxy>,
                axum::Extension(policy): axum::Extension<RequestPolicy>,
                method: axum::http::Method,
                uri: axum::http::Uri,
                headers: axum::http::HeaderMap,
                query: axum::extract::Query<Vec<(String, String)>>,
                request: axum::extract::Request,
            | async move {
                // Who may ask comes before what they sent: the Host was held
                // to the allowlist by `guard_host`, and Origin and the rate
                // are checked here, all before the body is read.
                let peer_is_proxy = proxy.is_proxy(info.0.ip());
                if let Some(rejection) = check_origin(&policy, &headers, peer_is_proxy) {
                    return rejection;
                }
                let client_ip = extract_client_ip(&headers, info.0.ip(), &proxy);
                if let Some(rejection) = check_rate(ctx.api_limiter.as_deref(), client_ip) {
                    return rejection;
                }
                // The body is read only now: a request the checks above
                // refuse is answered without the host reading a byte of it.
                let body = match axum::body::Bytes::from_request(request, &()).await {
                    Ok(body) => body,
                    Err(rejection) => return body_rejection(rejection),
                };
                let if_none_match = headers.get(axum::http::header::IF_NONE_MATCH).cloned();
                let method = asked_method(method, declares_get);
                let (status, Json(value)) = api_handler_single(ctx, name, is_public, options, client_ip, method, uri, headers, query, body).await;
                api_response(options.poll, if_none_match.as_ref(), status, value)
            }
        };
        let is_public = route.public || matches!(route.authorization, Some(AuthorizationMode::Application | AuthorizationMode::Anonymous));

        router = add_method_route(router, &method, &path, make_handler(handler_name, is_public, ApiRouteOptions::for_route(route, context, manifest)));
    }

    router
}

/// Register API routes for a tenant router.
/// Uses relaxed validation: tenant routes are nested under `/<tenant-id>/`,
/// so paths like `/health` or `/sync` don't conflict with global routes.
/// Only wildcards/params and static dir conflicts are checked.
fn register_api_routes_tenant(mut router: Router<Arc<TenantContext>>, routes: &[crate::bundle::RouteDefinition], context: &RouteContext, manifest: &crate::bundle::ServerManifest) -> Router<Arc<TenantContext>> {
    let mut registered = std::collections::HashSet::<String>::new();

    for route in routes {
        let handler_name = route.handler.clone();
        let method = route.method.to_uppercase();
        let path = normalize_route_path(&route.path);

        // Tenant routes only need to avoid conflicts within their own namespace.
        // Built-in routes (/manifest.json, /sync, /sync/ticket) are already
        // registered on the tenant router, so reject those. Static dirs and
        // wildcards are also rejected. But /health is fine — it becomes
        // /<tenant-id>/health after nesting, not the global /health.
        if path == "/manifest.json" || path == "/sync" || path == "/sync/ticket" {
            tracing::warn!("Skipping route {} {} -> {}: conflicts with built-in tenant route", method, path, handler_name);
            continue;
        }
        if ALLOWED_STATIC_DIRS.iter().any(|dir| {
            path == format!("/{}", dir) || path.starts_with(&format!("/{}/", dir))
        }) {
            tracing::warn!("Skipping route {} {} -> {}: conflicts with static directory mount", method, path, handler_name);
            continue;
        }
        if path.contains('*') || path.contains(':') || path.contains('{') || path.contains('}') {
            tracing::warn!("Skipping route {} {} -> {}: wildcards and path params are not allowed", method, path, handler_name);
            continue;
        }

        let route_key = format!("{} {}", method, path);
        if !registered.insert(route_key.clone()) {
            tracing::warn!("Skipping duplicate route: {} -> {}", route_key, handler_name);
            continue;
        }

        tracing::info!("Registering route: {} {} -> {}", method, path, handler_name);

        // A GET route answers HEAD too (axum's `get`), and the handler is then
        // asked exactly what it is asked for a GET: see `asked_method`.
        let declares_get = method == "GET";
        let make_handler = |name: String, is_public: bool, options: ApiRouteOptions| {
            move |
                State(tenant): State<Arc<TenantContext>>,
                info: ConnectInfo<SocketAddr>,
                axum::Extension(proxy): axum::Extension<TrustedProxy>,
                axum::Extension(policy): axum::Extension<RequestPolicy>,
                method: axum::http::Method,
                uri: axum::http::Uri,
                headers: axum::http::HeaderMap,
                query: axum::extract::Query<Vec<(String, String)>>,
                request: axum::extract::Request,
            | async move {
                // Who may ask comes before what they sent: the Host was held
                // to the allowlist by `guard_host`, and Origin and the rate
                // are checked here, all before the body is read.
                let peer_is_proxy = proxy.is_proxy(info.0.ip());
                if let Some(rejection) = check_origin(&policy, &headers, peer_is_proxy) {
                    return rejection;
                }
                let client_ip = extract_client_ip(&headers, info.0.ip(), &proxy);
                if let Some(rejection) = check_rate(tenant.api_limiter.as_deref(), client_ip) {
                    return rejection;
                }
                // The body is read only now: a request the checks above
                // refuse is answered without the host reading a byte of it.
                let body = match axum::body::Bytes::from_request(request, &()).await {
                    Ok(body) => body,
                    Err(rejection) => return body_rejection(rejection),
                };
                let if_none_match = headers.get(axum::http::header::IF_NONE_MATCH).cloned();
                let method = asked_method(method, declares_get);
                let (status, Json(value)) = api_handler_tenant(tenant, name, is_public, options, client_ip, method, uri, headers, query, body).await;
                api_response(options.poll, if_none_match.as_ref(), status, value)
            }
        };
        let is_public = route.public || matches!(route.authorization, Some(AuthorizationMode::Application | AuthorizationMode::Anonymous));

        router = add_method_route_tenant(router, &method, &path, make_handler(handler_name, is_public, ApiRouteOptions::for_route(route, context, manifest)));
    }

    router
}

/// The method a handler is told. HEAD on a route declared for GET is that
/// GET with the body left off the answer, so the handler is told "GET": it
/// used to be told "HEAD", and one that looks at `req.method` then answered
/// something other than what a GET gets. The PHP host hands its runner "GET"
/// for the same request. A route declared for HEAD itself is told "HEAD".
fn asked_method(method: axum::http::Method, route_declares_get: bool) -> axum::http::Method {
    if route_declares_get && method == axum::http::Method::HEAD {
        axum::http::Method::GET
    } else {
        method
    }
}

/// Spend one request of the client's allowance for the app's routes, or
/// answer 429 as the PHP host does.
fn check_rate(limiter: Option<&crate::limiter::AddressLimiter>, client_ip: std::net::IpAddr) -> Option<axum::response::Response> {
    let wait = limiter?.check(client_ip).err()?;
    let mut response = json_error(StatusCode::TOO_MANY_REQUESTS, "Too many requests.", "rate_limited");
    response.headers_mut().insert(axum::http::header::RETRY_AFTER, wait.as_secs().max(1).into());
    Some(response)
}

/// A handler's answer. On a polled route a 200 carries an `ETag` (the
/// SHA-256 of the body) and `X-SoftN-Poll-Interval`, and becomes an empty
/// 304 when the client already holds that body — after the handler ran, so
/// a revoked session is still refused.
fn api_response(
    poll: bool,
    if_none_match: Option<&axum::http::HeaderValue>,
    status: StatusCode,
    value: serde_json::Value,
) -> axum::response::Response {
    if !poll || status != StatusCode::OK {
        return api_headers((status, Json(value)).into_response());
    }
    use sha2::Digest;
    let bytes = serde_json::to_vec(&value).unwrap_or_default();
    let etag = format!("\"{}\"", crate::bridges::crypto::hex(&sha2::Sha256::digest(&bytes)));
    let matches = if_none_match
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|tag| {
            let tag = tag.trim();
            tag == "*" || tag.trim_start_matches("W/") == etag
        }));
    let mut response = if matches {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        (
            [(axum::http::header::CONTENT_TYPE, axum::http::HeaderValue::from_static("application/json"))],
            bytes,
        )
            .into_response()
    };
    if let Ok(value) = axum::http::HeaderValue::from_str(&etag) {
        response.headers_mut().insert(axum::http::header::ETAG, value);
    }
    response.headers_mut().insert("x-softn-poll-interval", axum::http::HeaderValue::from_static("5000"));
    api_headers(response)
}

// ── Errors in the shape handlers use ──

fn json_error(status: StatusCode, message: &str, code: &str) -> axum::response::Response {
    api_headers((status, Json(serde_json::json!({ "error": message, "code": code }))).into_response())
}

/// What the PHP host sends with every API answer (runtime/http.php): it is
/// for this request and no other, and it is JSON, never a page, so nothing
/// in it may load, run or be framed. On a handler's answer and on the host's
/// own errors. A bundle's files are the page's to declare for, and are left
/// to it.
fn api_headers(mut response: axum::response::Response) -> axum::response::Response {
    let headers = response.headers_mut();
    headers.insert(axum::http::header::CACHE_CONTROL, axum::http::HeaderValue::from_static("no-store"));
    headers.insert(
        axum::http::header::CONTENT_SECURITY_POLICY,
        axum::http::HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"),
    );
    response
}

async fn not_found() -> axum::response::Response {
    json_error(StatusCode::NOT_FOUND, "Endpoint not found.", "not_found")
}

async fn method_not_allowed() -> axum::response::Response {
    json_error(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed.", "method_not_allowed")
}

/// Maximum size of a legacy static bundle asset read into memory (64 MiB).
const MAX_STATIC_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// Build a symlink-rejecting, canonical-contained static file router for a legacy bundle directory.
/// Unlike `tower_http::services::ServeDir`, this refuses symlinks anywhere on the base directory
/// or relative path and refuses non-regular files (directories, FIFOs, sockets).
fn safe_static_dir_router(dir: std::path::PathBuf) -> Router {
    Router::new()
        .route("/{*path}", get(serve_safe_static_file))
        .fallback(not_found)
        .method_not_allowed_fallback(method_not_allowed)
        .with_state(Arc::new(dir))
}

fn if_none_match_matches(headers: &axum::http::HeaderMap, etag: &str) -> bool {
    fn strip_weak(s: &str) -> &str {
        let trimmed = s.trim();
        trimmed.strip_prefix("W/").or_else(|| trimmed.strip_prefix("w/")).unwrap_or(trimmed)
    }
    let target = strip_weak(etag);
    for val in headers.get_all(axum::http::header::IF_NONE_MATCH) {
        let Ok(raw) = val.to_str() else { continue };
        for token in raw.split(',') {
            let t = token.trim();
            if t == "*" || strip_weak(t) == target {
                return true;
            }
        }
    }
    false
}

/// What a request's `Range` asks of a file of `len` bytes whose ETag is `etag`.
#[derive(Debug, PartialEq, Eq)]
enum RangeAsked {
    /// The whole file: no `Range`, or one this host does not read (a unit other than bytes,
    /// several ranges, one that does not parse, several `Range` lines), or one an `If-Range`
    /// says is of another version of the file. A server may always send the whole.
    Whole,
    /// Bytes `start..=end`, both within the file.
    Part { start: u64, end: u64 },
    /// Bytes the file has none of: 416.
    Unsatisfiable,
}

/// Read a request's `Range` as RFC 9110 has it, for one range of bytes. An `If-Range` must be
/// this file's ETag exactly (a strong comparison): a date names no version this host can tell,
/// since it sends no `Last-Modified`, and the whole file goes.
fn range_asked(headers: &axum::http::HeaderMap, len: u64, etag: &str) -> RangeAsked {
    let mut lines = headers.get_all(axum::http::header::RANGE).iter();
    let (Some(range), None) = (lines.next(), lines.next()) else { return RangeAsked::Whole };
    if let Some(if_range) = headers.get(axum::http::header::IF_RANGE) {
        if if_range.to_str().ok().map(str::trim) != Some(etag) {
            return RangeAsked::Whole;
        }
    }
    let Some((unit, set)) = range.to_str().ok().and_then(|r| r.split_once('=')) else { return RangeAsked::Whole };
    if !unit.trim().eq_ignore_ascii_case("bytes") || set.contains(',') {
        return RangeAsked::Whole;
    }
    let Some((first, last)) = set.split_once('-') else { return RangeAsked::Whole };
    let (first, last) = (first.trim(), last.trim());
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if first.is_empty() {
        // The last `last` bytes, or the whole file when it is shorter than that.
        if !digits(last) {
            return RangeAsked::Whole;
        }
        let suffix = last.parse::<u64>().unwrap_or(u64::MAX);
        if suffix == 0 || len == 0 {
            return RangeAsked::Unsatisfiable;
        }
        return RangeAsked::Part { start: len.saturating_sub(suffix), end: len - 1 };
    }
    if !digits(first) || !(last.is_empty() || digits(last)) {
        return RangeAsked::Whole;
    }
    let start = first.parse::<u64>().unwrap_or(u64::MAX);
    let end = if last.is_empty() { u64::MAX } else { last.parse::<u64>().unwrap_or(u64::MAX) };
    if end < start {
        return RangeAsked::Whole;
    }
    if start >= len {
        return RangeAsked::Unsatisfiable;
    }
    RangeAsked::Part { start, end: end.min(len - 1) }
}

/// The answer to a range of a file that holds none of it.
fn range_not_satisfiable(len: u64) -> axum::response::Response {
    let mut response = json_error(StatusCode::RANGE_NOT_SATISFIABLE, "Range not satisfiable.", "range_not_satisfiable");
    if let Ok(value) = axum::http::HeaderValue::from_str(&format!("bytes */{len}")) {
        response.headers_mut().insert(axum::http::header::CONTENT_RANGE, value);
    }
    response
}

/// A bundle file this size or smaller is read whole and sent from memory, and its file let go
/// of at once. A larger one is read a piece of [`STATIC_PIECE_BYTES`] at a time as its client
/// takes it.
const STATIC_WHOLE_READ_BYTES: u64 = 256 * 1024;
const STATIC_PIECE_BYTES: u64 = 64 * 1024;

/// Larger bundle files being sent a piece at a time, each holding its file open until its client
/// has taken the last piece. Bounded, so that downloads clients are slow to take cannot spend the
/// descriptors the connections (768) and the databases need out of the 1,024 a process has by
/// default: past it a file is read whole, as every file used to be.
static STATIC_STREAMS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(128);

/// What of a bundle file goes in its answer's body.
enum StaticBody {
    /// Nothing: a HEAD, or nothing to send.
    Empty,
    Bytes(Vec<u8>),
    /// `count` bytes from where the file stands, read as they leave.
    File { file: std::fs::File, count: u64, place: tokio::sync::SemaphorePermit<'static> },
}

/// A body of `count` bytes of `file` from where it stands, read a piece at a time as hyper
/// writes it to the client, so a client that is slow to take it holds a piece and not the file.
fn file_pieces(file: std::fs::File, count: u64, place: tokio::sync::SemaphorePermit<'static>) -> axum::body::Body {
    use tokio::io::AsyncReadExt;
    let file = tokio::fs::File::from_std(file);
    let pieces = futures_util::stream::try_unfold((file, count, place), |(mut file, left, place)| async move {
        if left == 0 {
            return Ok(None);
        }
        let mut piece = vec![0u8; left.min(STATIC_PIECE_BYTES) as usize];
        let read = file.read(&mut piece).await?;
        if read == 0 {
            return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "the file is shorter than it was"));
        }
        piece.truncate(read);
        Ok(Some((axum::body::Bytes::from(piece), (file, left - read as u64, place))))
    });
    axum::body::Body::from_stream(pieces)
}

async fn serve_safe_static_file(
    State(base_dir): State<Arc<std::path::PathBuf>>,
    method: axum::http::Method,
    headers: axum::http::HeaderMap,
    axum::extract::Path(rel): axum::extract::Path<String>,
) -> axum::response::Response {
    if method != axum::http::Method::GET && method != axum::http::Method::HEAD {
        return json_error(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed.", "method_not_allowed");
    }
    let trimmed = rel.trim_start_matches('/');
    if trimmed.is_empty()
        || trimmed.len() > 2048
        || trimmed.contains('\\')
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return not_found_sync();
    }
    let segments: Vec<&str> = trimmed.split('/').collect();
    if segments.len() > 32
        || segments.iter().any(|s| {
            s.is_empty()
                || *s == "."
                || *s == ".."
                || s.len() > 255
                || s.contains(':')
                || s.ends_with('.')
                || s.ends_with(' ')
        })
    {
        return json_error(StatusCode::FORBIDDEN, "Forbidden.", "forbidden");
    }
    static STATIC_READ_SEM: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(16);
    let Ok(_permit) = STATIC_READ_SEM.acquire().await else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "Server busy.", "busy");
    };
    let base_dir_bg = base_dir.clone();
    let rel_owned = trimmed.to_owned();
    let is_head = method == axum::http::Method::HEAD;
    // What the answer depends on of the request: whether the client's copy is current, and
    // which part of the file it asks for.
    let mut conditions = axum::http::HeaderMap::new();
    for name in [axum::http::header::IF_NONE_MATCH, axum::http::header::RANGE, axum::http::header::IF_RANGE] {
        for value in headers.get_all(&name) {
            conditions.append(name.clone(), value.clone());
        }
    }
    enum Answer {
        NotModified { etag: String },
        Unsatisfiable { len: u64 },
        Serve { mime: String, etag: String, content_length: u64, content_range: Option<String>, body: StaticBody },
    }
    let read_res = tokio::task::spawn_blocking(move || -> Result<Answer, StatusCode> {
        let base_meta = std::fs::symlink_metadata(&*base_dir_bg).map_err(|_| StatusCode::NOT_FOUND)?;
        if base_meta.file_type().is_symlink() || !base_meta.is_dir() {
            return Err(StatusCode::FORBIDDEN);
        }
        let canon_base = std::fs::canonicalize(&*base_dir_bg).map_err(|_| StatusCode::NOT_FOUND)?;
        let mut cur = base_dir_bg.as_ref().clone();
        for seg in rel_owned.split('/') {
            cur.push(seg);
            let meta = std::fs::symlink_metadata(&cur).map_err(|_| StatusCode::NOT_FOUND)?;
            if meta.file_type().is_symlink() {
                return Err(StatusCode::FORBIDDEN);
            }
        }
        let final_meta = std::fs::symlink_metadata(&cur).map_err(|_| StatusCode::NOT_FOUND)?;
        if !final_meta.file_type().is_file() {
            return Err(StatusCode::NOT_FOUND);
        }
        let canon_file = std::fs::canonicalize(&cur).map_err(|_| StatusCode::NOT_FOUND)?;
        if !canon_file.starts_with(&canon_base) {
            return Err(StatusCode::FORBIDDEN);
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            let flag = crate::bridges::fs::unix_o_nofollow();
            if flag != 0 {
                opts.custom_flags(flag);
            }
        }
        let file = opts.open(&cur).map_err(|_| StatusCode::NOT_FOUND)?;
        let open_meta = file.metadata().map_err(|_| StatusCode::NOT_FOUND)?;
        if !open_meta.is_file() {
            return Err(StatusCode::FORBIDDEN);
        }
        if open_meta.len() > MAX_STATIC_FILE_BYTES {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        let mtime_secs = open_meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let etag = format!("\"{:x}-{:x}\"", open_meta.len(), mtime_secs);
        let mime = crate::container_backend::mime_type_for(&rel_owned).to_owned();
        if if_none_match_matches(&conditions, &etag) {
            return Ok(Answer::NotModified { etag });
        }
        let len = open_meta.len();
        let (start, count, content_range) = match range_asked(&conditions, len, &etag) {
            RangeAsked::Whole => (0, len, None),
            RangeAsked::Part { start, end } => (start, end - start + 1, Some(format!("bytes {start}-{end}/{len}"))),
            RangeAsked::Unsatisfiable => return Ok(Answer::Unsatisfiable { len }),
        };
        if is_head || count == 0 {
            return Ok(Answer::Serve { mime, etag, content_length: count, content_range, body: StaticBody::Empty });
        }
        use std::io::{Read, Seek};
        let mut file = file;
        if start > 0 {
            file.seek(std::io::SeekFrom::Start(start)).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        // A large file goes as its client takes it, a piece at a time: read whole, it was held
        // in memory until the client had taken the last byte, however slowly it took them.
        if count > STATIC_WHOLE_READ_BYTES {
            if let Ok(place) = STATIC_STREAMS.try_acquire() {
                let body = StaticBody::File { file, count, place };
                return Ok(Answer::Serve { mime, etag, content_length: count, content_range, body });
            }
        }
        let mut buf = Vec::with_capacity(count.min(MAX_STATIC_FILE_BYTES) as usize);
        // The whole file is read to its end, as it is now (its length is what was read); a range
        // is read to its length, and a file that no longer holds it is not sent.
        let limit = if content_range.is_some() { count } else { MAX_STATIC_FILE_BYTES + 1 };
        file.take(limit).read_to_end(&mut buf).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        if buf.len() as u64 > MAX_STATIC_FILE_BYTES {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        if content_range.is_some() && buf.len() as u64 != count {
            return Err(StatusCode::INTERNAL_SERVER_ERROR);
        }
        let content_length = buf.len() as u64;
        Ok(Answer::Serve { mime, etag, content_length, content_range, body: StaticBody::Bytes(buf) })
    })
    .await;

    match read_res {
        Ok(Ok(Answer::NotModified { etag })) => axum::http::Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(axum::http::header::ETAG, etag)
            .header(axum::http::header::CACHE_CONTROL, "public, max-age=3600")
            .body(axum::body::Body::empty())
            .unwrap_or_else(|_| not_found_sync()),
        Ok(Ok(Answer::Unsatisfiable { len })) => range_not_satisfiable(len),
        Ok(Ok(Answer::Serve { mime, etag, content_length, content_range, body })) => {
            let mut builder = axum::http::Response::builder()
                .status(if content_range.is_some() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
                .header(axum::http::header::CONTENT_TYPE, mime)
                .header(axum::http::header::CONTENT_LENGTH, content_length)
                .header(axum::http::header::ETAG, etag)
                .header(axum::http::header::CACHE_CONTROL, "public, max-age=3600")
                .header(axum::http::header::ACCEPT_RANGES, "bytes");
            if let Some(range) = content_range {
                builder = builder.header(axum::http::header::CONTENT_RANGE, range);
            }
            let body = match body {
                StaticBody::Empty => axum::body::Body::empty(),
                StaticBody::Bytes(bytes) => axum::body::Body::from(bytes),
                StaticBody::File { file, count, place } => file_pieces(file, count, place),
            };
            builder.body(body).unwrap_or_else(|_| not_found_sync())
        }
        Ok(Err(StatusCode::FORBIDDEN)) => json_error(StatusCode::FORBIDDEN, "Forbidden.", "forbidden"),
        Ok(Err(StatusCode::PAYLOAD_TOO_LARGE)) => {
            json_error(StatusCode::PAYLOAD_TOO_LARGE, "Asset too large.", "payload_too_large")
        }
        Ok(Err(StatusCode::NOT_FOUND)) => not_found_sync(),
        _ => json_error(StatusCode::INTERNAL_SERVER_ERROR, "Asset could not be read.", "host_error"),
    }
}

/// Whether a response header (lower-cased) is one a container backend may not set: the
/// framing the host writes itself, what steers a server in front of it, the policies the
/// host sets, and what a browser keeps for the whole origin rather than for the response.
/// The PHP host withholds the same names (apps/softn-host-php/runtime/http.php).
fn container_response_header_withheld(lower: &str) -> bool {
    matches!(
        lower,
        "status"
            | "transfer-encoding"
            | "connection"
            | "content-length"
            | "upgrade"
            | "keep-alive"
            | "te"
            | "trailer"
            | "proxy-authorization"
            | "service-worker-allowed"
            | "x-content-type-options"
            | "x-frame-options"
            | "referrer-policy"
            | "strict-transport-security"
            | "clear-site-data"
            | "content-security-policy"
            | "content-security-policy-report-only"
            | "cross-origin-opener-policy"
            | "cross-origin-embedder-policy"
            | "cross-origin-resource-policy"
            | "refresh"
            // Kept by the browser for the origin, past this response and beyond this
            // backend's paths: where reports of every request to the origin are sent, another
            // server to reach it at, the hints sent with every request to it, and how its
            // documents are grouped. Where tenants share an origin these would be one
            // tenant's hold on the others' visitors.
            | "nel"
            | "report-to"
            | "reporting-endpoints"
            | "alt-svc"
            | "origin-agent-cluster"
            | "accept-ch"
            | "critical-ch"
            // With a 401 or a 407 these raise the browser's own sign-in dialog, which names
            // the host and not the app: what a visitor types into it goes to the app.
            | "www-authenticate"
            | "proxy-authenticate"
    ) || lower.starts_with("x-accel-")
        || lower.starts_with("x-litespeed-")
        || lower.starts_with("x-sendfile")
        || lower.starts_with("x-lighttpd-")
        || lower.starts_with("access-control-")
}

/// Serve a v2 container request (static frontend asset OR ZIPP-sandboxed backend route).
#[allow(clippy::too_many_arguments)]
async fn serve_container_request(
    backend: Arc<crate::container_backend::ContainerBackendRuntime>,
    api_limiter: Option<&crate::limiter::AddressLimiter>,
    info: ConnectInfo<SocketAddr>,
    proxy: TrustedProxy,
    policy: RequestPolicy,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    request: axum::extract::Request,
    multi_tenant: bool,
) -> axum::response::Response {
    const CONTAINER_DEFAULT_CSP: &str = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'";
    // When multiple tenants share one host origin, enforce sandboxing CSP so a tenant response
    // (HTML/XHTML/SVG) can never execute script in the shared host origin and attack sibling tenants.
    const MULTI_TENANT_CONTAINER_CSP: &str = "sandbox; default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";
    let container_csp = if multi_tenant {
        MULTI_TENANT_CONTAINER_CSP
    } else {
        CONTAINER_DEFAULT_CSP
    };
    let peer_is_proxy = proxy.is_proxy(info.0.ip());
    if method == axum::http::Method::OPTIONS {
        return axum::http::Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(axum::http::header::ALLOW, "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS")
            .header("x-content-type-options", "nosniff")
            .body(axum::body::Body::empty())
            .unwrap_or_else(|_| not_found_sync());
    }
    let method_str = method.as_str().to_owned();
    let req_path = uri.path().to_owned();
    let query = uri.query().unwrap_or("").to_owned();
    let https = request_scheme(&headers, peer_is_proxy) == Some("https");
    let host_hdr = if peer_is_proxy {
        rightmost_forwarded_header(&headers, "x-forwarded-host")
    } else {
        None
    }
    .or_else(|| headers.get(axum::http::header::HOST).and_then(|v| v.to_str().ok()))
    .unwrap_or("localhost")
    .to_owned();
    let mut lower_headers: HashMap<String, String> = HashMap::new();
    for (k, v) in &headers {
        let name = k.as_str();
        if name.eq_ignore_ascii_case("proxy-authorization")
            || (multi_tenant && name.eq_ignore_ascii_case("cookie"))
        {
            continue;
        }
        if let Ok(vs) = v.to_str() {
            let lk = name.to_ascii_lowercase();
            let sep = if lk == "cookie" { "; " } else { ", " };
            lower_headers
                .entry(lk)
                .and_modify(|existing| {
                    existing.push_str(sep);
                    existing.push_str(vs);
                })
                .or_insert_with(|| vs.to_owned());
        }
    }

    let (effective_path, effective_query) =
        match backend.resolve_ingress(&method_str, &req_path, &query, &host_hdr, https, &lower_headers) {
            crate::container_backend::StaticOrBackend::Static {
                mime,
                bytes,
                etag,
                immutable,
            } => {
                let cache_control = if immutable {
                    "public, max-age=31536000, immutable"
                } else {
                    "no-cache"
                };
                if if_none_match_matches(&headers, &etag) {
                    return axum::http::Response::builder()
                        .status(StatusCode::NOT_MODIFIED)
                        .header(axum::http::header::ETAG, etag)
                        .header(axum::http::header::CACHE_CONTROL, cache_control)
                        .header("x-content-type-options", "nosniff")
                        .header("x-frame-options", if multi_tenant { "DENY" } else { "SAMEORIGIN" })
                        .header("referrer-policy", "no-referrer")
                        .header(axum::http::header::CONTENT_SECURITY_POLICY, container_csp)
                        .body(axum::body::Body::empty())
                        .unwrap_or_else(|_| not_found_sync());
                }
                // A player asks for a file in pieces, and Safari plays no video whose server
                // sends the whole file to every range (the PHP host's Apache answers them).
                let total = bytes.len() as u64;
                let (status, bytes, content_range) = match range_asked(&headers, total, &etag) {
                    RangeAsked::Whole => (StatusCode::OK, bytes, None),
                    RangeAsked::Part { start, end } => (
                        StatusCode::PARTIAL_CONTENT,
                        bytes.slice(start as usize..=end as usize),
                        Some(format!("bytes {start}-{end}/{total}")),
                    ),
                    RangeAsked::Unsatisfiable => return range_not_satisfiable(total),
                };
                let mut builder = axum::http::Response::builder()
                    .status(status)
                    .header(axum::http::header::CONTENT_TYPE, mime)
                    .header(axum::http::header::CONTENT_LENGTH, bytes.len())
                    .header(axum::http::header::ETAG, etag)
                    .header(axum::http::header::CACHE_CONTROL, cache_control)
                    .header(axum::http::header::ACCEPT_RANGES, "bytes")
                    .header("x-content-type-options", "nosniff")
                    .header("x-frame-options", if multi_tenant { "DENY" } else { "SAMEORIGIN" })
                    .header("referrer-policy", "no-referrer")
                    .header(axum::http::header::CONTENT_SECURITY_POLICY, container_csp);
                if let Some(range) = content_range {
                    builder = builder.header(axum::http::header::CONTENT_RANGE, range);
                }
                return if method == axum::http::Method::HEAD {
                    builder.body(axum::body::Body::empty()).unwrap_or_else(|_| not_found_sync())
                } else {
                    builder.body(axum::body::Body::from(bytes)).unwrap_or_else(|_| not_found_sync())
                };
            }
            crate::container_backend::StaticOrBackend::NotFound => return not_found_sync(),
            crate::container_backend::StaticOrBackend::Deny(403) => {
                return json_error(StatusCode::FORBIDDEN, "Forbidden.", "forbidden");
            }
            crate::container_backend::StaticOrBackend::Deny(400) => {
                return json_error(StatusCode::BAD_REQUEST, "Bad request.", "invalid_request");
            }
            crate::container_backend::StaticOrBackend::Deny(405) => {
                return axum::http::Response::builder()
                    .status(StatusCode::METHOD_NOT_ALLOWED)
                    .header(axum::http::header::ALLOW, "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS")
                    .header(axum::http::header::CONTENT_TYPE, "application/json; charset=utf-8")
                    .header("x-content-type-options", "nosniff")
                    .body(axum::body::Body::from(
                        r#"{"error":"Method not allowed.","code":"method_not_allowed"}"#,
                    ))
                    .unwrap_or_else(|_| not_found_sync());
            }
            crate::container_backend::StaticOrBackend::Deny(code) => {
                return json_error(
                    StatusCode::from_u16(code).unwrap_or(StatusCode::NOT_FOUND),
                    "Not found.",
                    "not_found",
                );
            }
            crate::container_backend::StaticOrBackend::Redirect(code, loc) => {
                if loc.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0) {
                    return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid redirect.", "host_error");
                }
                let status = StatusCode::from_u16(code)
                    .ok()
                    .filter(|s| s.is_redirection())
                    .unwrap_or(StatusCode::FOUND);
                return match axum::http::HeaderValue::from_str(&loc) {
                    Ok(val) => axum::http::Response::builder()
                        .status(status)
                        .header(axum::http::header::LOCATION, val)
                        .header("x-frame-options", if multi_tenant { "DENY" } else { "SAMEORIGIN" })
                        .header("referrer-policy", "no-referrer")
                        .body(axum::body::Body::empty())
                        .unwrap_or_else(|_| json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid redirect.", "host_error")),
                    Err(_) => json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid redirect.", "host_error"),
                };
            }
            crate::container_backend::StaticOrBackend::Backend { path, query } => (path, query),
        };

    if let Some(rejection) = check_origin(&policy, &headers, peer_is_proxy) {
        return rejection;
    }
    if headers.get(axum::http::header::ORIGIN).is_none()
        && matches!(
            method,
            axum::http::Method::POST
                | axum::http::Method::PUT
                | axum::http::Method::PATCH
                | axum::http::Method::DELETE
        )
        && headers
            .get("sec-fetch-site")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.eq_ignore_ascii_case("cross-site"))
    {
        return json_error(StatusCode::FORBIDDEN, "Cross-site request refused.", "origin_not_allowed");
    }
    let client_ip = extract_client_ip(&headers, info.0.ip(), &proxy);
    if let Some(rejection) = check_rate(api_limiter, client_ip) {
        return rejection;
    }

    let body = match axum::body::Bytes::from_request(request, &()).await {
        Ok(b) => b.to_vec(),
        Err(rejection) => return body_rejection(rejection),
    };

    let req_headers: Vec<(String, String)> = headers
        .iter()
        .filter(|(k, _)| {
            let name = k.as_str();
            !name.eq_ignore_ascii_case("proxy-authorization")
                && !(multi_tenant && name.eq_ignore_ascii_case("cookie"))
        })
        .filter_map(|(k, v)| v.to_str().ok().map(|vs| (k.as_str().to_owned(), vs.to_owned())))
        .collect();

    // A PHP script is handed the request as it was asked (decoded, as the rules read it) and
    // follows the bundle's `.htaccess` itself, as the PHP host and the browser's container do,
    // so that its `REQUEST_URI` is the address asked for and `QUERY_STRING` the rewritten query.
    // Handed the rewritten path, a front controller (`RewriteRule ^ index.php`) read
    // `/index.php` for every page. The rules come to the same answer the second time.
    let (effective_path, effective_query, htaccess_evaluated) =
        match (backend.runtime_kind, crate::container_backend::decode_http_path(&req_path)) {
            (crate::container_backend::BackendRuntimeKind::Php, Ok(asked)) => (asked, query, false),
            _ => (effective_path, effective_query, true),
        };

    let resp = backend
        .dispatch(crate::container_backend::ContainerHttpRequest {
            method: method_str,
            path: effective_path,
            query: effective_query,
            headers: req_headers,
            body,
            client_ip: client_ip.to_string(),
            host: host_hdr,
            https,
            htaccess_evaluated,
        })
        .await;

    let status = if (200..600).contains(&resp.status) {
        StatusCode::from_u16(resp.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR)
    } else {
        StatusCode::INTERNAL_SERVER_ERROR
    };
    let mut builder = axum::http::Response::builder().status(status);
    let mut has_cache_control = false;
    let mut has_content_type = false;
    for (k, mut v) in resp.headers {
        let lower = k.to_ascii_lowercase();
        if container_response_header_withheld(&lower) {
            continue;
        }
        if lower == "location" {
            if status != StatusCode::CREATED && !status.is_redirection() {
                continue;
            }
            // Strip ASCII control characters (including HTAB `\t`, CR, LF) before checking redirect
            // targets, matching WHATWG URL parsing so `java\tscript:` or `/\t/evil` cannot bypass.
            let stripped: String = v.chars().filter(|c| !c.is_control()).collect();
            let trimmed = stripped.trim_start();
            let low = trimmed.to_ascii_lowercase();
            if trimmed.is_empty()
                || v.chars().any(|c| c.is_control())
                || trimmed.starts_with("//")
                || trimmed.starts_with("/\\")
                || trimmed.starts_with('\\')
                || low.starts_with("javascript:")
                || low.starts_with("data:")
                || low.starts_with("vbscript:")
            {
                continue;
            }
        }
        if lower == "set-cookie" {
            if multi_tenant || v.len() > 4096 {
                continue;
            }
            let mut parts = v.split(';');
            let first = parts.next().unwrap_or("").trim();
            let Some((raw_name, _)) = first.split_once('=') else {
                continue;
            };
            let cookie_name = raw_name.trim();
            if cookie_name.is_empty()
                || !cookie_name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
            {
                continue;
            }
            let mut has_domain = false;
            let mut has_samesite = false;
            let mut samesite_none = false;
            let mut has_secure = false;
            let mut has_root_path = false;
            let mut path_count = 0usize;
            for part in parts {
                let trimmed_part = part.trim();
                if trimmed_part.is_empty() {
                    continue;
                }
                let (attr_name, attr_val) = trimmed_part
                    .split_once('=')
                    .map(|(n, val)| (n.trim(), val.trim()))
                    .unwrap_or((trimmed_part, ""));
                if attr_name.eq_ignore_ascii_case("domain") {
                    has_domain = true;
                    break;
                }
                if attr_name.eq_ignore_ascii_case("secure") {
                    has_secure = true;
                }
                if attr_name.eq_ignore_ascii_case("path") {
                    path_count += 1;
                    has_root_path = attr_val == "/";
                }
                if attr_name.eq_ignore_ascii_case("samesite") {
                    has_samesite = true;
                    if attr_val.eq_ignore_ascii_case("none") {
                        samesite_none = true;
                    }
                }
            }
            if has_domain {
                continue;
            }
            let lower_name = cookie_name.to_ascii_lowercase();
            if lower_name.starts_with("__host-") && (!has_secure || !https || !has_root_path || path_count != 1) {
                continue;
            }
            if lower_name.starts_with("__secure-") && (!has_secure || !https) {
                continue;
            }
            if samesite_none && !has_secure {
                continue;
            }
            if !has_samesite {
                v.push_str("; SameSite=Lax");
            }
        }
        if lower == "content-type" {
            if has_content_type {
                continue;
            }
            has_content_type = true;
            if multi_tenant {
                let media_type = v.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
                let is_js_mime = matches!(
                    media_type.as_str(),
                    "text/javascript"
                        | "application/javascript"
                        | "text/ecmascript"
                        | "application/ecmascript"
                        | "text/x-javascript"
                        | "application/x-javascript"
                        | "text/x-ecmascript"
                        | "application/x-ecmascript"
                        | "text/javascript1.0"
                        | "text/javascript1.1"
                        | "text/javascript1.2"
                        | "text/javascript1.3"
                        | "text/javascript1.4"
                        | "text/javascript1.5"
                        | "text/jscript"
                        | "text/livescript"
                );
                if is_js_mime {
                    v = "text/plain; charset=utf-8".to_owned();
                }
            }
        }
        if lower == "cache-control" {
            if has_cache_control {
                continue;
            }
            has_cache_control = true;
        }
        if let (Ok(name), Ok(val)) = (
            axum::http::header::HeaderName::from_bytes(k.as_bytes()),
            axum::http::header::HeaderValue::from_str(&v),
        ) {
            builder = builder.header(name, val);
        }
    }
    if !has_cache_control {
        builder = builder.header(axum::http::header::CACHE_CONTROL, "no-store");
    }
    builder = builder
        .header("x-content-type-options", "nosniff")
        .header("x-frame-options", if multi_tenant { "DENY" } else { "SAMEORIGIN" })
        .header("referrer-policy", "no-referrer")
        .header(axum::http::header::CONTENT_SECURITY_POLICY, container_csp);
    let out_body = if method == axum::http::Method::HEAD || status == StatusCode::NO_CONTENT || status == StatusCode::NOT_MODIFIED {
        axum::body::Body::empty()
    } else {
        axum::body::Body::from(resp.body)
    };
    builder
        .body(out_body)
        .unwrap_or_else(|_| json_error(StatusCode::INTERNAL_SERVER_ERROR, "Invalid backend response.", "host_error"))
}

fn not_found_sync() -> axum::response::Response {
    json_error(StatusCode::NOT_FOUND, "Endpoint not found.", "not_found")
}

async fn container_fallback_single(
    State(ctx): State<Arc<AppContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    request: axum::extract::Request,
) -> axum::response::Response {
    let Some(backend) = ctx.container_backend.clone() else {
        return not_found_sync();
    };
    serve_container_request(
        backend,
        ctx.api_limiter.as_deref(),
        info,
        proxy,
        policy,
        method,
        uri,
        headers,
        request,
        false,
    )
    .await
}

async fn container_fallback_tenant(
    State(tenant): State<Arc<TenantContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    request: axum::extract::Request,
) -> axum::response::Response {
    let Some(backend) = tenant.container_backend.clone() else {
        return not_found_sync();
    };
    serve_container_request(
        backend,
        tenant.api_limiter.as_deref(),
        info,
        proxy,
        policy,
        method,
        uri,
        headers,
        request,
        true,
    )
    .await
}

async fn container_root_tenant(
    State(tenant): State<Arc<TenantContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    request: axum::extract::Request,
) -> axum::response::Response {
    let Some(backend) = tenant.container_backend.clone() else {
        return not_found_sync();
    };
    let root_uri = match uri.query() {
        Some(q) => format!("/?{q}").parse::<axum::http::Uri>().unwrap_or_else(|_| axum::http::Uri::from_static("/")),
        None => axum::http::Uri::from_static("/"),
    };
    serve_container_request(
        backend,
        tenant.api_limiter.as_deref(),
        info,
        proxy,
        policy,
        method,
        root_uri,
        headers,
        request,
        true,
    )
    .await
}

/// A body the host would not read: over the size limit (413), too slow
/// (408), or broken off.
fn body_rejection(rejection: BytesRejection) -> axum::response::Response {
    let status = rejection.status();
    if status == StatusCode::PAYLOAD_TOO_LARGE {
        return json_error(status, "Request too large.", "payload_too_large");
    }
    let text = rejection.body_text();
    if text.to_ascii_lowercase().contains("timed out") || text.to_ascii_lowercase().contains("timeout") {
        return json_error(StatusCode::REQUEST_TIMEOUT, "The request body took too long to arrive.", "request_timeout");
    }
    json_error(StatusCode::BAD_REQUEST, "The request body could not be read.", "invalid_request")
}

// ── Shared helpers ──

fn normalize_route_path(path: &str) -> String {
    let path = if !path.starts_with('/') {
        format!("/{}", path)
    } else {
        path.to_string()
    };
    if path.len() > 1 && path.ends_with('/') {
        tracing::warn!("Route path '{}' has trailing slash — stripped", path);
        path[..path.len() - 1].to_string()
    } else {
        path
    }
}

fn validate_route_path(path: &str) -> Option<&'static str> {
    if path == "/health" || path == "/manifest.json" || path == "/sync" || path == "/sync/ticket" {
        return Some("conflicts with built-in route");
    }
    if ALLOWED_STATIC_DIRS.iter().any(|dir| {
        path == format!("/{}", dir) || path.starts_with(&format!("/{}/", dir))
    }) {
        return Some("conflicts with static directory mount");
    }
    if path.contains('*') || path.contains(':') || path.contains('{') || path.contains('}') {
        return Some("wildcards and path params are not allowed");
    }
    None
}

fn add_method_route<H, T>(router: Router<Arc<AppContext>>, method: &str, path: &str, handler: H) -> Router<Arc<AppContext>>
where
    H: axum::handler::Handler<T, Arc<AppContext>> + Clone + Send + 'static,
    T: 'static,
{
    match method {
        "GET" => router.route(path, get(handler)),
        "POST" => router.route(path, axum::routing::post(handler)),
        "PUT" => router.route(path, axum::routing::put(handler)),
        "DELETE" => router.route(path, axum::routing::delete(handler)),
        "PATCH" => router.route(path, axum::routing::patch(handler)),
        "OPTIONS" => router.route(path, axum::routing::options(handler)),
        "HEAD" => router.route(path, axum::routing::head(handler)),
        _ => {
            tracing::warn!("Unsupported method: {}", method);
            router
        }
    }
}

fn add_method_route_tenant<H, T>(router: Router<Arc<TenantContext>>, method: &str, path: &str, handler: H) -> Router<Arc<TenantContext>>
where
    H: axum::handler::Handler<T, Arc<TenantContext>> + Clone + Send + 'static,
    T: 'static,
{
    match method {
        "GET" => router.route(path, get(handler)),
        "POST" => router.route(path, axum::routing::post(handler)),
        "PUT" => router.route(path, axum::routing::put(handler)),
        "DELETE" => router.route(path, axum::routing::delete(handler)),
        "PATCH" => router.route(path, axum::routing::patch(handler)),
        "OPTIONS" => router.route(path, axum::routing::options(handler)),
        "HEAD" => router.route(path, axum::routing::head(handler)),
        _ => {
            tracing::warn!("Unsupported method: {}", method);
            router
        }
    }
}

/// Response headers a cross-origin page may read: a polled route's.
const POLL_HEADERS: [axum::http::HeaderName; 2] = [
    axum::http::header::ETAG,
    axum::http::HeaderName::from_static("x-softn-poll-interval"),
];

/// What a browser is told about a page on another origin, decided by the
/// policy that decides whether that page's request is served at all.
///
/// The two used to be worked out apart. The request check compared a listed
/// origin trimmed and in lower case; this layer compared the manifest's bytes
/// with the header's. An entry written `https://App.example/` therefore let
/// the page's request run its handler and commit, and sent the answer back
/// without `Access-Control-Allow-Origin`: the browser reported a failure for a
/// request that had worked, and a page that retried wrote twice.
///
/// A preflight is answered with the header names it asked for, as the PHP
/// host answers it (`softn_preflight_headers`). The answer used to be `*`,
/// which the Fetch standard does not let stand for `Authorization`: the
/// header an app's session travels in, and the one the client sends to
/// `/sync/ticket` with the host's token.
fn build_cors(policy: &RequestPolicy) -> CorsLayer {
    let open = CorsLayer::new()
        .allow_methods(Any)
        .allow_headers(AllowHeaders::mirror_request())
        .expose_headers(POLL_HEADERS);
    if policy.any_origin {
        tracing::warn!("Dev mode: CORS open to all origins");
        open.allow_origin(Any)
    } else if policy.allowed_origins.is_empty() {
        CorsLayer::new()
    } else {
        tracing::info!("CORS restricted to {} origin(s)", policy.allowed_origins.len());
        let policy = policy.clone();
        open.allow_origin(AllowOrigin::predicate(move |origin, _request| {
            origin.to_str().is_ok_and(|origin| policy.origin_listed(origin))
        }))
    }
}

// ── Single-tenant handlers ──

async fn health(State(ctx): State<Arc<AppContext>>) -> (StatusCode, Json<serde_json::Value>) {
    worker_health(serde_json::json!({}), ctx.runtime.iter())
}

/// The health check's answer: `answer`, and how many script workers there are to take a call
/// of how many there should be. 503 when no app here that has a script has a worker left,
/// which a restart may mend; one app of several without is said and is not that.
fn worker_health<'a>(
    mut answer: serde_json::Value,
    runtimes: impl Iterator<Item = &'a Arc<crate::runtime::ServerRuntime>>,
) -> (StatusCode, Json<serde_json::Value>) {
    let (mut live, mut of, mut apps, mut without) = (0, 0, 0, 0);
    for runtime in runtimes {
        let serving = runtime.live_workers();
        live += serving;
        of += runtime.worker_count();
        apps += 1;
        without += usize::from(serving == 0);
    }
    let down = apps > 0 && without == apps;
    answer["status"] = match (down, without) {
        (true, _) => "no script workers",
        (false, 0) => "ok",
        _ => "degraded",
    }.into();
    if apps > 0 {
        answer["workers"] = serde_json::json!({ "live": live, "of": of });
    }
    if without > 0 && !down {
        answer["withoutWorkers"] = without.into();
    }
    (if down { StatusCode::SERVICE_UNAVAILABLE } else { StatusCode::OK }, Json(answer))
}

async fn serve_manifest(State(ctx): State<Arc<AppContext>>) -> Json<serde_json::Value> {
    Json(bundle::client_manifest(&ctx.manifest))
}

/// Max incoming WebSocket message size (4MB): a larger one closes the
/// socket with 1009 (ws.rs). The client holds the messages it takes to the
/// same size (`sync-protocol.json` `maxMessageBytes`).
pub(crate) const MAX_WS_MESSAGE_SIZE: usize = 4 * 1024 * 1024;

// ── Who may reach the host, by which name, from which page ──

/// Which names this host answers to and which pages may use it.
///
/// **Host.** DNS rebinding points a name the attacker owns at this host (a
/// developer's loopback port, a LAN address); a page at
/// `http://evil.example:3000` then reaches it with `Host: evil.example:3000`
/// and `Origin: http://evil.example:3000`, which agree with each other, so an
/// Origin check alone waves it through to the database. A request is served
/// only when its `Host` is an address literal, `localhost` (or a
/// `*.localhost` name, which browsers resolve to loopback themselves), a name
/// from `--allowed-hosts`, or the host of an `allowedOrigins` entry, or when
/// it came through a trusted proxy (`--trusted-proxy`), which answers for the
/// names it forwards.
///
/// **Origin.** A browser sends `Origin` on a WebSocket handshake and on
/// every cross-origin request (and same-origin POSTs). The page's own origin
/// is allowed, as are `config.server.allowedOrigins` (the list CORS uses);
/// `--dev` with no list allows any origin, as its CORS does. Neither CORS nor
/// the socket stops a foreign page's request from running — CORS only hides
/// the answer — so a foreign `Origin` is refused before a handler runs, as the
/// PHP host does.
#[derive(Clone, Debug, Default)]
pub struct RequestPolicy {
    allowed_origins: Vec<String>,
    any_origin: bool,
    /// Lower-case host names, no port.
    allowed_hosts: Vec<String>,
}

impl RequestPolicy {
    pub fn from_manifest(manifest: &crate::bundle::ServerManifest, options: &ServeOptions) -> Self {
        let allowed_origins: Vec<String> = manifest.config.as_ref()
            .and_then(|c| c.get("server"))
            .and_then(|s| s.get("allowedOrigins"))
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter()
                .filter_map(|v| v.as_str())
                .map(|o| o.trim().trim_end_matches('/').to_ascii_lowercase())
                .filter(|o| !o.is_empty())
                .collect())
            .unwrap_or_default();
        let mut allowed_hosts = options.allowed_hosts.clone();
        for origin in &allowed_origins {
            if let Some((_, authority)) = origin.split_once("://") {
                let name = host_name(authority);
                if !name.is_empty() && !allowed_hosts.contains(&name) {
                    allowed_hosts.push(name);
                }
            }
        }
        let any_origin = options.dev_mode && allowed_origins.is_empty();
        Self { allowed_origins, any_origin, allowed_hosts }
    }

    /// Whether a `Host` value names this host (see the type's comment).
    fn host_allowed(&self, host: &str) -> bool {
        let name = host_name(host);
        name.parse::<std::net::IpAddr>().is_ok()
            || name == "localhost"
            || name.ends_with(".localhost")
            || self.allowed_hosts.contains(&name)
    }

    /// Whether `origin` is a page of another site the app lets in: one of
    /// `allowedOrigins`, compared trimmed and in lower case as the list was
    /// read, or any origin under `--dev` with no list. The CORS answer asks
    /// this same question (`build_cors`), so a page this lets through is one
    /// its browser is told to accept.
    fn origin_listed(&self, origin: &str) -> bool {
        self.any_origin || self.allowed_origins.contains(&origin.trim().trim_end_matches('/').to_ascii_lowercase())
    }

    /// Whether a request carrying `origin` may proceed. `hosts` are the names
    /// this request was addressed to (its `Host`, and a trusted proxy's
    /// `X-Forwarded-Host`): an origin naming one of them is the host's own
    /// page. The guard has already held `Host` to [`Self::host_allowed`].
    #[cfg(test)]
    fn origin_allowed(&self, origin: &str, hosts: &[&str]) -> bool {
        self.origin_allowed_for_scheme(origin, hosts, None)
    }

    fn origin_allowed_for_scheme(&self, origin: &str, hosts: &[&str], expected_scheme: Option<&str>) -> bool {
        if self.origin_listed(origin) {
            return true;
        }
        let origin = origin.trim().trim_end_matches('/').to_ascii_lowercase();
        let Some((scheme, authority)) = origin.split_once("://") else { return false };
        if (scheme != "http" && scheme != "https") || authority.is_empty() || authority.contains('/') {
            return false;
        }
        if let Some(exp) = expected_scheme {
            if scheme != exp {
                return false;
            }
        }
        let own = without_default_port(authority, scheme);
        hosts.iter().any(|h| without_default_port(&h.trim().to_ascii_lowercase(), scheme) == own)
    }

    /// The startup line naming who may reach the host by name.
    fn announce_hosts(&self, tenant: Option<&str>, proxy: &TrustedProxy) {
        let label = tenant.map(|t| format!(" for tenant '{}'", t)).unwrap_or_default();
        if matches!(proxy, TrustedProxy::Anyone) {
            tracing::info!("Host names{}: every peer is a trusted proxy, which answers for the names it forwards", label);
        } else {
            tracing::info!(
                "Host names{}: address literals, localhost and {:?}; any other name is refused (403) unless it comes through --trusted-proxy or is listed with --allowed-hosts",
                label, self.allowed_hosts
            );
        }
    }

    /// The startup line: who may connect, and the warning when nothing but
    /// the Origin check stands between a client and the database.
    fn announce_sync(&self, tenant: Option<&str>, sync: &crate::sync::SyncManager) {
        let label = tenant.map(|t| format!(" for tenant '{}'", t)).unwrap_or_default();
        if self.any_origin {
            tracing::warn!("Sync{}: --dev with no allowedOrigins — any web page may open /sync", label);
        } else {
            tracing::info!("Sync{}: /sync accepts its own origin and {} listed origin(s)", label, self.allowed_origins.len());
        }
        tracing::info!(
            "Sync{}: at most {} socket(s) per visitor (an address, or an IPv6 /64; config.server.maxSyncConnectionsPerVisitor)",
            label, sync.max_connections_per_visitor()
        );
        if !sync.has_auth() {
            tracing::warn!(
                "Sync{} is enabled with no token: any page that passes the Origin check, and any non-browser client with a ticket from /sync/ticket, can read and write this app's database. Set a sync token (config.server.token, or SOFTN_SYNC_TOKEN), or turn sync off with server.sync.enabled: false in the manifest.",
                label
            );
        } else if !sync.has_sync_token() {
            tracing::warn!(
                "Sync{} is guarded by the operator token alone, which no browser is given: the app's pages cannot sync. Set a sync token of its own for them (config.server.token, or SOFTN_SYNC_TOKEN); browsers no longer send config.server.auth_token.",
                label
            );
        }
    }
}

fn without_default_port<'a>(authority: &'a str, scheme: &str) -> &'a str {
    let default = if scheme == "https" { ":443" } else { ":80" };
    authority.strip_suffix(default).unwrap_or(authority)
}

/// Extract the rightmost non-empty comma-separated value across ALL occurrences of a forwarded
/// header (`X-Forwarded-Host`, `X-Forwarded-Proto`), matching how `X-Forwarded-For` treats
/// multiple proxy-appended header lines so a client-supplied first line cannot shadow the proxy.
fn rightmost_forwarded_header<'a>(headers: &'a axum::http::HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(name)
        .iter()
        .flat_map(|v| v.to_str().unwrap_or("").split(','))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .next_back()
}

/// The names a request was addressed to: its `Host` (or, lacking one, the
/// URI's authority), and a trusted proxy's rightmost `X-Forwarded-Host`.
fn request_hosts<'a>(headers: &'a axum::http::HeaderMap, uri: Option<&'a axum::http::Uri>, behind_trusted_proxy: bool) -> Vec<&'a str> {
    let mut hosts: Vec<&str> = headers.get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .or_else(|| uri.and_then(|u| u.authority()).map(|a| a.as_str()))
        .into_iter()
        .collect();
    if behind_trusted_proxy {
        if let Some(forwarded) = rightmost_forwarded_header(headers, "x-forwarded-host") {
            hosts.push(forwarded);
        }
    }
    hosts
}

/// State for [`guard_host`].
#[derive(Clone)]
struct HostGuard {
    policy: RequestPolicy,
    proxy: TrustedProxy,
    /// `/health` answers any name, so a probe may use whichever it likes.
    exempt_health: bool,
}

/// Refuse a request addressed to a name this host does not answer to (DNS
/// rebinding; see [`RequestPolicy`]).
async fn guard_host(
    State(guard): State<HostGuard>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    if (guard.exempt_health && request.uri().path() == "/health") || guard.proxy.is_proxy(peer.ip()) {
        return next.run(request).await;
    }
    let host = request.headers().get(axum::http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .or_else(|| request.uri().authority().map(|a| a.as_str()));
    match host {
        Some(host) if guard.policy.host_allowed(host) => next.run(request).await,
        Some(host) => {
            tracing::debug!(host = %host_name(host), "Refused a request addressed to a name this host does not answer to");
            json_error(
                StatusCode::FORBIDDEN,
                "This host does not answer to that name. The operator can list it with --allowed-hosts.",
                "host_not_allowed",
            )
        }
        None => {
            // Fail closed when Host is missing or non-ASCII (e.g. non-UTF-8 Host header).
            if request.headers().contains_key(axum::http::header::HOST)
                || request.version() >= axum::http::Version::HTTP_11
            {
                json_error(
                    StatusCode::BAD_REQUEST,
                    "A valid Host header is required.",
                    "invalid_host",
                )
            } else {
                next.run(request).await
            }
        }
    }
}

/// The scheme of the address a visitor used, where a trusted proxy says it. None where nobody
/// does: this host speaks plain HTTP, but a proxy in front of it may end TLS and forward `Host`
/// alone, so a page's own `https://` origin must not be refused for the scheme.
fn request_scheme(headers: &axum::http::HeaderMap, behind_trusted_proxy: bool) -> Option<&'static str> {
    if behind_trusted_proxy {
        if let Some(last) = rightmost_forwarded_header(headers, "x-forwarded-proto") {
            return Some(if last.eq_ignore_ascii_case("http") { "http" } else { "https" });
        }
        // Behind a trusted proxy forwarding a public hostname via X-Forwarded-Host without
        // X-Forwarded-Proto, require HTTPS so a plain HTTP origin cannot downgrade TLS.
        if headers.contains_key("x-forwarded-host") {
            return Some("https");
        }
    }
    None
}

/// Refuse a request from a page the policy does not allow, before any
/// handler runs. `None` lets it through.
fn check_origin(policy: &RequestPolicy, headers: &axum::http::HeaderMap, behind_trusted_proxy: bool) -> Option<axum::response::Response> {
    let origin = headers.get(axum::http::header::ORIGIN)?;
    let expected_scheme = request_scheme(headers, behind_trusted_proxy);
    let allowed = origin.to_str().is_ok_and(|origin| {
        policy.origin_allowed_for_scheme(origin, &request_hosts(headers, None, behind_trusted_proxy), expected_scheme)
    });
    (!allowed).then(|| json_error(StatusCode::FORBIDDEN, "Origin not allowed.", "origin_not_allowed"))
}

/// Decide a `/sync` handshake before it is upgraded, and name the client.
///
/// A browser's handshake carries `Origin`, which must pass the policy above
/// whatever credential comes with it. A handshake with no `Origin` is not a
/// browser's and must present a credential: a ticket from `/sync/ticket`, or
/// the host's token as `?token=` (kept for existing scripts; a browser should
/// use the ticket, which keeps the long-lived token out of URLs and logs).
/// With a token configured every handshake needs one or the other, as before.
fn authorize_sync_upgrade(
    sync: &crate::sync::SyncManager,
    params: &HashMap<String, String>,
    headers: &axum::http::HeaderMap,
    policy: &RequestPolicy,
    behind_trusted_proxy: bool,
) -> Result<String, (StatusCode, &'static str)> {
    let origin = match headers.get(axum::http::header::ORIGIN) {
        None => None,
        Some(v) => Some(v.to_str().map_err(|_| (StatusCode::FORBIDDEN, "Origin not allowed"))?),
    };
    if let Some(origin) = origin {
        let expected_scheme = request_scheme(headers, behind_trusted_proxy);
        if !policy.origin_allowed_for_scheme(origin, &request_hosts(headers, None, behind_trusted_proxy), expected_scheme) {
            return Err((StatusCode::FORBIDDEN, "Origin not allowed"));
        }
    }
    if let Some(ticket) = params.get("ticket") {
        return sync.redeem_ticket(ticket).map_err(|_| (StatusCode::UNAUTHORIZED, "Authentication failed"));
    }
    let token = params.get("token").map(String::as_str);
    if origin.is_none() && (token.is_none() || !sync.has_auth()) {
        return Err((StatusCode::UNAUTHORIZED, "A client that sends no Origin must present a ticket from /sync/ticket"));
    }
    sync.handle_auth(token)
        .map_err(|_| (StatusCode::UNAUTHORIZED, "Authentication failed"))
}

/// The span every request is traced under: method and path, never the query.
/// `/sync?token=…` is how a script may still authenticate, and the default
/// span wrote the whole URI, token included, into the debug log.
fn request_span<B>(request: &axum::http::Request<B>) -> tracing::Span {
    tracing::debug_span!("request", method = %request.method(), uri = %redacted_uri(request.uri()))
}

/// A URI as it may be logged: the path, and `?<redacted>` in place of any query.
fn redacted_uri(uri: &axum::http::Uri) -> String {
    match uri.query() {
        Some(_) => format!("{}?<redacted>", uri.path()),
        None => uri.path().to_string(),
    }
}

// ── /sync/ticket and /sync, shared by both routers ──

/// `POST /sync/ticket`: trade the token (if the host has one) for a
/// short-lived, single-use ticket.
fn ticket_response(
    sync: &crate::sync::SyncManager,
    policy: &RequestPolicy,
    peer: SocketAddr,
    proxy: &TrustedProxy,
    headers: &axum::http::HeaderMap,
) -> axum::response::Response {
    let behind_proxy = proxy.is_proxy(peer.ip());
    if let Some(rejection) = check_origin(policy, headers, behind_proxy) {
        return rejection;
    }
    let client_ip = extract_client_ip(headers, peer.ip(), proxy);
    let token = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    match sync.issue_ticket(token, client_ip) {
        Ok(ticket) => api_headers(Json(serde_json::json!({ "ticket": ticket })).into_response()),
        Err(crate::sync::TicketError::Unauthorized) => {
            json_error(StatusCode::UNAUTHORIZED, "Authentication failed", "unauthorized")
        }
        Err(crate::sync::TicketError::RateLimited(wait)) => {
            let mut response = json_error(StatusCode::TOO_MANY_REQUESTS, "Too many ticket requests; retry later.", "rate_limited");
            response.headers_mut().insert(axum::http::header::RETRY_AFTER, wait.as_secs().max(1).into());
            response
        }
        Err(crate::sync::TicketError::Busy) => {
            let mut response = json_error(StatusCode::SERVICE_UNAVAILABLE, "The sync host is busy; retry shortly.", "server_busy");
            response.headers_mut().insert(axum::http::header::RETRY_AFTER, 5u64.into());
            response
        }
    }
}

async fn issue_ticket(
    State(ctx): State<Arc<AppContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    headers: axum::http::HeaderMap,
) -> axum::response::Response {
    ticket_response(&ctx.sync_manager, &policy, info.0, &proxy, &headers)
}

/// A connection's place under the server's connections limit
/// (`serve_router_with`), handed to each of its requests, with the places
/// sync sockets may hold (`ServeLimits::sync_sockets`).
#[derive(Clone)]
pub(crate) struct ConnectionPlace {
    _place: Arc<tokio::sync::OwnedSemaphorePermit>,
    _visitor: Option<Arc<VisitorConnGuard>>,
    sockets: Arc<tokio::sync::Semaphore>,
}

/// `GET /sync`: authorize the handshake, claim a connection slot, upgrade.
/// The upgraded socket keeps the connection's place until it closes.
#[allow(clippy::too_many_arguments)]
fn upgrade_response(
    ws: WebSocketUpgrade,
    place: Option<ConnectionPlace>,
    sync: Arc<crate::sync::SyncManager>,
    shutdown_rx: tokio::sync::watch::Receiver<bool>,
    peer: SocketAddr,
    params: &HashMap<String, String>,
    headers: &axum::http::HeaderMap,
    conn_tx: tokio::sync::mpsc::Sender<()>,
    proxy: &TrustedProxy,
    policy: &RequestPolicy,
) -> axum::response::Response {
    // Counted against the visitor the rate limits name: the socket peer, or
    // the client a trusted proxy forwards for, an IPv6 /64 counting as one.
    let client_ip = extract_client_ip(headers, peer.ip(), proxy);
    let rate_limited = |wait: std::time::Duration| {
        let mut response = json_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many sync authentication attempts; retry later.",
            "rate_limited",
        );
        response.headers_mut().insert(axum::http::header::RETRY_AFTER, wait.as_secs().max(1).into());
        response
    };
    // A ticket was spent from the visitor's allowance when it was issued, and redeeming it is
    // not charged again: charged twice, a connection cost two, and a visitor had half the
    // reconnects the ticket burst names (the eleventh tab of one address was told to wait).
    // A ticket that is no ticket is charged, so guessing at them is still held to the allowance.
    let presents_ticket = params.contains_key("ticket");
    if !presents_ticket && (sync.has_auth() || params.contains_key("token")) {
        if let Err(wait) = sync.check_auth_rate(client_ip) {
            return rate_limited(wait);
        }
    }
    let cid = match authorize_sync_upgrade(&sync, params, headers, policy, proxy.is_proxy(peer.ip())) {
        Ok(cid) => cid,
        Err((status, message)) => {
            if presents_ticket {
                if let Err(wait) = sync.check_auth_rate(client_ip) {
                    return rate_limited(wait);
                }
            }
            return json_error(status, message, if status == StatusCode::FORBIDDEN { "origin_not_allowed" } else { "unauthorized" });
        }
    };
    // A place among those sync sockets may hold, every app's together, kept
    // with the connection's own for as long as the socket is open.
    let socket_place = match place.as_ref().map(|p| p.sockets.clone().try_acquire_owned()) {
        Some(Err(_)) => {
            tracing::warn!("Sync connection refused: the server's sync sockets are at their limit");
            let mut response = json_error(StatusCode::SERVICE_UNAVAILABLE, "Too many sync connections; retry shortly.", "server_busy");
            response.headers_mut().insert(axum::http::header::RETRY_AFTER, 5u64.into());
            return response;
        }
        Some(Ok(permit)) => Some(permit),
        None => None,
    };
    let slot = match sync.try_open_connection(client_ip) {
        Ok(slot) => slot,
        Err(crate::sync::ConnectionRefused::Full) => {
            tracing::warn!("Sync connection refused: the app is at its maxSyncConnections limit");
            let mut response = json_error(StatusCode::SERVICE_UNAVAILABLE, "Too many sync connections; retry shortly.", "server_busy");
            response.headers_mut().insert(axum::http::header::RETRY_AFTER, 5u64.into());
            return response;
        }
        Err(crate::sync::ConnectionRefused::VisitorFull) => {
            tracing::debug!("Sync connection refused: the visitor is at its maxSyncConnectionsPerVisitor limit");
            let mut response = json_error(
                StatusCode::TOO_MANY_REQUESTS,
                "Too many sync connections from this address; close one and retry.",
                "too_many_connections",
            );
            response.headers_mut().insert(axum::http::header::RETRY_AFTER, 5u64.into());
            return response;
        }
    };
    // The frame limit matters as much as the message limit: tungstenite's
    // default frame limit is 16 MiB, buffered before the message check runs.
    ws.max_message_size(MAX_WS_MESSAGE_SIZE)
        .max_frame_size(MAX_WS_MESSAGE_SIZE)
        .on_upgrade(move |socket| async move {
            let _place = place;
            let _socket_place = socket_place;
            ws::handle_ws(socket, sync, shutdown_rx, cid, conn_tx, slot).await
        })
        .into_response()
}

#[allow(clippy::too_many_arguments)]
async fn ws_upgrade(
    ws: WebSocketUpgrade,
    State(ctx): State<Arc<AppContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
    headers: axum::http::HeaderMap,
    axum::Extension(conn_tx): axum::Extension<tokio::sync::mpsc::Sender<()>>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    place: Option<axum::Extension<ConnectionPlace>>,
) -> axum::response::Response {
    upgrade_response(ws, place.map(|axum::Extension(p)| p), ctx.sync_manager.clone(), ctx.shutdown.subscribe(), info.0, &params, &headers, conn_tx, &proxy, &policy)
}

#[allow(clippy::too_many_arguments)]
async fn api_handler_single(
    ctx: Arc<AppContext>,
    handler_name: String,
    is_public: bool,
    options: ApiRouteOptions,
    client_ip: std::net::IpAddr,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    query: axum::extract::Query<Vec<(String, String)>>,
    body: axum::body::Bytes,
) -> (StatusCode, Json<serde_json::Value>) {
    // Auth check
    if !is_public {
        if let Some(rejection) = check_auth(&headers, ctx.auth_token.as_deref()) {
            return rejection;
        }
    }

    let runtime = match &ctx.runtime {
        Some(r) => r.clone(),
        None => {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({"error": "Runtime not available"})),
            );
        }
    };

    let options = ApiRouteOptions { host_auth: !is_public && ctx.auth_token.is_some(), ..options };
    execute_api_handler(runtime, handler_name, options, client_ip, method, uri, headers, query, body).await
}

// ── Multi-tenant handlers ──

async fn health_multi(State(manager): State<Arc<TenantManager>>) -> (StatusCode, Json<serde_json::Value>) {
    worker_health(
        serde_json::json!({ "status": "ok", "tenants": manager.tenant_ids().len() }),
        manager.tenants().filter_map(|tenant| tenant.runtime.as_ref()),
    )
}

async fn list_tenants(State(manager): State<Arc<TenantManager>>) -> Json<serde_json::Value> {
    let tenants: Vec<serde_json::Value> = manager.tenants()
        .map(|t| serde_json::json!({
            "id": t.tenant_id,
            "name": t.manifest.name,
            "version": t.manifest.version,
        }))
        .collect();
    Json(serde_json::json!({ "tenants": tenants }))
}

async fn tenant_serve_manifest(
    State(tenant): State<Arc<TenantContext>>,
) -> Json<serde_json::Value> {
    Json(bundle::client_manifest(&tenant.manifest))
}

async fn tenant_issue_ticket(
    State(tenant): State<Arc<TenantContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    headers: axum::http::HeaderMap,
) -> axum::response::Response {
    ticket_response(&tenant.sync_manager, &policy, info.0, &proxy, &headers)
}

#[allow(clippy::too_many_arguments)]
async fn tenant_ws_upgrade(
    ws: WebSocketUpgrade,
    State(tenant): State<Arc<TenantContext>>,
    info: ConnectInfo<SocketAddr>,
    axum::extract::Query(params): axum::extract::Query<HashMap<String, String>>,
    headers: axum::http::HeaderMap,
    axum::Extension(conn_tx): axum::Extension<tokio::sync::mpsc::Sender<()>>,
    axum::Extension(proxy): axum::Extension<TrustedProxy>,
    axum::Extension(policy): axum::Extension<RequestPolicy>,
    place: Option<axum::Extension<ConnectionPlace>>,
) -> axum::response::Response {
    upgrade_response(ws, place.map(|axum::Extension(p)| p), tenant.sync_manager.clone(), tenant.shutdown.subscribe(), info.0, &params, &headers, conn_tx, &proxy, &policy)
}

#[allow(clippy::too_many_arguments)]
async fn api_handler_tenant(
    tenant: Arc<TenantContext>,
    handler_name: String,
    is_public: bool,
    options: ApiRouteOptions,
    client_ip: std::net::IpAddr,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    query: axum::extract::Query<Vec<(String, String)>>,
    body: axum::body::Bytes,
) -> (StatusCode, Json<serde_json::Value>) {
    if !is_public {
        if let Some(rejection) = check_auth(&headers, tenant.auth_token.as_deref()) {
            return rejection;
        }
    }

    let runtime = match &tenant.runtime {
        Some(r) => r.clone(),
        None => {
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(serde_json::json!({"error": "Runtime not available"})),
            );
        }
    };

    let options = ApiRouteOptions { host_auth: !is_public && tenant.auth_token.is_some(), ..options };
    execute_api_handler(runtime, handler_name, options, client_ip, method, uri, headers, query, body).await
}

// ── Shared helpers ──

fn check_auth(
    headers: &axum::http::HeaderMap,
    expected: Option<&str>,
) -> Option<(StatusCode, Json<serde_json::Value>)> {
    let expected = expected?;
    let provided = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    match provided {
        Some(token) => {
            use sha2::Digest;
            use subtle::ConstantTimeEq;
            let hash_t = sha2::Sha256::digest(token.as_bytes());
            let hash_e = sha2::Sha256::digest(expected.as_bytes());
            if !bool::from(hash_t.ct_eq(&hash_e)) {
                Some((
                    StatusCode::UNAUTHORIZED,
                    Json(serde_json::json!({"error": "Invalid auth token"})),
                ))
            } else {
                None
            }
        }
        None => Some((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "Authorization required"})),
        )),
    }
}

/// The default body limit, as the tests name it.
#[cfg(test)]
const MAX_JSON_PARSE_SIZE: usize = crate::bundle::DEFAULT_BODY_LIMIT;

#[derive(Clone, Copy)]
struct ApiRouteOptions {
    transaction: TransactionMode,
    input_limit: usize,
    private_api: bool,
    /// The host checked this request's `Authorization` against its own
    /// token (a route that is not public, on a host with a token). That
    /// header is the operator's secret, not the application's, and is
    /// withheld from the script. Set per request, where the token is known.
    host_auth: bool,
    /// Whether the request the script sees carries `client_ip`.
    client_ip: bool,
    /// A polled GET route (ETag, 304).
    poll: bool,
    /// A photo upload route: `data_url` is sanitized into `req.upload`.
    upload: bool,
}

impl ApiRouteOptions {
    fn for_route(route: &crate::bundle::RouteDefinition, context: &RouteContext, manifest: &crate::bundle::ServerManifest) -> Self {
        Self {
            transaction: route.transaction,
            input_limit: crate::bundle::route_body_limit(route, manifest),
            private_api: context.private_api,
            host_auth: false,
            client_ip: context.client_ip,
            poll: route.poll == Some(true) && route.method.eq_ignore_ascii_case("GET"),
            upload: route.upload.as_deref() == Some("photo"),
        }
    }
}

/// The request headers a script may read. Cookies and proxy credentials are
/// never the script's: an app authenticates with its own bearer session,
/// which is what the PHP host forwards too. `Authorization` is forwarded on
/// an application or anonymous route, where it is the app's session, and
/// withheld on a host-token route, where it is the operator's token.
///
/// On API v1 `authorization` and `idempotency-key` are always there, empty
/// when not sent or when the host kept the header for itself, as the PHP
/// host has always supplied them: a handler that writes
/// `req.headers.authorization.slice(7)` answered its own 401 there and threw
/// here, into a 500.
fn script_headers(headers: &axum::http::HeaderMap, host_auth: bool, private_api: bool) -> serde_json::Map<String, serde_json::Value> {
    let mut seen = serde_json::Map::new();
    let shown = headers.iter().filter(|(k, _)| {
        let name = k.as_str();
        !(name.eq_ignore_ascii_case("cookie")
            || name.eq_ignore_ascii_case("proxy-authorization")
            || (host_auth && name.eq_ignore_ascii_case("authorization")))
    });
    // A header sent on several lines is one value, its lines joined with ", " in order, as
    // Apache hands it to the PHP host. Only the last line used to arrive.
    for (name, value) in shown {
        let Ok(value) = value.to_str() else { continue };
        match seen.get_mut(name.as_str()) {
            Some(serde_json::Value::String(joined)) => {
                joined.push_str(", ");
                joined.push_str(value);
            }
            _ => {
                seen.insert(name.as_str().to_lowercase(), serde_json::Value::String(value.to_string()));
            }
        }
    }
    if private_api {
        for name in ["authorization", "idempotency-key"] {
            seen.entry(name).or_insert_with(|| serde_json::Value::String(String::new()));
        }
    }
    seen
}

enum UploadRefused {
    /// Every decode the host allows at once is running.
    Busy,
    /// Not a photo the host takes.
    Rejected,
}

/// Decode and re-encode an upload, if one of `permits` is free.
///
/// A decode holds up to 64 MB, and it runs before the handler: before an
/// application route has looked at its session. The rate limit lets a
/// minute's allowance through at once, so 120 uploads from one address were
/// 120 decodes at once, some gigabytes, and more addresses multiplied it.
/// The PHP host decodes inside one of its 4 to 16 worker slots. Past the
/// bound the answer is the retryable busy one, not a queue.
async fn sanitize_upload(permits: &'static tokio::sync::Semaphore, data_url: Option<String>) -> Result<serde_json::Value, UploadRefused> {
    let permit = permits.try_acquire().map_err(|_| UploadRefused::Busy)?;
    let sanitized = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        data_url.ok_or_else(|| "missing data_url".to_string())
            .and_then(|url| crate::bridges::media::sanitize_photo(&url))
    }).await;
    match sanitized {
        Ok(Ok(upload)) => Ok(upload),
        _ => Err(UploadRefused::Rejected),
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute_api_handler(
    runtime: Arc<crate::runtime::ServerRuntime>,
    handler_name: String,
    options: ApiRouteOptions,
    client_ip: std::net::IpAddr,
    method: axum::http::Method,
    uri: axum::http::Uri,
    headers: axum::http::HeaderMap,
    query: axum::extract::Query<Vec<(String, String)>>,
    body: axum::body::Bytes,
) -> (StatusCode, Json<serde_json::Value>) {
    let input_limit = options.input_limit;
    if body.len() > input_limit {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({"error": "Request too large.", "code": "payload_too_large"})),
        );
    }

    let private_body = if options.private_api {
        if body.is_empty() { Some(serde_json::json!({})) } else {
            let media_type = headers.get("content-type").and_then(|v| v.to_str().ok())
                .and_then(|v| v.split(';').next()).unwrap_or("").trim();
            if !media_type.eq_ignore_ascii_case("application/json") {
                return (StatusCode::UNSUPPORTED_MEDIA_TYPE, Json(serde_json::json!({"error":"Use application/json","code":"unsupported_media_type"})));
            }
            // Offload large (>64 KiB) JSON body parsing to the blocking pool so it cannot stall async worker threads.
            let parsed = if body.len() > 64 * 1024 {
                let bytes = body.clone();
                tokio::task::spawn_blocking(move || {
                    std::str::from_utf8(&bytes).ok()
                        .and_then(|text| util::parse_json_bounded(text, util::MAX_BODY_DEPTH).ok())
                })
                .await
                .ok()
                .flatten()
            } else {
                std::str::from_utf8(&body).ok()
                    .and_then(|text| util::parse_json_bounded(text, util::MAX_BODY_DEPTH).ok())
            };
            match parsed {
                Some(value) if value.is_object() => Some(value),
                _ => return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"error":"Request body must be a JSON object","code":"invalid_request"}))),
            }
        }
    } else { None };

    // A photo upload: the host decodes and re-encodes the image before the
    // handler sees anything, which gets the result as `req.upload` and an
    // empty body, as on the PHP host.
    let (private_body, upload) = if options.upload {
        let data_url = private_body.as_ref()
            .and_then(|b| b.get("data_url"))
            .and_then(|v| v.as_str())
            .map(String::from);
        match sanitize_upload(crate::bridges::media::photo_decode_permits(), data_url).await {
            Ok(upload) => (Some(serde_json::json!({})), Some(upload)),
            Err(UploadRefused::Busy) => return (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({
                "error": "The server is busy. Please retry.",
                "code": "database_busy",
            }))),
            Err(UploadRefused::Rejected) => return (StatusCode::BAD_REQUEST, Json(serde_json::json!({
                "error": "Photo rejected. Use a still JPEG, PNG or WebP under 4 MB, 16 megapixels and 8192 pixels a side.",
                "code": "photo_rejected",
            }))),
        }
    } else {
        (private_body, None)
    };

    let headers_json = script_headers(&headers, options.host_auth, options.private_api);
    // In the order the names first appear, the last of a repeated name kept:
    // what the PHP host hands over (`softn_query`).
    let mut query_json = serde_json::Map::new();
    for (name, value) in query.0 {
        query_json.insert(name, serde_json::Value::String(value));
    }
    let method_str = method.to_string();
    let path_str = uri.path().to_string();

    // Must exceed the runtime's own wait, or this fires first on a handler that
    // was about to answer — and the blocking task keeps running either way.
    let cancellation = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let _request_lifetime = ApiCancellation(cancellation.clone());
    let result = tokio::time::timeout(
        crate::runtime::MAX_CALL_WAIT + std::time::Duration::from_secs(5),
        tokio::task::spawn_blocking(move || {
            let body_json = if let Some(value) = private_body { value } else if body.is_empty() {
                serde_json::Value::Null
            } else {
                match std::str::from_utf8(&body) {
                    // A legacy route's body that does not read as JSON, or
                    // nests deeper than a handler can be handed, is its text.
                    Ok(text) => util::parse_json_bounded(text, util::MAX_BODY_DEPTH)
                        .unwrap_or_else(|_| serde_json::Value::String(text.to_string())),
                    Err(_) => serde_json::json!({ "__binary": true, "size": body.len() }),
                }
            };

            let mut request = serde_json::json!({
                "method": method_str,
                "path": path_str,
                "body": body_json,
                "query": query_json,
                "headers": headers_json,
            });
            if options.client_ip {
                request["client_ip"] = serde_json::Value::String(client_ip.to_string());
            }
            if let Some(upload) = upload {
                request["upload"] = upload;
            }

            runtime.call_transaction(&handler_name, vec![request], options.transaction, cancellation)
        }),
    )
    .await;

    let call_result = match result {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => {
            // A panic's message is for the log, not the client.
            tracing::error!("API handler task failed: {}", e);
            return host_error();
        }
        Err(_) => {
            tracing::error!("API handler timed out after {}s", (crate::runtime::MAX_CALL_WAIT + std::time::Duration::from_secs(5)).as_secs());
            return runner_unavailable();
        }
    };

    match call_result {
        Ok(result) => {
            // SQL routes validate before committing. Other API v1 routes still
            // share the exact same response shape and serialized byte bound.
            if options.private_api && options.transaction == TransactionMode::None
                && crate::runtime::validate_private_response(&result).is_err() {
                return host_error();
            }
            if let Some(obj) = result.as_object() {
                let status = obj
                    .get("status")
                    .and_then(|s| s.as_u64())
                    .and_then(|n| u16::try_from(n).ok())
                    .unwrap_or(200);
                let body = obj
                    .get("body")
                    .cloned()
                    .unwrap_or(serde_json::Value::Null);
                // 200-599, as the PHP host allows and as API v1 already
                // validates. `StatusCode` accepts 100-999: a 1xx is an
                // interim response a client does not expect a body after, and
                // 600-999 are not HTTP.
                let status_code = StatusCode::from_u16(status)
                    .ok()
                    .filter(|_| (200..=599).contains(&status))
                    .unwrap_or_else(|| {
                        tracing::warn!("Script returned invalid HTTP status: {}", status);
                        StatusCode::INTERNAL_SERVER_ERROR
                    });
                (status_code, Json(body))
            } else {
                (StatusCode::OK, Json(result))
            }
        }
        Err(e) => {
            if e.starts_with("Worker queue full") || e.starts_with("Private database is busy") {
                return (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({"error":"The server is busy. Please retry.","code":"database_busy"})));
            }
            // Logged where it is told apart (runtime.rs): a wedged worker, or
            // a call no worker was free to take.
            if e.starts_with("Handler did not return") || e.starts_with("Handler did not start") || e.starts_with("Request cancelled") {
                return runner_unavailable();
            }
            tracing::error!("Script handler error: {}", e);
            host_error()
        }
    }
}

/// A handler that threw, or answered something the host would not send: the
/// PHP host's 500 `host_error`. Any writes were rolled back.
fn host_error() -> (StatusCode, Json<serde_json::Value>) {
    (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": "The request could not be completed.", "code": "host_error"})))
}

/// A handler that did not finish in time: the PHP host's 503
/// `runner_unavailable` (this host used to answer 504), retryable.
fn runner_unavailable() -> (StatusCode, Json<serde_json::Value>) {
    (StatusCode::SERVICE_UNAVAILABLE, Json(serde_json::json!({"error": "The request could not be completed. Please retry.", "code": "runner_unavailable"})))
}

/// Allowed client-facing directories for static file serving.
const ALLOWED_STATIC_DIRS: &[&str] = &["ui", "assets", "styles", "fonts", "images", "icons"];

/// An address or CIDR range a reverse proxy may connect from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProxyPeer {
    addr: std::net::IpAddr,
    prefix: u8,
}

impl ProxyPeer {
    fn parse(text: &str) -> Result<ProxyPeer, String> {
        let text = text.trim();
        let (addr, prefix) = match text.split_once('/') {
            Some((a, p)) => (a, Some(p)),
            None => (text, None),
        };
        let addr: std::net::IpAddr = addr
            .parse()
            .map_err(|_| format!("--trusted-proxy: '{}' is not an IP address or CIDR range", text))?;
        let addr = canonical_ip(addr);
        let bits = if addr.is_ipv4() { 32 } else { 128 };
        let prefix = match prefix {
            None => bits,
            Some(p) => p
                .parse::<u8>()
                .ok()
                .filter(|p| *p <= bits)
                .ok_or_else(|| format!("--trusted-proxy: '{}' has a prefix length past /{}", text, bits))?,
        };
        Ok(ProxyPeer { addr, prefix })
    }

    fn contains(&self, ip: std::net::IpAddr) -> bool {
        let ip = canonical_ip(ip);
        match (self.addr, ip) {
            (std::net::IpAddr::V4(net), std::net::IpAddr::V4(ip)) => {
                let mask = if self.prefix == 0 { 0 } else { u32::MAX << (32 - u32::from(self.prefix)) };
                (u32::from(net) & mask) == (u32::from(ip) & mask)
            }
            (std::net::IpAddr::V6(net), std::net::IpAddr::V6(ip)) => {
                let mask = if self.prefix == 0 { 0 } else { u128::MAX << (128 - u32::from(self.prefix)) };
                (u128::from(net) & mask) == (u128::from(ip) & mask)
            }
            _ => false,
        }
    }
}

/// An IPv4 address that arrived as IPv4-mapped IPv6 (a dual-stack listener
/// on `::`) is the IPv4 address for every comparison.
fn canonical_ip(ip: std::net::IpAddr) -> std::net::IpAddr {
    match ip {
        std::net::IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => std::net::IpAddr::V4(v4),
            None => ip,
        },
        v4 => v4,
    }
}

/// Who may assert a client's address through `X-Forwarded-For`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TrustedProxy {
    /// The default: the socket peer is the client.
    Nobody,
    /// Bare `--trusted-proxy`: whatever connects is a proxy (the pre-CIDR
    /// behaviour, for a listener no client can reach directly).
    Anyone,
    /// `--trusted-proxy=<peers>`: only these peers are proxies, and the
    /// header is walked from the right past every listed hop.
    Peers(Vec<ProxyPeer>),
}

impl TrustedProxy {
    /// `None` is the flag absent; `Some("any")` the bare flag; anything else
    /// a comma-separated list of addresses or CIDR ranges.
    pub fn parse(value: Option<&str>) -> Result<TrustedProxy, String> {
        match value {
            None => Ok(TrustedProxy::Nobody),
            Some("any") => Ok(TrustedProxy::Anyone),
            Some(list) => {
                let peers = list
                    .split(',')
                    .filter(|s| !s.trim().is_empty())
                    .map(ProxyPeer::parse)
                    .collect::<Result<Vec<_>, _>>()?;
                if peers.is_empty() {
                    return Err("--trusted-proxy: name at least one address or CIDR range, or pass the bare flag to trust any peer".into());
                }
                Ok(TrustedProxy::Peers(peers))
            }
        }
    }

    fn is_proxy(&self, ip: std::net::IpAddr) -> bool {
        match self {
            TrustedProxy::Nobody => false,
            TrustedProxy::Anyone => true,
            TrustedProxy::Peers(peers) => peers.iter().any(|p| p.contains(ip)),
        }
    }

    fn announce(&self) {
        match self {
            TrustedProxy::Nobody => {}
            TrustedProxy::Anyone => tracing::info!("Trusted proxy mode: X-Forwarded-For from any peer names the client"),
            TrustedProxy::Peers(peers) => tracing::info!("Trusted proxy mode: X-Forwarded-For honoured from {} listed peer range(s)", peers.len()),
        }
    }
}

/// The client's address: the socket peer, unless that peer is a trusted
/// proxy, in which case `X-Forwarded-For` is walked from the right. With a
/// peer list every hop that is itself a listed proxy is skipped and the
/// first address that is not one is the client, so a client cannot choose
/// its identity: whatever it prepends sits left of the entry the edge
/// appended. With the bare flag the rightmost entry is the client, as it
/// always was. An entry that is not an address stops the walk at the last
/// good hop (the proxy itself when there is none).
///
/// The list is every `X-Forwarded-For` line the request carries, in order,
/// which is what one comma-separated line means and what Apache hands the
/// PHP host. Reading the first line alone believed the client wherever a
/// proxy adds a line of its own instead of appending to the one it was sent:
/// the client's line comes first. The answer is always in canonical form, an
/// IPv4-mapped address as its IPv4 address, because it is handed to a handler
/// as `req.client_ip` and the PHP host hands over `1.2.3.4`, not
/// `::ffff:1.2.3.4`.
fn extract_client_ip(
    headers: &axum::http::HeaderMap,
    socket_ip: std::net::IpAddr,
    trusted_proxy: &TrustedProxy,
) -> std::net::IpAddr {
    let socket_ip = canonical_ip(socket_ip);
    if !trusted_proxy.is_proxy(socket_ip) {
        return socket_ip;
    }
    // A line that is not text is one entry that is not an address: the walk
    // stops there if it gets that far.
    let entries: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .flat_map(|line| line.to_str().unwrap_or("").split(','))
        .collect();
    let mut client = socket_ip;
    for entry in entries.into_iter().rev() {
        let Some(ip) = forwarded_address(entry) else { break };
        client = ip;
        if matches!(trusted_proxy, TrustedProxy::Anyone) || !trusted_proxy.is_proxy(ip) {
            break;
        }
    }
    client
}

/// One `X-Forwarded-For` entry as an address. Some proxies write the port
/// they saw (`198.51.100.1:5555`, `[2001:db8::5]:443`) and some bracket an
/// IPv6 address; the address is what names the client, as the PHP host reads
/// it (`softn_ip_strip_port`). An entry with a port used to be no address at
/// all, which ended the walk at the proxy: every visitor behind such a proxy
/// was one client, with one rate-limit bucket between them.
fn forwarded_address(entry: &str) -> Option<std::net::IpAddr> {
    let entry = entry.trim();
    let ip = entry
        .parse::<std::net::IpAddr>()
        .ok()
        .or_else(|| entry.parse::<SocketAddr>().ok().map(|with_port| with_port.ip()))
        .or_else(|| entry.strip_prefix('[')?.strip_suffix(']')?.parse().ok())?;
    Some(canonical_ip(ip))
}

#[cfg(test)]
mod trusted_proxy_tests {
    use super::*;
    use std::net::IpAddr;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    fn headers(xff: &str) -> axum::http::HeaderMap {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-forwarded-for", xff.parse().unwrap());
        h
    }

    #[test]
    fn flag_absent_is_the_socket_peer_whatever_the_header_says() {
        let policy = TrustedProxy::parse(None).unwrap();
        assert_eq!(extract_client_ip(&headers("1.2.3.4"), ip("10.0.0.5"), &policy), ip("10.0.0.5"));
    }

    #[test]
    fn bare_flag_keeps_the_old_rule_rightmost_entry_from_any_peer() {
        let policy = TrustedProxy::parse(Some("any")).unwrap();
        assert_eq!(policy, TrustedProxy::Anyone);
        assert_eq!(extract_client_ip(&headers("9.9.9.9, 1.2.3.4"), ip("203.0.113.7"), &policy), ip("1.2.3.4"));
        assert_eq!(extract_client_ip(&axum::http::HeaderMap::new(), ip("203.0.113.7"), &policy), ip("203.0.113.7"));
    }

    #[test]
    fn a_peer_list_trusts_only_listed_peers_and_walks_past_listed_hops() {
        let policy = TrustedProxy::parse(Some("10.0.0.5, 10.1.0.0/16,2001:db8::/32")).unwrap();
        // An unlisted peer asserting a header is the client itself.
        assert_eq!(extract_client_ip(&headers("1.2.3.4"), ip("203.0.113.7"), &policy), ip("203.0.113.7"));
        // The edge appended the client; a hop inside the listed range is skipped.
        assert_eq!(extract_client_ip(&headers("1.2.3.4, 10.1.2.3"), ip("10.0.0.5"), &policy), ip("1.2.3.4"));
        // What the client prepended sits left of the edge's entry and is ignored.
        assert_eq!(extract_client_ip(&headers("8.8.8.8, 1.2.3.4"), ip("10.0.0.5"), &policy), ip("1.2.3.4"));
        // Every entry a proxy: the leftmost proxy is what is known.
        assert_eq!(extract_client_ip(&headers("10.1.9.9"), ip("10.0.0.5"), &policy), ip("10.1.9.9"));
        // A malformed entry stops the walk at the last good hop.
        assert_eq!(extract_client_ip(&headers("unknown, 10.1.2.3"), ip("10.0.0.5"), &policy), ip("10.1.2.3"));
        // IPv6 range and an IPv4-mapped IPv6 peer on a dual-stack listener.
        assert_eq!(extract_client_ip(&headers("1.2.3.4"), ip("2001:db8:1::9"), &policy), ip("1.2.3.4"));
        assert_eq!(extract_client_ip(&headers("1.2.3.4"), ip("::ffff:10.0.0.5"), &policy), ip("1.2.3.4"));
    }

    /// The same request names the same client here as on the PHP host
    /// (apps/softn-host-php/tests/client-ip.test.mjs holds that one to these
    /// cases). Only the first `X-Forwarded-For` line used to be read, so behind
    /// a proxy that adds a line of its own (HAProxy's `option forwardfor`) the
    /// client's line was the one believed: any address it cared to write, and
    /// a fresh rate-limit bucket for each. An entry carrying a port (Azure's
    /// gateway, IIS) ended the walk at the proxy, so every visitor was the
    /// proxy and shared one bucket.
    #[test]
    fn every_forwarded_line_is_one_list_and_an_entry_with_a_port_is_its_address() {
        let policy = TrustedProxy::parse(Some("10.0.0.0/8,2001:db8::/48")).unwrap();
        let lines = |values: &[&str]| {
            let mut h = axum::http::HeaderMap::new();
            for value in values {
                h.append("x-forwarded-for", value.parse().unwrap());
            }
            h
        };
        // The client's own line, then the line the proxy added.
        assert_eq!(extract_client_ip(&lines(&["6.6.6.6", "198.51.100.1"]), ip("10.0.0.7"), &policy), ip("198.51.100.1"));
        assert_eq!(extract_client_ip(&lines(&["6.6.6.6, 7.7.7.7", "198.51.100.1, 10.0.0.8"]), ip("10.0.0.7"), &policy), ip("198.51.100.1"));
        // The bare flag takes the rightmost entry of the whole list too.
        assert_eq!(extract_client_ip(&lines(&["6.6.6.6", "198.51.100.1"]), ip("203.0.113.7"), &TrustedProxy::Anyone), ip("198.51.100.1"));
        // A port is dropped, with or without brackets, and brackets alone.
        assert_eq!(extract_client_ip(&headers("198.51.100.1:5555"), ip("10.0.0.7"), &policy), ip("198.51.100.1"));
        assert_eq!(extract_client_ip(&headers("[2001:db8:1234::5]:443, 2001:db8::11"), ip("2001:db8::10"), &policy), ip("2001:db8:1234::5"));
        assert_eq!(extract_client_ip(&headers("[2001:db8:1234::5]"), ip("10.0.0.7"), &policy), ip("2001:db8:1234::5"));
        // A hop with a port is still a hop to walk past.
        assert_eq!(extract_client_ip(&headers("198.51.100.1, 10.0.0.8:4000"), ip("10.0.0.7"), &policy), ip("198.51.100.1"));
        // An IPv4-mapped entry is the IPv4 address.
        assert_eq!(extract_client_ip(&headers("::ffff:198.51.100.1"), ip("10.0.0.7"), &policy), ip("198.51.100.1"));
    }

    /// On a dual-stack listener (`--host ::`) an IPv4 client arrives as
    /// `::ffff:a.b.c.d`. That text was what a handler read as `req.client_ip`,
    /// where the PHP host hands it `a.b.c.d`.
    #[test]
    fn an_ipv4_mapped_peer_is_its_ipv4_address() {
        let none = axum::http::HeaderMap::new();
        assert_eq!(extract_client_ip(&none, ip("::ffff:203.0.113.9"), &TrustedProxy::Nobody), ip("203.0.113.9"));
        assert_eq!(extract_client_ip(&none, ip("::ffff:203.0.113.9"), &TrustedProxy::Anyone), ip("203.0.113.9"));
        let policy = TrustedProxy::parse(Some("10.0.0.0/8")).unwrap();
        assert_eq!(extract_client_ip(&headers("1.2.3.4"), ip("::ffff:203.0.113.9"), &policy), ip("203.0.113.9"));
        // A listed proxy that sent no header is itself, folded as well.
        assert_eq!(extract_client_ip(&none, ip("::ffff:10.0.0.7"), &policy), ip("10.0.0.7"));
        assert_eq!(extract_client_ip(&none, ip("2001:db8::1"), &TrustedProxy::Nobody), ip("2001:db8::1"));
    }

    #[test]
    fn peer_lists_are_validated() {
        assert!(TrustedProxy::parse(Some("")).is_err());
        assert!(TrustedProxy::parse(Some("10.0.0.0/33")).is_err());
        assert!(TrustedProxy::parse(Some("not-an-address")).is_err());
        assert!(TrustedProxy::parse(Some("::1/129")).is_err());
        assert_eq!(TrustedProxy::parse(Some("0.0.0.0/0")).unwrap(), TrustedProxy::Peers(vec![ProxyPeer { addr: ip("0.0.0.0"), prefix: 0 }]));
        assert!(ProxyPeer::parse("0.0.0.0/0").unwrap().contains(ip("198.51.100.1")));
        assert!(!ProxyPeer::parse("10.0.0.0/8").unwrap().contains(ip("11.0.0.1")));
        assert!(!ProxyPeer::parse("10.0.0.0/8").unwrap().contains(ip("2001:db8::1")));
    }
}

/// Resolve on Ctrl+C or, on Unix, SIGTERM — what `systemctl stop`, `docker
/// stop` and Kubernetes send. Listening for Ctrl+C alone meant a service
/// manager's stop skipped the graceful path: requests in flight were cut off
/// and sync clients got no Close frame. Then tell the WebSocket tasks.
async fn shutdown_signal(shutdown_tx: tokio::sync::watch::Sender<bool>, message: &'static str) {
    let ctrl_c = async {
        if let Err(e) = tokio::signal::ctrl_c().await {
            tracing::error!("Failed to install CTRL+C handler: {}", e);
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(e) => {
                tracing::error!("Failed to install SIGTERM handler: {}", e);
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
    tracing::info!("{}", message);
    let _ = shutdown_tx.send(true);
}

// Dropping the HTTP future (including disconnects/timeouts) prevents a worker
// still computing from committing its transaction after the caller is gone.
struct ApiCancellation(Arc<std::sync::atomic::AtomicBool>);
impl Drop for ApiCancellation {
    fn drop(&mut self) { self.0.store(true, std::sync::atomic::Ordering::Relaxed); }
}

#[cfg(test)]
mod private_api_tests {
    use super::*;

    #[tokio::test]
    async fn validates_json_and_route_limits_without_requiring_sql() {
        let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
            db: None, http: None, fs: None, env: None, sql: None, crypto: None,
            allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
        }, Some(1)).unwrap();
        runtime.init("function inspect(req) { if(req.body.invalid) return {status:999,body:{}}; if(req.body.large) { var parts = {}; for (var i = 0; i < req.body.large; i++) parts['p' + i] = req.body.value; return {status:200,body:parts}; } return {status:200,body:{length:req.body.value ? req.body.value.length : 0, ip:req.client_ip}}; }".into()).unwrap();
        let invoke = |body: Vec<u8>, content_type: &'static str, input_limit: usize| {
            let mut headers = axum::http::HeaderMap::new();
            headers.insert("content-type", content_type.parse().unwrap());
            execute_api_handler(runtime.clone(), "inspect".into(), ApiRouteOptions {
                transaction: TransactionMode::None, input_limit, private_api: true, host_auth: false, client_ip: true, poll: false, upload: false,
            }, "127.0.0.1".parse().unwrap(), axum::http::Method::POST,
                "/api/attachments".parse().unwrap(), headers,
                axum::extract::Query(Vec::new()), body.into())
        };
        assert_eq!(invoke(b"{}".to_vec(), "text/plain", 100).await.0, StatusCode::UNSUPPORTED_MEDIA_TYPE);
        for invalid in [b"[]".as_slice(), b"null", b"{bad", &[0xff]] {
            assert_eq!(invoke(invalid.to_vec(), "application/json", 100).await.0, StatusCode::BAD_REQUEST);
        }
        let body = serde_json::to_vec(&serde_json::json!({"value":"x".repeat(MAX_JSON_PARSE_SIZE)})).unwrap();
        assert_eq!(invoke(body.clone(), "application/json", MAX_JSON_PARSE_SIZE).await.0, StatusCode::PAYLOAD_TOO_LARGE);
        let (status, Json(value)) = invoke(body, "application/json; charset=utf-8", MAX_JSON_PARSE_SIZE + 100).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(value["length"], MAX_JSON_PARSE_SIZE);
        assert_eq!(value["ip"], "127.0.0.1");
        assert_eq!(invoke(Vec::new(), "application/json", 100).await.0, StatusCode::OK);
        assert_eq!(invoke(br#"{"invalid":true}"#.to_vec(), "application/json", 100).await.0, StatusCode::INTERNAL_SERVER_ERROR);
        // An answer of megabyte strings: two of them (it was a 500 while the
        // bound was one string's 2 MiB) is within the PHP host's 3 MiB, four are not.
        let answer_of = |parts: usize| serde_json::to_vec(&serde_json::json!({"large":parts,"value":"x".repeat(MAX_JSON_PARSE_SIZE / 2)})).unwrap();
        assert_eq!(invoke(answer_of(2), "application/json", MAX_JSON_PARSE_SIZE).await.0, StatusCode::OK);
        assert_eq!(invoke(answer_of(4), "application/json", MAX_JSON_PARSE_SIZE).await.0, StatusCode::INTERNAL_SERVER_ERROR);
    }

    /// A body nests 62 levels deep and no deeper, on both hosts. The engine
    /// hands a handler nothing below that: one level more and this host
    /// answered 500 for a body it had just accepted, while the PHP host ran
    /// the handler with `null` where the innermost object had been.
    #[tokio::test]
    async fn a_body_nested_past_what_a_handler_can_be_handed_is_refused_not_failed() {
        let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
            db: None, http: None, fs: None, env: None, sql: None, crypto: None,
            allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
        }, Some(1)).unwrap();
        runtime.init("function depth(req) { var levels = 0, value = req.body; while (value !== null && typeof value === 'object') { value = value.a; levels++; } return {status: 200, body: {levels: levels, leaf: value === undefined ? 'missing' : value}}; }".into()).unwrap();
        let nested = |levels: usize, leaf: &str| format!("{}{leaf}{}", "{\"a\":".repeat(levels), "}".repeat(levels)).into_bytes();
        let invoke = |body: Vec<u8>, private_api: bool| {
            let mut headers = axum::http::HeaderMap::new();
            headers.insert("content-type", "application/json".parse().unwrap());
            execute_api_handler(runtime.clone(), "depth".into(), ApiRouteOptions {
                transaction: TransactionMode::None, input_limit: 100_000, private_api, host_auth: false, client_ip: false, poll: false, upload: false,
            }, "127.0.0.1".parse().unwrap(), axum::http::Method::POST, "/api/depth".parse().unwrap(), headers,
                axum::extract::Query(Vec::new()), body.into())
        };
        // As deep as a body goes, and all of it arrives: the leaf, and an empty object in its place.
        let (status, Json(seen)) = invoke(nested(62, "\"leaf\""), true).await;
        assert_eq!((status, &seen), (StatusCode::OK, &serde_json::json!({"levels": 62, "leaf": "leaf"})));
        let (status, Json(seen)) = invoke(nested(61, "{}"), true).await;
        assert_eq!((status, &seen), (StatusCode::OK, &serde_json::json!({"levels": 62, "leaf": "missing"})));
        // One level more is the client's mistake, and says so.
        for levels in [63, 64, 65, 200] {
            let (status, Json(refused)) = invoke(nested(levels, "1"), true).await;
            assert_eq!((status, refused["code"].as_str()), (StatusCode::BAD_REQUEST, Some("invalid_request")), "{levels} levels");
        }
        // A legacy route takes a body it cannot read as JSON for text, as it always has.
        for levels in [63, 64] {
            let (status, Json(seen)) = invoke(nested(levels, "1"), false).await;
            assert_eq!((status, &seen), (StatusCode::OK, &serde_json::json!({"levels": 0, "leaf": String::from_utf8(nested(levels, "1")).unwrap()})), "{levels} levels");
        }
    }

    #[tokio::test]
    async fn a_script_never_sees_cookies_or_the_host_token() {
        let runtime = crate::runtime::ServerRuntime::new(|| crate::host::BridgeSet {
            db: None, http: None, fs: None, env: None, sql: None, crypto: None,
            allow_time: false, development: true, allow_photos: false, app_config: serde_json::Value::Null,
        }, Some(1)).unwrap();
        runtime.init("function headers(req) { return {status:200, body:req.headers}; }".into()).unwrap();
        let invoke = |host_auth: bool| {
            let mut headers = axum::http::HeaderMap::new();
            headers.insert("authorization", "Bearer secret".parse().unwrap());
            headers.insert("cookie", "session=abc".parse().unwrap());
            headers.insert("proxy-authorization", "Basic eA==".parse().unwrap());
            headers.insert("x-custom", "kept".parse().unwrap());
            execute_api_handler(runtime.clone(), "headers".into(), ApiRouteOptions {
                transaction: TransactionMode::None, input_limit: 100, private_api: false, host_auth, client_ip: true, poll: false, upload: false,
            }, "127.0.0.1".parse().unwrap(), axum::http::Method::GET,
                "/api/headers".parse().unwrap(), headers,
                axum::extract::Query(Vec::new()), Vec::new().into())
        };
        let (status, Json(seen)) = invoke(true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(seen["x-custom"], "kept");
        for withheld in ["cookie", "proxy-authorization", "authorization"] {
            assert!(seen.get(withheld).is_none(), "{withheld} reached the script: {seen}");
        }
        // On an application route the bearer is the app's own session.
        let (_, Json(seen)) = invoke(false).await;
        assert_eq!(seen["authorization"], "Bearer secret");
        assert!(seen.get("cookie").is_none());
    }
}

/// The options a test serves with: no proxy, no extra host names.
#[cfg(test)]
fn test_options(dev_mode: bool) -> ServeOptions {
    ServeOptions { dev_mode, trusted_proxy: TrustedProxy::Nobody, allowed_hosts: Vec::new() }
}

#[cfg(test)]
#[path = "http_hardening_tests.rs"]
mod hardening_tests;

#[cfg(test)]
mod sync_upgrade_tests {
    //! The `/sync` handshake, driven over a real socket against the real
    //! router: what the shipped client does (a ticket from `/sync/ticket`,
    //! then the upgrade), and what a page on another site may not do.
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn app(server: serde_json::Value) -> Arc<AppContext> {
        let root = crate::test_dirs::temp_path("softn-sync-auth", "");
        let bundle = root.join("bundle");
        std::fs::create_dir_all(&bundle).unwrap();
        let manifest = serde_json::json!({"id":"com.example.sync","name":"SyncAuth","version":"1","config":{"server":server}});
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
        AppContext::load(bundle, Some(root.join("data")), Some(1), false).unwrap()
    }

    async fn serve(ctx: Arc<AppContext>, dev: bool) -> SocketAddr {
        let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
        std::mem::forget(conn_rx);
        let router = build_single_tenant_router(ctx, &test_options(dev), conn_tx);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
        addr
    }

    /// One raw request; the status code and whatever followed the headers
    /// (the body, or the first WebSocket frame after a 101).
    async fn send(addr: SocketAddr, request: String) -> (u16, String) {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read(&mut chunk)).await.unwrap().unwrap();
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&buf);
            // The connection stays open (keep-alive, or a 101): stop at the
            // end of the body, or at the first frame after an upgrade.
            if let Some(end) = text.find("\r\n\r\n") {
                let head = text[..end].to_ascii_lowercase();
                let wanted = if head.starts_with("http/1.1 101") { 2 } else {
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
        let rest = text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
        (status, rest)
    }

    async fn upgrade(addr: SocketAddr, query: &str, origin: Option<&str>) -> (u16, String) {
        upgrade_at(addr, "/sync", query, origin).await
    }

    async fn upgrade_at(addr: SocketAddr, path: &str, query: &str, origin: Option<&str>) -> (u16, String) {
        let origin = origin.map(|o| format!("Origin: {}\r\n", o)).unwrap_or_default();
        send(addr, format!(
            "GET {}{} HTTP/1.1\r\nHost: {}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n{}\r\n",
            path, query, addr, origin)).await
    }

    async fn ticket(addr: SocketAddr, bearer: Option<&str>) -> (u16, Option<String>) {
        let auth = bearer.map(|t| format!("Authorization: Bearer {}\r\n", t)).unwrap_or_default();
        let (status, head, body) = send_with_head(addr, format!(
            "POST /sync/ticket HTTP/1.1\r\nHost: {}\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n", addr, auth)).await;
        if status == 200 {
            assert!(head.contains("cache-control: no-store"), "ticket response missing no-store: {head}");
        }
        let ticket = body.find('{')
            .and_then(|i| serde_json::from_str::<serde_json::Value>(&body[i..]).ok())
            .and_then(|v| v["ticket"].as_str().map(String::from));
        (status, ticket)
    }

    async fn send_with_head(addr: SocketAddr, request: String) -> (u16, String, String) {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = tokio::time::timeout(std::time::Duration::from_secs(5), stream.read(&mut chunk)).await.unwrap().unwrap();
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            let text = String::from_utf8_lossy(&buf);
            if let Some(end) = text.find("\r\n\r\n") {
                let head = text[..end].to_ascii_lowercase();
                let wanted = head.lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .and_then(|n| n.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                if buf.len() >= end + 4 + wanted {
                    break;
                }
            }
        }
        let text = String::from_utf8_lossy(&buf).to_string();
        let status = text[9..12].parse().unwrap();
        let (head, rest) = text.split_once("\r\n\r\n").map(|(h, b)| (h.to_ascii_lowercase(), b.to_string())).unwrap_or_default();
        (status, head, rest)
    }

    #[tokio::test]
    async fn a_client_with_a_token_connects_through_a_ticket() {
        let addr = serve(app(serde_json::json!({"auth_token":"s3cret","allowedOrigins":["https://app.example"]})), false).await;
        // What the client used to do: connect bare and send the token in a
        // first message. The host refuses the upgrade before any message.
        assert_eq!(upgrade(addr, "", Some("https://app.example")).await.0, 401);
        assert_eq!(ticket(addr, Some("wrong")).await.0, 401);
        let (status, issued) = ticket(addr, Some("s3cret")).await;
        assert_eq!(status, 200);
        let issued = issued.unwrap();
        let (status, frame) = upgrade(addr, &format!("?ticket={}", issued), Some("https://app.example")).await;
        assert_eq!(status, 101);
        assert!(frame.contains("auth_ok"), "the upgraded socket answers auth_ok at once: {frame:?}");
        // A ticket is spent by its first use.
        assert_eq!(upgrade(addr, &format!("?ticket={}", issued), Some("https://app.example")).await.0, 401);
    }

    #[tokio::test]
    async fn a_page_on_another_site_cannot_open_the_socket() {
        let addr = serve(app(serde_json::json!({"allowedOrigins":["https://app.example"]})), false).await;
        assert_eq!(upgrade(addr, "", Some("https://evil.example")).await.0, 403);
        assert_eq!(upgrade(addr, "", Some("null")).await.0, 403);
        // A credential does not make a foreign origin acceptable.
        let (_, issued) = ticket(addr, None).await;
        assert_eq!(upgrade(addr, &format!("?ticket={}", issued.unwrap()), Some("https://evil.example")).await.0, 403);
        // The listed origin, and the host's own, are.
        assert_eq!(upgrade(addr, "", Some("https://app.example")).await.0, 101);
        assert_eq!(upgrade(addr, "", Some(&format!("http://{}", addr))).await.0, 101);
        // No Origin: not a browser, so a credential or nothing. With no token
        // configured, a `?token=` proves nothing; a ticket does.
        assert_eq!(upgrade(addr, "", None).await.0, 401);
        assert_eq!(upgrade(addr, "?token=anything", None).await.0, 401);
        let (_, issued) = ticket(addr, None).await;
        assert_eq!(upgrade(addr, &format!("?ticket={}", issued.unwrap()), None).await.0, 101);
    }

    #[tokio::test]
    async fn a_tenant_socket_is_held_to_its_own_origins() {
        let root = crate::test_dirs::temp_path("softn-sync-tenants", "");
        let bundle = root.join("bundles").join("tenant");
        std::fs::create_dir_all(&bundle).unwrap();
        let manifest = serde_json::json!({"id":"synctenant","name":"SyncTenant","version":"1",
            "config":{"server":{"allowedOrigins":["https://tenant.example"]}}});
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
        let manager = TenantManager::load(&root.join("bundles"), Some(&root.join("data")), Some(1), false).unwrap();
        let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
        std::mem::forget(conn_rx);
        let router = build_multi_tenant_router(manager, &test_options(false), conn_tx);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));
        assert_eq!(upgrade_at(addr, "/synctenant/sync", "", Some("https://evil.example")).await.0, 403);
        assert_eq!(upgrade_at(addr, "/synctenant/sync", "", None).await.0, 401);
        assert_eq!(upgrade_at(addr, "/synctenant/sync", "", Some("https://tenant.example")).await.0, 101);
        assert_eq!(upgrade_at(addr, "/synctenant/sync", "", Some(&format!("http://{}", addr))).await.0, 101);
    }

    #[tokio::test]
    async fn dev_mode_without_a_list_is_open_like_its_cors() {
        let addr = serve(app(serde_json::json!({})), true).await;
        assert_eq!(upgrade(addr, "", Some("http://localhost:5173")).await.0, 101);
    }

    /// Every tab of a household behind one address connects again after a restart: each
    /// connection is one ticket and one upgrade, and a visitor's allowance is the 20 tickets
    /// the docs name (sixteen tabs, the sockets one visitor may hold). Redeeming a ticket
    /// spent from the same allowance as issuing it, so a connection cost two and the eleventh
    /// tab was told to wait. A ticket that is no ticket still spends, and a guesser is told 429.
    #[tokio::test]
    async fn every_tab_behind_one_address_reconnects_within_the_ticket_burst() {
        let addr = serve(app(serde_json::json!({"token":"sync-secret","allowedOrigins":["https://app.example"]})), false).await;
        let mut sockets = Vec::new();
        for tab in 0..16 {
            let (status, issued) = ticket(addr, Some("sync-secret")).await;
            assert_eq!(status, 200, "tab {tab}'s ticket");
            let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
            stream.write_all(format!(
                "GET /sync?ticket={} HTTP/1.1\r\nHost: {addr}\r\nOrigin: https://app.example\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
                issued.unwrap()
            ).as_bytes()).await.unwrap();
            let mut status_line = [0u8; 12];
            stream.read_exact(&mut status_line).await.unwrap();
            assert_eq!(&status_line, b"HTTP/1.1 101", "tab {tab}'s socket");
            sockets.push(stream);
        }
        let mut answers = Vec::new();
        for _ in 0..8 {
            answers.push(upgrade(addr, "?ticket=00000000-0000-4000-8000-000000000000", Some("https://app.example")).await.0);
        }
        assert!(answers.starts_with(&[401]) && answers.ends_with(&[429]), "guessed tickets: {answers:?}");
    }

    #[test]
    fn origins_compare_by_scheme_host_and_port() {
        let manifest: crate::bundle::ServerManifest = serde_json::from_value(serde_json::json!({
            "name":"x","version":"1","config":{"server":{"allowedOrigins":["https://App.Example/"]}}})).unwrap();
        let policy = RequestPolicy::from_manifest(&manifest, &test_options(true));
        assert!(policy.origin_allowed("https://app.example", &[]), "a list is honoured in --dev too, case and slash aside");
        assert!(!policy.origin_allowed("https://app.example.evil", &[]));
        assert!(policy.origin_allowed("https://site.example", &["site.example:443"]));
        assert!(policy.origin_allowed("http://site.example:8080", &["SITE.example:8080"]));
        assert!(!policy.origin_allowed("http://site.example:8081", &["site.example:8080"]));
        assert!(!policy.origin_allowed("https://site.example", &["other.example"]));
        assert!(!policy.origin_allowed("file://", &[""]));
        // Exact scheme matching prevents http:// downgrade attacks when HTTPS is expected.
        assert!(policy.origin_allowed_for_scheme("https://site.example", &["site.example"], Some("https")));
        assert!(!policy.origin_allowed_for_scheme("http://site.example", &["site.example"], Some("https")));
        assert!(!policy.origin_allowed_for_scheme("https://site.example", &["site.example"], Some("http")));
    }

    #[test]
    fn forwarded_host_and_proto_take_rightmost_across_multiple_header_lines() {
        let mut h = axum::http::HeaderMap::new();
        h.append("x-forwarded-host", "evil.example".parse().unwrap());
        h.append("x-forwarded-host", "app.example".parse().unwrap());
        h.append("x-forwarded-proto", "http".parse().unwrap());
        h.append("x-forwarded-proto", "https".parse().unwrap());
        assert_eq!(rightmost_forwarded_header(&h, "x-forwarded-host"), Some("app.example"));
        assert_eq!(request_scheme(&h, true), Some("https"));
        assert_eq!(request_hosts(&h, None, true), vec!["app.example"]);
    }

    /// A proxy that ends TLS and forwards `Host` alone, which is what PRIVATE_BACKEND.md asks of
    /// one: this host does not know the page's scheme, so the page's own `https://` origin is not
    /// refused for it. Every call its script made with an `Origin` was a 403.
    #[test]
    fn a_page_behind_tls_calls_its_own_host_whatever_the_proxy_says_of_the_scheme() {
        let manifest: crate::bundle::ServerManifest = serde_json::from_value(serde_json::json!({"name":"x","version":"1"})).unwrap();
        let policy = RequestPolicy::from_manifest(&manifest, &test_options(false));
        let refused = |origin: &str, trusted: bool, forwarded: &[(&'static str, &str)]| {
            let mut headers = axum::http::HeaderMap::new();
            headers.insert("host", "app.example".parse().unwrap());
            headers.insert("origin", origin.parse().unwrap());
            for (name, value) in forwarded {
                headers.insert(*name, value.parse().unwrap());
            }
            check_origin(&policy, &headers, trusted).is_some()
        };
        for trusted in [false, true] {
            assert!(!refused("https://app.example", trusted, &[]), "trusted: {trusted}");
            assert!(!refused("http://app.example", trusted, &[]), "trusted: {trusted}");
            assert!(refused("https://other.example", trusted, &[]), "trusted: {trusted}");
        }
        // A trusted proxy that says what the scheme is, is believed.
        let https = [("x-forwarded-proto", "https")];
        assert!(!refused("https://app.example", true, &https));
        assert!(refused("http://app.example", true, &https), "a plain page of the same name is another site");
        assert!(refused("https://app.example", true, &[("x-forwarded-proto", "http")]));
        assert!(refused("http://app.example", true, &[("x-forwarded-host", "app.example")]));
        // From anyone else the header says nothing.
        assert!(!refused("https://app.example", false, &[("x-forwarded-proto", "http")]));
    }

    #[test]
    fn set_cookie_whitespace_domain_attribute_is_dropped() {
        let mut has_domain = false;
        let v = "sid=1; \tDomain = .evil.example; Path=/";
        for part in v.split(';').skip(1) {
            let attr_name = part
                .split_once('=')
                .map(|(n, _)| n)
                .unwrap_or(part)
                .trim_matches(|c: char| c.is_ascii_whitespace());
            if attr_name.eq_ignore_ascii_case("domain") {
                has_domain = true;
                break;
            }
        }
        assert!(has_domain);
    }

    #[test]
    fn traces_never_carry_a_query() {
        assert_eq!(redacted_uri(&"/sync?token=s3cret&appVersion=1".parse().unwrap()), "/sync?<redacted>");
        assert_eq!(redacted_uri(&"/api/items".parse().unwrap()), "/api/items");
    }

    #[test]
    fn scripts_see_no_cookie_proxy_credential_or_host_token() {
        let mut headers = axum::http::HeaderMap::new();
        headers.insert("authorization", "Bearer app-session".parse().unwrap());
        headers.insert("cookie", "sid=1".parse().unwrap());
        headers.insert("proxy-authorization", "Basic eA==".parse().unwrap());
        headers.insert("x-custom", "kept".parse().unwrap());
        let app_route = script_headers(&headers, false, false);
        assert_eq!(app_route.get("authorization").and_then(|v| v.as_str()), Some("Bearer app-session"));
        assert_eq!(app_route.get("x-custom").and_then(|v| v.as_str()), Some("kept"));
        assert!(!app_route.contains_key("cookie") && !app_route.contains_key("proxy-authorization"));
        let host_route = script_headers(&headers, true, false);
        assert!(!host_route.contains_key("authorization"));
        assert!(host_route.contains_key("x-custom"));
    }

    // ── Over an open sync socket ──

    /// A sync socket opened with a ticket, its `auth_ok` read.
    async fn open_socket(addr: SocketAddr) -> tokio::net::TcpStream {
        let (_, issued) = ticket(addr, None).await;
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream.write_all(format!(
            "GET /sync?ticket={} HTTP/1.1\r\nHost: {}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            issued.unwrap(), addr).as_bytes()).await.unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            let mut byte = [0u8; 1];
            stream.read_exact(&mut byte).await.unwrap();
            head.push(byte[0]);
        }
        assert!(head.starts_with(b"HTTP/1.1 101"), "{}", String::from_utf8_lossy(&head));
        let (_, first) = read_frame(&mut stream).await;
        assert!(String::from_utf8_lossy(&first).contains("auth_ok"));
        stream
    }

    /// One frame as a client sends it: masked, `length` as its header says
    /// (the payload may be shorter, or absent).
    fn client_frame(opcode: u8, payload: &[u8], length: usize, masked: bool) -> Vec<u8> {
        let mut frame = vec![0x80 | opcode];
        let mask_bit = if masked { 0x80 } else { 0 };
        match length {
            0..=125 => frame.push(mask_bit | length as u8),
            126..=0xFFFF => {
                frame.push(mask_bit | 126);
                frame.extend_from_slice(&(length as u16).to_be_bytes());
            }
            _ => {
                frame.push(mask_bit | 127);
                frame.extend_from_slice(&(length as u64).to_be_bytes());
            }
        }
        let key = [0x12, 0x34, 0x56, 0x78];
        if masked {
            frame.extend_from_slice(&key);
        }
        frame.extend(payload.iter().enumerate().map(|(i, b)| if masked { b ^ key[i % 4] } else { *b }));
        frame
    }

    async fn send_text(stream: &mut tokio::net::TcpStream, text: &str) {
        stream.write_all(&client_frame(0x1, text.as_bytes(), text.len(), true)).await.unwrap();
    }

    /// The next frame the host sends (unmasked): its opcode and payload.
    async fn read_frame<R: tokio::io::AsyncRead + Unpin>(stream: &mut R) -> (u8, Vec<u8>) {
        let read = async {
            let mut head = [0u8; 2];
            stream.read_exact(&mut head).await.unwrap();
            let length = match head[1] & 0x7F {
                126 => {
                    let mut n = [0u8; 2];
                    stream.read_exact(&mut n).await.unwrap();
                    u16::from_be_bytes(n) as usize
                }
                127 => {
                    let mut n = [0u8; 8];
                    stream.read_exact(&mut n).await.unwrap();
                    u64::from_be_bytes(n) as usize
                }
                n => n as usize,
            };
            let mut payload = vec![0u8; length];
            stream.read_exact(&mut payload).await.unwrap();
            (head[0] & 0x0F, payload)
        };
        tokio::time::timeout(std::time::Duration::from_secs(10), read).await.expect("no frame came")
    }

    /// The next text message the host sends, as JSON, passing over pings.
    async fn read_message(stream: &mut tokio::net::TcpStream) -> serde_json::Value {
        loop {
            let (opcode, payload) = read_frame(stream).await;
            match opcode {
                0x1 => return serde_json::from_slice(&payload).unwrap(),
                0x9 | 0xA => continue,
                other => panic!("opcode {other}: {}", String::from_utf8_lossy(&payload)),
            }
        }
    }

    /// The code of the Close frame the host ends with, passing over what comes first.
    async fn close_code<R: tokio::io::AsyncRead + Unpin>(stream: &mut R) -> u16 {
        loop {
            let (opcode, payload) = read_frame(stream).await;
            if opcode == 0x8 {
                return u16::from_be_bytes([payload[0], payload[1]]);
            }
        }
    }

    /// A frame the WebSocket layer refuses ends the socket with a Close frame
    /// that says why. It used to be passed over (a binary message, which the
    /// client then waited on for an answer), or closed as a normal closure
    /// (1000), and a message over the limit got no Close frame at all.
    #[tokio::test]
    async fn a_frame_the_socket_refuses_closes_it_with_a_code_that_says_why() {
        let addr = serve(app(serde_json::json!({})), false).await;
        for (frame, code) in [
            (client_frame(0x2, b"{}", 2, true), 1003),
            (client_frame(0x1, &[0xFF, 0xFE, 0x7B], 3, true), 1007),
            // Only the header: the length alone is refused.
            (client_frame(0x1, b"", MAX_WS_MESSAGE_SIZE + 1, true), 1009),
            (client_frame(0x1, b"{}", 2, false), 1002),
        ] {
            let mut stream = open_socket(addr).await;
            stream.write_all(&frame).await.unwrap();
            assert_eq!(close_code(&mut stream).await, code);
        }
        // A whole message over the limit, still being sent when the host
        // refuses it: the Close frame reaches the client all the same.
        let stream = open_socket(addr).await;
        let (mut read, mut write) = stream.into_split();
        let payload = vec![b'x'; MAX_WS_MESSAGE_SIZE + 1024];
        let sending = tokio::spawn(async move {
            let _ = write.write_all(&client_frame(0x1, &payload, payload.len(), true)).await;
            write
        });
        assert_eq!(close_code(&mut read).await, 1009);
        sending.abort();
    }

    /// A host too busy to take a pull says so, names the collections, and
    /// says when to ask again; one too busy for a push answers `sync_retry`
    /// with its ops. Both used to be an `error` naming nothing: the client
    /// never asked for the pull again, and took any such error for its pushes.
    #[tokio::test]
    async fn a_busy_host_says_which_pull_to_ask_for_again_and_which_ops_to_send_again() {
        let ctx = app(serde_json::json!({"syncPermits": 4}));
        let addr = serve(ctx.clone(), false).await;
        let mut stream = open_socket(addr).await;
        let held = ctx.sync_manager.sync_permits.clone().acquire_many_owned(4).await.unwrap();
        send_text(&mut stream, r#"{"type":"sync_pull","collections":["notes","tags"]}"#).await;
        let refused = read_message(&mut stream).await;
        assert_eq!(refused["type"], "error");
        assert_eq!(refused["for"], "pull");
        assert_eq!(refused["collections"], serde_json::json!(["notes", "tags"]));
        assert!(refused["retryAfter"].as_u64().is_some_and(|s| s > 0), "{refused}");
        send_text(&mut stream, r#"{"type":"sync_push","ops":[{"id":"o1","collection":"notes","operation":"create","recordId":"n1","data":{}},{"id":"o2","collection":"notes","operation":"create","recordId":"n2","data":{}}]}"#).await;
        let retry = read_message(&mut stream).await;
        assert_eq!(retry["type"], "sync_retry");
        assert_eq!(retry["opIds"], serde_json::json!(["o1", "o2"]));
        drop(held);
        send_text(&mut stream, r#"{"type":"sync_pull","collections":["notes"]}"#).await;
        assert_eq!(read_message(&mut stream).await["type"], "sync_state");
    }

    /// A client is sent the changes of the collections it subscribed to, and
    /// of those it pushes to after; the host used to ignore `subscribe`.
    #[tokio::test]
    async fn a_client_is_sent_the_collections_it_subscribed_to() {
        let addr = serve(app(serde_json::json!({})), false).await;
        let mut a = open_socket(addr).await;
        let mut b = open_socket(addr).await;
        send_text(&mut a, r#"{"type":"subscribe","collections":["notes"]}"#).await;
        // Answered in order: once the pull is, the subscription is read.
        send_text(&mut a, r#"{"type":"sync_pull","collections":["notes"]}"#).await;
        assert_eq!(read_message(&mut a).await["type"], "sync_state");
        let create = |id: &str, collection: &str| format!(
            r#"{{"type":"sync_push","ops":[{{"id":"{id}","collection":"{collection}","operation":"create","recordId":"{id}","data":{{}}}}]}}"#);
        send_text(&mut b, &create("s1", "secrets")).await;
        assert_eq!(read_message(&mut b).await["type"], "sync_ack");
        send_text(&mut b, &create("n1", "notes")).await;
        assert_eq!(read_message(&mut b).await["type"], "sync_ack");
        let told = read_message(&mut a).await;
        assert_eq!(told["ops"][0]["recordId"], "n1", "{told}");
        // a writes to secrets: from now on it is sent them.
        send_text(&mut a, &create("s2", "secrets")).await;
        assert_eq!(read_message(&mut a).await["type"], "sync_ack");
        send_text(&mut b, &create("s3", "secrets")).await;
        let told = read_message(&mut a).await;
        assert_eq!(told["ops"][0]["recordId"], "s3", "{told}");
    }

    #[tokio::test]
    async fn multi_tenant_v2_container_serves_frontend_and_runs_php_in_zipp_safe_sandbox() {
        let root = crate::test_dirs::temp_path("softn-v2-multi", "");
        let bundle = root.join("bundles").join("brew");
        std::fs::create_dir_all(bundle.join("public")).unwrap();
        std::fs::create_dir_all(bundle.join("server/public")).unwrap();
        std::fs::create_dir_all(bundle.join("server/migrations")).unwrap();
        let manifest = serde_json::json!({
            "engine": 2,
            "id": "brew",
            "name": "Brew Multi",
            "version": "1.0.0",
            "main": "public/index.html",
            "frontendRoot": "public",
            "backend": {
                "runtime": "php",
                "entry": "server/public/index.php",
                "mode": "api",
                "routes": ["/api/"]
            },
            "databases": [
                {
                    "name": "app",
                    "engine": "sqlite",
                    "file": "app.db",
                    "seedSql": "server/migrations/001.sql",
                    "persist": true
                }
            ]
        });
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
        std::fs::write(bundle.join("public/index.html"), b"<!doctype html><h1>Brew Multi</h1>").unwrap();
        std::fs::write(
            bundle.join("server/migrations/001.sql"),
            b"CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);",
        )
        .unwrap();
        std::fs::write(
            bundle.join("server/public/index.php"),
            br#"<?php
header('Content-Type: application/json');
$pdo = new PDO('sqlite:app');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true) ?: [];
    $stmt = $pdo->prepare('INSERT INTO items (name) VALUES (?)');
    $stmt->execute([$data['name'] ?? 'unnamed']);
    http_response_code(201);
    echo json_encode(['created' => $data['name'] ?? 'unnamed']);
} else {
    $rows = $pdo->query('SELECT id, name FROM items ORDER BY id')->fetchAll(PDO::FETCH_ASSOC);
    echo json_encode(['items' => $rows]);
}
"#,
        )
        .unwrap();

        let manager = TenantManager::load(&root.join("bundles"), Some(&root.join("data")), Some(1), false).unwrap();
        let ids = manager.tenant_ids();
        assert_eq!(ids, vec!["brew"], "unexpected tenants: {ids:?}");
        assert!(manager.get("brew").unwrap().container_backend.is_some(), "container_backend was None!");
        let (conn_tx, conn_rx) = tokio::sync::mpsc::channel::<()>(1);
        std::mem::forget(conn_rx);
        let router = build_multi_tenant_router(manager, &test_options(false), conn_tx);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(serve_router(listener, router, HEADER_READ_TIMEOUT, std::future::pending()));

        async fn send_http(addr: SocketAddr, req: &str) -> (u16, String) {
            let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
            s.write_all(req.as_bytes()).await.unwrap();
            let mut buf = Vec::new();
            s.read_to_end(&mut buf).await.unwrap();
            let text = String::from_utf8_lossy(&buf).to_string();
            let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
            let status = head
                .lines()
                .next()
                .and_then(|l| l.split_whitespace().nth(1))
                .and_then(|c| c.parse::<u16>().ok())
                .unwrap_or(0);
            (status, body.to_string())
        }

        // 1. Static frontend served from frontendRoot (both `/brew/` and `/brew`).
        let (st, html) = send_http(addr, &format!("GET /brew/ HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert_eq!(st, 200, "GET /brew/ failed: {html}");
        assert!(html.contains("Brew Multi"), "{html}");
        let (st_no_slash, html2) = send_http(addr, &format!("GET /brew HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert_eq!(st_no_slash, 200, "GET /brew failed: {html2}");
        assert!(html2.contains("Brew Multi"), "{html2}");

        // 2. Client manifest redacts backend & databases.
        let (st, mf) = send_http(addr, &format!("GET /brew/manifest.json HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert_eq!(st, 200);
        let parsed: serde_json::Value = serde_json::from_str(&mf).unwrap();
        assert!(parsed.get("backend").is_none(), "{mf}");
        assert!(parsed.get("databases").is_none(), "{mf}");

        // 3. Backend source & SQL migrations blocked.
        let (st_php, _) = send_http(addr, &format!("GET /brew/server/public/index.php HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert!(st_php == 403 || st_php == 404, "php leaked: {st_php}");
        let (st_sql, _) = send_http(addr, &format!("GET /brew/server/migrations/001.sql HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n")).await;
        assert!(st_sql == 403 || st_sql == 404, "sql leaked: {st_sql}");

        // 4. Foreign Origin rejected 403 on backend API.
        let post_body = r#"{"name":"Flat White"}"#;
        let (st_evil, _) = send_http(
            addr,
            &format!(
                "POST /brew/api/items HTTP/1.1\r\nHost: {addr}\r\nOrigin: https://evil.example\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                post_body.len(),
                post_body
            ),
        )
        .await;
        assert_eq!(st_evil, 403);

        // 5. Same-origin browser POST executes PHP inside ZIPP safe-sandbox and persists to WAL SQLite.
        let (st_post, post_resp) = send_http(
            addr,
            &format!(
                "POST /brew/api/items HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                post_body.len(),
                post_body
            ),
        )
        .await;
        assert_eq!(st_post, 201, "{post_resp}");
        assert!(post_resp.contains("Flat White"), "{post_resp}");

        // 6. GET reads back the persisted WAL SQLite row.
        let (st_get, get_resp) = send_http(addr, &format!("GET /brew/api/items HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\nConnection: close\r\n\r\n")).await;
        assert_eq!(st_get, 200, "{get_resp}");
        let list: serde_json::Value = serde_json::from_str(&get_resp).unwrap();
        assert_eq!(list["items"][0]["name"], "Flat White");
    }
}
