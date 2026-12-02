use crate::bridges::{db::NativeDbBridge, env::NativeEnvBridge, fs::NativeFsBridge, http::NativeHttpBridge};
use crate::bundle::{self, ServerManifest};
use crate::container_backend::ContainerBackendRuntime;
use crate::pool::ServerDb;
use crate::runtime::{BridgeSet, ServerRuntime};
use crate::sync::SyncManager;
use std::path::PathBuf;
use std::sync::Arc;

#[allow(dead_code)]
pub struct AppContext {
    pub manifest: ServerManifest,
    pub bundle_path: PathBuf,
    pub data_dir: PathBuf,
    pub db: ServerDb,
    pub runtime: Option<Arc<ServerRuntime>>,
    /// Embedded v2 container backend executed inside the ZIPP `safe-sandbox` VM.
    pub container_backend: Option<Arc<ContainerBackendRuntime>>,
    pub sync_manager: Arc<SyncManager>,
    /// Auth token for API routes (same token used for sync).
    /// Stored here for quick access in the API auth middleware.
    pub auth_token: Option<String>,
    /// Shutdown signal — when `true` is sent, WebSocket connections should
    /// send a clean Close frame and disconnect before the process exits.
    pub shutdown: tokio::sync::watch::Sender<bool>,
    /// Per-address allowance for the app's routes (see bundle::requests_per_minute).
    pub api_limiter: Option<Arc<crate::limiter::AddressLimiter>>,
}

impl AppContext {
    pub fn load(bundle_path: PathBuf, data_dir: Option<PathBuf>, workers: Option<usize>, allow_all_capabilities: bool) -> Result<Arc<Self>, String> {
        let bundle_path = std::fs::canonicalize(&bundle_path)
            .map_err(|e| format!("Invalid bundle path: {}", e))?;

        // If the path is a .softn ZIP file, extract it first
        let bundle_path = if bundle_path.is_file() {
            let ext = bundle_path.extension().and_then(|e| e.to_str()).unwrap_or("");
            if ext == "softn" || ext == "zip" {
                bundle::extract_softn_zip(&bundle_path)?
            } else {
                return Err(format!("Unsupported file type: .{}", ext));
            }
        } else {
            bundle_path
        };

        let manifest = bundle::load_manifest(&bundle_path)?;
        if manifest.server.as_ref().is_some_and(|s| s.requires.is_some()) && data_dir.is_none() {
            return Err("API v1 apps require an explicit operator --data-dir".into());
        }
        tracing::info!("Loaded app: {} v{}", manifest.name, manifest.version);

        // Data directory: prefer explicit --data-dir, then platform data dir,
        // then fall back to a sibling directory alongside the bundle.
        // Placing data alongside (not inside) the bundle prevents accidentally
        // packaging live databases/files when zipping the bundle directory.
        let data_dir = data_dir.unwrap_or_else(|| {
            if let Some(base) = dirs::data_dir() {
                // Use the manifest `id` (e.g. "com.mybrand.appname") if provided
                // — it's stable across moves/renames and globally unique by
                // convention. Fall back to name + path-hash for unnamed bundles,
                // with a warning since this is volatile (moving the bundle creates
                // a new empty database, appearing as data loss).
                if let Some(ref id) = manifest.id {
                    base.join("softn").join(crate::util::directory_name(id))
                } else {
                    tracing::warn!(
                        "No 'id' in manifest — data directory is derived from the bundle path. \
                         Moving or renaming the .softn file will create a new database. \
                         Add an 'id' field (e.g. \"com.yourname.{}\") to manifest.json for stable data storage.",
                        manifest.name
                    );
                    use sha2::Digest;
                    let path_hash = sha2::Sha256::digest(bundle_path.to_string_lossy().as_bytes());
                    let short_hash: String = path_hash.iter().take(6).map(|b| format!("{:02x}", b)).collect();
                    base.join("softn").join(format!("{}-{}", manifest.name, short_hash))
                }
            } else {
                // parent() returns "" for bare filenames like "app.softn",
                // which would create an invalid path. Default to "." (cwd).
                let base = bundle_path.parent()
                    .filter(|p| !p.as_os_str().is_empty())
                    .unwrap_or_else(|| std::path::Path::new("."))
                    .to_path_buf();
                base.join(format!("{}-data", manifest.name))
            }
        });
        std::fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create data dir: {}", e))?;
        let private_backend = crate::private_backend::PrivateBackend::load(&manifest, &bundle_path, &data_dir)?;

        // Open XDB (writer) and create a read-only connection pool.
        // Read pool size: 2x CPUs, capped at 32. SQLite WAL reads are fast and
        // non-blocking, but under high concurrency (HTTP + WebSocket sync_pull)
        // a larger pool prevents simple reads from queuing behind long queries.
        let db_path = data_dir.join(if manifest.server.as_ref().is_some_and(|s| s.requires.is_some()) {
            "xdb.sqlite".to_string()
        } else { format!("{}.sqlite", manifest.name) });
        crate::bridges::sql::reject_symlink(&db_path)?;
        let shared_db = xdb::create_shared_db(db_path.clone())
            .map_err(|e| format!("Failed to open DB: {}", e))?;
        let read_pool_size = manifest.config.as_ref()
            .and_then(|c| c.get("server"))
            .and_then(|s| s.get("readPoolSize"))
            .and_then(|v| v.as_u64())
            .map(|n| (n as u32).clamp(2, 128))
            .unwrap_or_else(|| {
                std::thread::available_parallelism()
                    .map(|n| (n.get() * 2).min(32) as u32)
                    .unwrap_or(8)
            });
        let db = ServerDb::new(shared_db, &db_path, read_pool_size)?;
        tracing::info!("Database opened (read pool: {} connections)", read_pool_size);

        // Auth token: prefer SOFTN_AUTH_TOKEN env var (avoids embedding secrets
        // in distributable bundles), fall back to manifest config.server.auth_token.
        let auth_token = std::env::var("SOFTN_AUTH_TOKEN").ok()
            .filter(|s| !s.is_empty())
            .or_else(|| bundle::manifest_auth_token(&manifest));
        if auth_token.is_some() && std::env::var("SOFTN_AUTH_TOKEN").ok().filter(|s| !s.is_empty()).is_some() {
            tracing::info!("Auth token loaded from SOFTN_AUTH_TOKEN environment variable");
        }
        if auth_token.is_none() && manifest.server.as_ref().is_some_and(|s|
            s.requires.is_some() && s.routes.as_ref().is_some_and(|routes|
                routes.iter().any(|r| r.authorization == Some(bundle::AuthorizationMode::HostToken)))) {
            return Err("A host-token route requires an operator authentication token".into());
        }
        let sync_auth = bundle::sync_auth(&manifest, auth_token.clone(), std::env::var("SOFTN_SYNC_TOKEN").ok())?;

        // The sync stream, made first: the script's `db` bridge announces the
        // server's own writes in it, and the sync manager, made after the
        // runtime, reads its connections from it.
        let stream = crate::sync::sync_stream();

        // Load and run server scripts (skip when `server` only carries config such as `sync.enabled: false`)
        let runtime = if let Some(server) = manifest.server.as_ref().filter(|s| {
            s.entry.is_some()
                || s.scripts.as_ref().is_some_and(|v| !v.is_empty())
                || s.routes.as_ref().is_some_and(|v| !v.is_empty())
                || bundle_path.join("server/main.logic").is_file()
        }) {
            let source = bundle::load_server_scripts(&bundle_path, server)?;
            tracing::info!("Loaded server scripts ({} bytes)", source.len());

            let db_for_factory = db.clone();
            let stream_for_factory = stream.clone();
            let fs_root = data_dir.join("files");
            if std::fs::symlink_metadata(&fs_root).is_ok_and(|m| m.file_type().is_symlink()) {
                return Err("Refusing symlinked files directory".into());
            }
            std::fs::create_dir_all(&fs_root)
                .map_err(|e| format!("Failed to create files dir: {}", e))?;
            let fs_root_for_factory = fs_root.clone();
            let fs_quota = crate::bridges::fs::FsQuota::new();

            // bridge_factory is Fn (not FnOnce) — called once per worker thread.
            // Each worker gets its own bridge instances but shares the same DB (Arc).
            // Worker count: prefer CLI --workers, then manifest config, then auto-detect.
            let configured_workers = workers.or_else(|| {
                manifest.config.as_ref()
                    .and_then(|c| c.get("server"))
                    .and_then(|s| s.get("workers"))
                    .and_then(|v| v.as_u64())
                    .map(|n| n as usize)
            });

            // Capability permissions: secure-by-default.
            // When a permissions block is present, capabilities are granted
            // explicitly (http: true, fs: true). When the permissions block
            // is missing, sensitive capabilities (http, fs) are DENIED unless
            // the operator explicitly opts in via --allow-all-capabilities or
            // SOFTN_ALLOW_ALL_CAPABILITIES=1. This prevents untrusted bundles
            // from silently gaining network/filesystem access by simply
            // omitting the permissions block.
            let permissions = server.permissions.as_ref();
            let allow_http = if server.requires.is_some() { false } else if permissions.is_none() && allow_all_capabilities {
                true
            } else {
                permissions
                    .and_then(|p| p.get("http"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
            };
            let allow_fs = if server.requires.is_some() { false } else if permissions.is_none() && allow_all_capabilities {
                true
            } else {
                permissions
                    .and_then(|p| p.get("fs"))
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
            };

            if permissions.is_none() && !allow_all_capabilities {
                tracing::warn!(
                    "No server.permissions block — http and fs bridges disabled by default. \
                     Add a permissions block to manifest.json or use --allow-all-capabilities \
                     (SOFTN_ALLOW_ALL_CAPABILITIES=1) for trusted bundles."
                );
            }
            tracing::info!(
                "Capabilities: db=always, env=always, http={}, fs={}",
                allow_http, allow_fs
            );

            let app_config = bundle::app_config(&manifest);
            // Share one HTTP agent (connection pool + TLS roots) and one FS quota guard across workers of this app.
            let shared_http = if allow_http { Some(NativeHttpBridge::new()) } else { None };
            let rt = ServerRuntime::new(move || BridgeSet {
                db: Some(Box::new(NativeDbBridge::with_stream(db_for_factory.clone(), stream_for_factory.clone()))),
                http: shared_http.clone().map(|h| Box::new(h) as Box<dyn crate::bridges::HttpBridge>),
                fs: if allow_fs { Some(Box::new(NativeFsBridge::with_quota(fs_root_for_factory.clone(), fs_quota.clone()))) } else { None },
                // env is always enabled (provides console.log via env.log)
                env: Some(Box::new(NativeEnvBridge)),
                sql: private_backend.sql(),
                crypto: private_backend.crypto.clone(),
                allow_time: private_backend.time,
                development: private_backend.development,
                allow_photos: private_backend.photos,
                app_config: app_config.clone(),
            }, configured_workers)?;

            // Initialize all worker threads with the same source
            rt.init(source)?;
            tracing::info!("Server scripts initialized");

            // Validate that all manifest route handlers exist in the script
            if let Some(routes) = server.routes.as_ref() {
                for route in routes {
                    if !rt.has_function(&route.handler) {
                        return Err(format!(
                            "Route {} {} references handler '{}' which is not defined in the script",
                            route.method, route.path, route.handler
                        ));
                    }
                }
            }

            // Call onStart if defined
            if rt.has_function("onStart") {
                match rt.call("onStart", vec![]) {
                    Ok(_) => tracing::info!("onStart() completed"),
                    Err(e) => return Err(format!("onStart() failed: {e}")),
                }
            }

            Some(rt)
        } else {
            None
        };

        // Embedded v2 container backend (PHP / Rust / JS / TS / Python) — 100% ZIPP safe-sandbox
        let container_backend = ContainerBackendRuntime::load(&manifest, &bundle_path, &data_dir, workers)?;

        // Sync limits — tunable via manifest config.server for small VPS
        // deployments where the auto-detected CPU-based defaults may not fit.
        let sync_manager = SyncManager::with_stream(
            db.clone(), runtime.clone(), sync_auth,
            db_path.clone(), crate::sync::SyncSettings::from_manifest(&manifest, false),
            stream,
        );
        let (shutdown, _) = tokio::sync::watch::channel(false);
        let api_limiter = bundle::requests_per_minute(&manifest).map(|n| Arc::new(crate::limiter::AddressLimiter::per_minute(n)));

        Ok(Arc::new(Self {
            manifest,
            bundle_path,
            data_dir,
            db,
            runtime,
            container_backend,
            sync_manager,
            auth_token,
            shutdown,
            api_limiter,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_handlers_and_startup_faults_prevent_readiness() {
        let root = crate::test_dirs::temp_path("softn-readiness", "");
        let bundle = root.join("bundle");
        std::fs::create_dir_all(bundle.join("server")).unwrap();
        let script = bundle.join("server/main.logic");
        let mut manifest = serde_json::json!({"id":"com.example.startup", "name":"Startup", "version":"1",
            "config":{"server":{"workers":1,"readPoolSize":2}},
            "server":{"entry":"server/main.logic","routes":[{"method":"GET","path":"/api/test","handler":"missing"}]}});
        std::fs::write(&script, "function onStart() {}").unwrap();
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
        let error = AppContext::load(bundle.clone(), Some(root.join("data")), Some(1), false).err().unwrap();
        assert!(error.contains("not defined"));
        manifest["server"]["routes"] = serde_json::json!([]);
        std::fs::write(bundle.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
        std::fs::write(script, "function onStart() { throw new Error('startup failed'); }").unwrap();
        let error = AppContext::load(bundle, Some(root.join("data2")), Some(1), false).err().unwrap();
        assert!(error.contains("onStart() failed"));
    }
}
