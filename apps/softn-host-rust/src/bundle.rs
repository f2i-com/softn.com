use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
pub struct ServerManifest {
    pub name: String,
    pub version: String,
    /// Stable unique identifier for data directory isolation (e.g.
    /// "com.mybrand.appname"). If provided, the data directory is keyed by
    /// this value instead of a volatile hash of the bundle's filesystem path.
    /// Without this, moving the `.softn` file to a different folder changes
    /// the path hash and creates a new empty database, appearing as data loss.
    pub id: Option<String>,
    pub main: Option<String>,
    /// Container engine generation (`2` for SoftN v2 Web App Containers).
    pub engine: Option<u32>,
    /// Explicit web container opt-in flag (`"container": true`).
    pub container: Option<bool>,
    /// Optional directory prefix for frontend static files (e.g. `"public"` or `"app/dist"`).
    #[serde(rename = "frontendRoot")]
    pub frontend_root: Option<String>,
    /// Whether the initial HTML document is rendered dynamically by the container backend.
    #[serde(rename = "ssrEntry")]
    pub ssr_entry: Option<bool>,
    /// Embedded v2 container backend executed inside the ZIPP `safe-sandbox` VM.
    pub backend: Option<ContainerBackendConfig>,
    /// Declarative SQLite databases backing a v2 container app.
    pub databases: Option<Vec<ContainerDatabaseConfig>>,
    pub files: Option<HashMap<String, Vec<String>>>,
    pub server: Option<ServerBlock>,
    pub config: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ContainerBackendConfig {
    /// Target ZIPP sandbox runtime: `"php"`, `"rust"`, `"javascript"`, `"typescript"`, or `"python"`.
    pub runtime: String,
    /// Entry file inside the bundle (e.g. `"backend/public/index.php"`, `"backend/server.js"`).
    pub entry: String,
    /// Optional directory prefix containing backend source files (e.g. `"backend"`, `"server"`).
    pub root: Option<String>,
    /// `"api"` (static frontend + API routes) or `"ssr"` (backend renders HTML + API).
    pub mode: Option<String>,
    /// Path prefixes routed to this backend (defaults to `["/api/", "/ws"]` in api mode, `["/"]` in ssr mode).
    pub routes: Option<Vec<String>>,
    /// External origins intercepted in browser mode (informational on server).
    #[serde(rename = "interceptOrigins")]
    #[allow(dead_code)]
    pub intercept_origins: Option<Vec<String>>,
    /// Environment variables passed to the sandboxed backend VM.
    pub env: Option<HashMap<String, String>>,
    /// For PHP backends: `"sapi"` (shared-nothing per request, default) or `"worker"`.
    #[serde(rename = "phpMode")]
    #[allow(dead_code)]
    pub php_mode: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ContainerDatabaseConfig {
    pub name: String,
    pub engine: Option<String>,
    pub file: Option<String>,
    #[serde(rename = "seedSql")]
    pub seed_sql: Option<String>,
    #[serde(rename = "seedJson")]
    pub seed_json: Option<serde_json::Value>,
    #[allow(dead_code)]
    pub persist: Option<bool>,
    /// The version the database is at once its migrations have run. Read, as `migrations` is, by
    /// `container_backend.rs`, which passes over what the browser's container passes over.
    #[serde(rename = "schemaVersion")]
    pub schema_version: Option<serde_json::Value>,
    /// `[{ "version": 2, "file": "migrations/002.sql" } | { "version": 2, "sql": "…" }]`.
    pub migrations: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServerBlock {
    pub entry: Option<String>,
    pub scripts: Option<Vec<String>>,
    pub routes: Option<Vec<RouteDefinition>>,
    #[allow(dead_code)]
    pub permissions: Option<serde_json::Value>,
    pub requires: Option<ServerRequirements>,
    pub database: Option<PrivateDatabase>,
    pub sync: Option<SyncConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ServerRequirements {
    #[serde(rename = "apiVersion")]
    pub api_version: u32,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrivateDatabase {
    pub kind: String,
    pub migrations: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SyncConfig { pub enabled: bool }

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum AuthorizationMode { #[default] HostToken, Application, Anonymous }

#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TransactionMode { #[default] None, Read, Write }

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RouteDefinition {
    pub method: String,
    pub path: String,
    pub handler: String,
    /// If true, this route does not require auth even when `auth_token` is set.
    /// Defaults to false (authenticated). Use for public-facing endpoints like
    /// webhooks or health checks exposed through the script layer.
    #[serde(default)]
    pub public: bool,
    #[serde(default)]
    pub authorization: Option<AuthorizationMode>,
    #[serde(default)]
    pub transaction: TransactionMode,
    /// Per-route JSON body limit, also bounded by config.server.maxBodySize.
    #[serde(default, rename = "maxBodySize")]
    pub max_body_size: Option<usize>,
    /// A GET route clients poll: a 200 carries an `ETag` and
    /// `X-SoftN-Poll-Interval`, and a matching `If-None-Match` is a 304 (the
    /// handler still runs, so revocation is never skipped). As on the PHP host.
    #[serde(default)]
    pub poll: Option<bool>,
    /// `"photo"`: the body's `data_url` is sanitized by the host before the
    /// handler runs and handed over as `req.upload` (`{sanitized, image,
    /// thumbnail}`), with an empty body. POST only; needs `photos`. As on the
    /// PHP host.
    #[serde(default)]
    pub upload: Option<String>,
}

/// The app's own settings, `config.app`, which a server script reads at the
/// top level of `softn.config` (as on the PHP host). Null unless it is an
/// object. Nothing here is secret: `config` is part of the manifest every
/// client is served.
pub fn app_config(manifest: &ServerManifest) -> serde_json::Value {
    manifest.config.as_ref()
        .and_then(|c| c.get("app"))
        .filter(|app| app.is_object())
        .cloned()
        .unwrap_or(serde_json::Value::Null)
}

/// Requests a minute one client address may make to the app's routes:
/// `config.server.requestsPerMinute`, else 120 for an API v1 app (the PHP
/// host's fixed limit, so the shared contract behaves alike) and no limit for
/// a legacy bundle, whose clients (a polling game table) were never held to
/// one. 0 turns it off.
pub fn requests_per_minute(manifest: &ServerManifest) -> Option<u32> {
    let configured = manifest.config.as_ref()
        .and_then(|c| c.get("server"))
        .and_then(|s| s.get("requestsPerMinute"))
        .and_then(|v| v.as_u64());
    let api_v1 = manifest.server.as_ref().is_some_and(|s| s.requires.is_some()) || manifest.backend.is_some();
    match configured {
        Some(0) => None,
        Some(n) => Some(n.min(u64::from(u32::MAX)) as u32),
        None if api_v1 => Some(120),
        None => None,
    }
}

/// Default request-body limit for a route that declares none (the PHP host's
/// default is 256 KB; this host has always allowed 2 MiB).
pub const DEFAULT_BODY_LIMIT: usize = 2 * 1024 * 1024;
/// Maximum allowed size of a bundle's `manifest.json` (1 MiB).
pub const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
/// The body a photo upload route may carry by default: a 4 MB image as base64
/// plus its JSON wrapper, as on the PHP host.
pub const PHOTO_UPLOAD_BODY_LIMIT: usize = 5_600_100;
/// The most any route may accept.
pub const MAX_BODY_LIMIT: usize = 16 * 1024 * 1024;

/// How long a request's whole body may take to arrive, by default. The
/// largest body a route may accept (16 MiB) needs about 280 KB/s over this; a
/// photo upload (5.6 MB) about 95 KB/s.
pub const DEFAULT_BODY_TIMEOUT_SECS: u64 = 60;
/// The longest `config.server.bodyTimeoutSeconds` may set.
pub const MAX_BODY_TIMEOUT_SECS: u64 = 600;

/// How long a request's whole body may take to arrive, from when its headers
/// were read: `config.server.bodyTimeoutSeconds`, else 60 seconds. Past it the
/// request is answered 408 and the connection closed, however steadily the
/// bytes were coming.
pub fn body_timeout(manifest: &ServerManifest) -> std::time::Duration {
    let seconds = manifest.config.as_ref()
        .and_then(|c| c.get("server"))
        .and_then(|s| s.get("bodyTimeoutSeconds"))
        .and_then(|v| v.as_u64())
        .unwrap_or(DEFAULT_BODY_TIMEOUT_SECS)
        .clamp(1, MAX_BODY_TIMEOUT_SECS);
    std::time::Duration::from_secs(seconds)
}

/// The body `route` accepts: the smaller of its own `maxBodySize` and the
/// app's `config.server.maxBodySize` when either is declared, else the
/// default (larger for a photo upload). The PHP host's rule, with this host's
/// own default and ceiling.
pub fn route_body_limit(route: &RouteDefinition, manifest: &ServerManifest) -> usize {
    let app = manifest.config.as_ref()
        .and_then(|c| c.get("server"))
        .and_then(|s| s.get("maxBodySize"))
        .and_then(|v| v.as_u64())
        .map(|n| n as usize);
    let declared: Vec<usize> = route.max_body_size.into_iter().chain(app).collect();
    let limit = declared.into_iter().min().unwrap_or(if route.upload.is_some() {
        PHOTO_UPLOAD_BODY_LIMIT
    } else {
        DEFAULT_BODY_LIMIT
    });
    limit.min(MAX_BODY_LIMIT)
}

/// The token a bundle's manifest sets in `config.server`, under `auth_token`
/// or `authToken`. `client_manifest` has always redacted both spellings, but
/// the server read only the first, so a manifest using the second ran with
/// no authentication at all. `validate_server_config` has already refused
/// empty, non-string and conflicting values.
pub fn manifest_auth_token(manifest: &ServerManifest) -> Option<String> {
    let server = manifest.config.as_ref()?.get("server")?;
    server
        .get("auth_token")
        .or_else(|| server.get("authToken"))
        .and_then(|v| v.as_str())
        .map(String::from)
}

/// The sync-only token: `from_env` when the operator set one, else the
/// manifest's `config.server.token`, the field an app's browsers send. It opens
/// `/sync` and `/sync/ticket` and nothing else (`SyncAuth`), and is refused
/// when it is the operator's token, which a browser must never hold.
pub fn sync_auth(
    manifest: &ServerManifest,
    operator: Option<String>,
    from_env: Option<String>,
) -> Result<crate::sync::SyncAuth, String> {
    let sync = from_env.filter(|s| !s.is_empty()).or_else(|| {
        manifest.config.as_ref()?.get("server")?.get("token")?.as_str().map(String::from)
    });
    crate::sync::SyncAuth::new(operator, sync)
}

/// Check the `config.server` keys the host reads, so a wrong type is a clear
/// startup error rather than a silent default: `"auth_token": 123` used to
/// start with no authentication, `"maxBodySize": 0` refused every body, and
/// `"allowedOrigins": ["*"]` panicked while the router was built (in
/// multi-tenant mode taking every tenant down with it). Keys the host does not
/// read (`url`, `collections`) are left alone.
fn validate_server_config(manifest: &ServerManifest) -> Result<(), String> {
    let Some(server) = manifest.config.as_ref().and_then(|c| c.get("server")) else {
        return Ok(());
    };
    let server = server.as_object().ok_or("config.server must be an object")?;
    let mut tokens = Vec::new();
    for key in ["auth_token", "authToken"] {
        if let Some(value) = server.get(key) {
            match value.as_str() {
                Some(token) if !token.is_empty() => tokens.push(token),
                _ => return Err(format!("config.server.{key} must be a non-empty string")),
            }
        }
    }
    if tokens.len() == 2 && tokens[0] != tokens[1] {
        return Err("config.server.auth_token and authToken disagree; set one".into());
    }
    // The sync token, which the host now reads too (`sync_auth`).
    if server.get("token").is_some_and(|value| value.as_str().is_none_or(str::is_empty)) {
        return Err("config.server.token must be a non-empty string".into());
    }
    if let Some(origins) = server.get("allowedOrigins") {
        let origins = origins.as_array().ok_or("config.server.allowedOrigins must be an array of origins")?;
        for origin in origins {
            let text = origin.as_str().ok_or("config.server.allowedOrigins must be an array of origins")?;
            if text == "null" {
                // Every sandboxed iframe and file: page on every site sends
                // `Origin: null`; honoured as listed, as the PHP host does.
                tracing::warn!("config.server.allowedOrigins lists \"null\": any sandboxed page on any site may call this app");
                continue;
            }
            let valid = text
                .split_once("://")
                .is_some_and(|(scheme, rest)| {
                    matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https")
                        && !rest.trim_end_matches('/').is_empty()
                        && !rest.trim_end_matches('/').contains(['/', '?', '#', '*', ' '])
                });
            if !valid {
                return Err(format!(
                    "config.server.allowedOrigins entry {text:?} is not an origin like \"https://app.example\" \
                     (a wildcard is not accepted: list the origins, or run with --dev on a development machine)"
                ));
            }
        }
    }
    if let Some(size) = server.get("maxBodySize") {
        if !size.as_u64().is_some_and(|n| (1..=16 * 1024 * 1024).contains(&n)) {
            return Err("config.server.maxBodySize must be a whole number of bytes between 1 and 16777216".into());
        }
    }
    if let Some(seconds) = server.get("bodyTimeoutSeconds") {
        if !seconds.as_u64().is_some_and(|n| (1..=MAX_BODY_TIMEOUT_SECS).contains(&n)) {
            return Err(format!("config.server.bodyTimeoutSeconds must be a whole number of seconds between 1 and {MAX_BODY_TIMEOUT_SECS}"));
        }
    }
    for key in ["workers", "readPoolSize", "syncPermits", "maxStorageMB", "maxSyncConnections", "maxSyncConnectionsPerVisitor", "requestsPerMinute"] {
        if server.get(key).is_some_and(|v| v.as_u64().is_none()) {
            return Err(format!("config.server.{key} must be a non-negative whole number"));
        }
    }
    if server.get("forceServerTimestamps").is_some_and(|v| !v.is_boolean()) {
        return Err("config.server.forceServerTimestamps must be true or false".into());
    }
    Ok(())
}



/// Extract a `.softn` ZIP bundle to a directory.
/// Returns the path to the extracted directory. The caller is responsible for
/// using this path as the bundle_path for all subsequent operations.
///
/// Uses a two-phase extract-then-rename strategy to prevent race conditions:
/// if the old server is still running and serving files from the previous
/// extraction directory, extracting to a temp directory first and then
/// renaming ensures the old directory remains intact until the new one is
/// fully ready. The old directory is removed only after the rename succeeds.
/// Read one archive entry, refusing it once it has inflated past `limit`.
///
/// An entry's declared size is a field of the archive, written by whoever
/// made it; the deflate stream beside it is what is actually read. Reading
/// to the end on the strength of the declaration let an entry that claims a
/// kilobyte inflate to whatever its stream holds, in memory, before anything
/// compared the two: one archive in the bundles directory could take the
/// host down at start.
fn read_bounded(reader: &mut impl Read, declared: u64, limit: u64) -> Result<Vec<u8>, String> {
    let mut buf = Vec::with_capacity(declared.min(limit) as usize);
    reader
        .take(limit + 1)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    if buf.len() as u64 > limit {
        return Err(format!("entry inflates past the {limit} byte limit (it declares {declared})"));
    }
    Ok(buf)
}

/// The file an archive entry's enclosed name is written to, as Windows and
/// macOS name files: `.` dropped, `..` taken back, case set aside.
/// `./manifest.json`, `a/../manifest.json` and `MANIFEST.JSON` are all
/// `manifest.json`.
pub(crate) fn entry_file_key(name: &Path) -> String {
    let mut parts: Vec<String> = Vec::new();
    for component in name.components() {
        match component {
            std::path::Component::Normal(part) => parts.push(part.to_string_lossy().to_lowercase()),
            std::path::Component::ParentDir => {
                parts.pop();
            }
            _ => {}
        }
    }
    parts.join("/")
}

/// Whether every part of an entry's name is a file name each system takes as
/// written: none of the characters Windows refuses or reads as something
/// else, no trailing dot or space (which Windows drops), and no device name.
/// zip's `enclosed_name` takes `:`, so on NTFS `manifest.json::$DATA` was a
/// second entry by `entry_file_key` and wrote `manifest.json` itself, past the
/// duplicate check and the tenant id read from the first: an app's bundle
/// could open another app's data under the other's id.
pub(crate) fn portable_entry_name(name: &Path) -> bool {
    const DEVICES: [&str; 22] = [
        "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1",
        "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
    ];
    name.components().all(|component| match component {
        std::path::Component::Normal(part) => {
            let Some(part) = part.to_str() else { return false };
            let stem = part.split('.').next().unwrap_or("").trim_end().to_ascii_lowercase();
            !part.chars().any(|c| c < ' ' || matches!(c, ':' | '<' | '>' | '"' | '|' | '?' | '*' | '\\'))
                && !part.ends_with('.')
                && !part.ends_with(' ')
                && !DEVICES.contains(&stem.as_str())
        }
        _ => true,
    })
}

pub fn extract_softn_zip(zip_path: &Path) -> Result<PathBuf, String> {
    let file = fs::File::open(zip_path)
        .map_err(|e| format!("Failed to open {}: {}", zip_path.display(), e))?;

    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Invalid .softn bundle: {}", e))?;

    let stem = zip_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("bundle");
    let parent = zip_path.parent().unwrap_or(Path::new("."));
    let final_dir = parent.join(format!("{}_bundle", stem));

    // Phase 1: Extract into a temporary sibling directory.
    // If we crash mid-extraction, only the temp dir is left (easily cleaned up),
    // and any existing extraction at final_dir remains untouched.
    let temp_dir = parent.join(format!("{}_bundle_new", stem));
    if temp_dir.exists() {
        fs::remove_dir_all(&temp_dir)
            .map_err(|e| format!("Failed to clean temp extract dir: {}", e))?;
    }

    const MAX_ENTRIES: usize = 10_000;
    const MAX_TOTAL_BYTES: u64 = 500 * 1024 * 1024;
    const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

    if archive.len() > MAX_ENTRIES {
        return Err(format!("Bundle has too many files ({})", archive.len()));
    }

    let mut total_bytes: u64 = 0;
    // The paths written so far, as Windows and macOS compare them. Two
    // entries for one path (`manifest.json` and `./manifest.json`, or
    // `MANIFEST.JSON` there) left the last one written, which need not be
    // the entry the tenant's id was read from before unpacking
    // (tenant.rs `peek_tenant_id`).
    let mut written = std::collections::HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry: {}", e))?;

        // Security: reject symlinks to prevent sandbox escapes. A malicious
        // ZIP can contain a symlink entry pointing to `../../etc/shadow`;
        // extracting it would create a symlink inside the bundle directory
        // that, when followed, reads/writes outside the sandbox.
        if entry.is_symlink() {
            tracing::warn!("Skipping symlink ZIP entry: {}", entry.name().unwrap_or_default());
            continue;
        }

        // Use enclosed_name() as the primary zip-slip defense. It returns None
        // for entries that would escape the extraction directory (absolute paths,
        // excessive `..` traversal, null bytes, Windows drive prefixes, etc.).
        // This is the zip crate's recommended approach — it handles edge cases
        // that manual string checks can miss (e.g. `foo/../../../../etc/passwd`
        // where the `..` count exceeds the depth of preceding directories).
        let safe_name = match entry.enclosed_name() {
            Some(name) => name.to_owned(),
            None => {
                // zip 9 reads a name Windows takes apart (`a:b`, a stream
                // such as `manifest.json::$DATA`) as unsafe, where zip 2 read
                // it as a name the check below refused. Refused as before, not
                // passed over: what is skipped is a name that leaves the folder.
                let raw = entry.name().unwrap_or_default().into_owned();
                if !portable_entry_name(Path::new(&raw)) {
                    return Err(format!("Bundle has an entry no system names alike: {}", raw));
                }
                tracing::warn!("Skipping unsafe ZIP entry: {}", raw);
                continue;
            }
        };

        if !portable_entry_name(&safe_name) {
            return Err(format!("Bundle has an entry no system names alike: {}", safe_name.display()));
        }

        if entry.is_dir() {
            fs::create_dir_all(temp_dir.join(&safe_name))
                .map_err(|e| format!("Failed to create dir {}: {}", safe_name.display(), e))?;
            continue;
        }

        let file_key = entry_file_key(&safe_name);
        let entry_limit = if file_key == "manifest.json" {
            MAX_MANIFEST_BYTES
        } else {
            MAX_FILE_BYTES
        };
        if entry.size() > entry_limit {
            return Err(format!("File too large in bundle: {} ({}B)", safe_name.display(), entry.size()));
        }
        if !written.insert(file_key) {
            return Err(format!("Bundle has two files at {}", safe_name.display()));
        }

        let out_path = temp_dir.join(&safe_name);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create dir for {}: {}", safe_name.display(), e))?;
        }

        // The size checked above is what the archive says about itself. What
        // is counted is what the entry inflates to, read under the same limit.
        let declared = entry.size();
        let buf = read_bounded(&mut entry, declared, entry_limit)
            .map_err(|e| format!("Failed to read {}: {}", safe_name.display(), e))?;
        total_bytes += buf.len() as u64;
        if total_bytes > MAX_TOTAL_BYTES {
            return Err("Bundle contents too large".into());
        }
        fs::write(&out_path, &buf)
            .map_err(|e| format!("Failed to write {}: {}", safe_name.display(), e))?;
    }

    // Phase 2: Atomically swap the old extraction directory with the new one.
    // Move the old directory aside (if it exists) before renaming the new one
    // into place. This minimizes the window where no directory exists at the
    // final path, and ensures the old server can still serve from the old
    // directory until the rename completes.
    let old_dir = parent.join(format!("{}_bundle_old", stem));
    if final_dir.exists() {
        // Remove any leftover _old directory from a previous run
        if old_dir.exists() {
            let _ = fs::remove_dir_all(&old_dir);
        }
        rename_dir_with_retry(&final_dir, &old_dir)
            .map_err(|e| format!("Failed to move old bundle aside: {}", e))?;
    }
    rename_dir_with_retry(&temp_dir, &final_dir)
        .map_err(|e| format!("Failed to rename extracted bundle: {}", e))?;
    // Clean up old directory (best-effort — not critical if it fails)
    if old_dir.exists() {
        let _ = fs::remove_dir_all(&old_dir);
    }

    tracing::info!("Extracted .softn bundle to {}", final_dir.display());
    Ok(final_dir)
}

/// Retry directory renames briefly on transient PermissionDenied (common on Windows when
/// Defender/indexers scan newly extracted multi-file bundles).
fn rename_dir_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last_err = None;
    for attempt in 0..15 {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && attempt < 14 => {
                last_err = Some(e);
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(e) => return Err(e),
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::PermissionDenied, "rename failed")))
}

pub fn load_manifest(bundle_path: &Path) -> Result<ServerManifest, String> {
    let manifest_path = if bundle_path.is_dir() {
        bundle_path.join("manifest.json")
    } else {
        return Err("Expected a directory. Use extract_softn_zip() first for .softn files.".into());
    };

    let manifest_meta = fs::symlink_metadata(&manifest_path)
        .map_err(|e| format!("Failed to inspect manifest: {}", e))?;
    if manifest_meta.file_type().is_symlink() {
        return Err("Refusing symlinked manifest.json".into());
    }
    if manifest_meta.len() > MAX_MANIFEST_BYTES {
        return Err(format!("Manifest exceeds maximum size ({} bytes)", MAX_MANIFEST_BYTES));
    }
    let content = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read manifest: {}", e))?;
    let mut manifest: ServerManifest = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse manifest: {}", e))?;
    default_route_transactions(&mut manifest);

    // Validate manifest fields. The name is what people read — "Texas
    // Hold'em" — and only becomes a path when there is no `id` to name the
    // data directory by; so with an id it need only be printable, and
    // without one it is held to the characters a directory name can take.
    if manifest.name.is_empty() || manifest.name.len() > 64 {
        return Err("Manifest name must be 1-64 characters".into());
    }
    if manifest.name.chars().any(|c| c.is_control()) {
        return Err("Manifest name must not contain control characters".into());
    }
    if manifest.name == "." || manifest.name == ".." || manifest.name.contains(['/', '\\', ':']) {
        return Err("Manifest name cannot contain path separators or a drive prefix".into());
    }
    if manifest.id.is_none()
        && !manifest.name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
    {
        return Err("Manifest name must be alphanumeric, dash, underscore, or dot when the manifest has no `id` (the name then names the data directory)".into());
    }
    if let Some(ref id) = manifest.id {
        if id.is_empty() || id.len() > 128 || id == "." || id.contains("..") {
            return Err("Manifest id must be 1-128 characters".into());
        }
        // Allow reverse-domain style: alphanumeric, dash, underscore, dot
        if !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.') {
            return Err("Manifest id must be alphanumeric, dash, underscore, or dot".into());
        }
    }
    if manifest.version.is_empty() {
        return Err("Manifest version must not be empty".into());
    }
    validate_server_config(&manifest)?;

    if let Some(server) = &manifest.server {
        if server.requires.is_some() && manifest.id.is_none() {
            return Err("API v1 requires a stable application id".into());
        }
        if server.requires.is_some() && server.permissions.as_ref().is_some_and(|p|
            p.get("http").and_then(|v| v.as_bool()) == Some(true)
                || p.get("fs").and_then(|v| v.as_bool()) == Some(true)) {
            return Err("API v1 private apps do not support general http/fs grants; use an operator-side service".into());
        }
        if let Some(required) = &server.requires {
            if required.api_version != 1 { return Err("Unsupported server API version".into()); }
            for cap in &required.capabilities {
                if !matches!(cap.as_str(), "sql" | "crypto" | "time" | "trusted-client-ip" | "transaction-scope" | "photos") {
                    return Err(format!("Unsupported required server capability: {cap}"));
                }
            }
        }
        if let Some(db) = &server.database {
            if db.kind != "private-sqlite" || db.migrations.is_empty() || db.migrations.len() > 100 {
                return Err("Private database requires kind private-sqlite and 1-100 migrations".into());
            }
            if !server.requires.as_ref().is_some_and(|r| r.capabilities.iter().any(|c| c == "sql")) {
                return Err("Private database must require the sql capability".into());
            }
        }
        if let Some(routes) = &server.routes {
            let mut seen = std::collections::HashSet::new();
            for route in routes {
                if route.max_body_size.is_some_and(|n| n == 0 || n > 16 * 1024 * 1024) {
                    return Err("Route maxBodySize must be between 1 and 16777216 bytes".into());
                }
                if server.requires.is_some() {
                    if !matches!(route.method.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD")
                        || !route.path.starts_with("/api/")
                        || route.path.contains(['{', '}', '*', ':', '?', '#', '\\'])
                        || route.path.ends_with('/') || route.path.contains("..")
                        || !seen.insert((route.method.clone(), route.path.clone())) {
                        return Err("API v1 requires unique explicit /api/ routes with supported HTTP methods".into());
                    }
                    if route.public { return Err("API v1 routes must use explicit authorization instead of public".into()); }
                    if route.authorization.is_none() { return Err("API v1 routes require explicit authorization".into()); }
                }
                if route.poll == Some(true) && route.method != "GET" {
                    return Err(format!("Route {} {}: poll is for GET routes", route.method, route.path));
                }
                if route.poll == Some(true) && route.transaction == TransactionMode::Write {
                    return Err(format!("Route {} {}: a polled route must be a read", route.method, route.path));
                }
                if let Some(upload) = &route.upload {
                    let photos = server.requires.as_ref().is_some_and(|r| r.capabilities.iter().any(|c| c == "photos"));
                    if upload != "photo" || route.method != "POST" || !photos {
                        return Err(format!(
                            "Route {} {}: upload must be \"photo\", on a POST route of an API v1 app that requires the photos capability",
                            route.method, route.path
                        ));
                    }
                }
            }
        }
    }
    if let Some(backend) = &manifest.backend {
        let rt = backend.runtime.to_ascii_lowercase();
        if !matches!(rt.as_str(), "php" | "rust" | "javascript" | "typescript" | "python") {
            return Err(format!(
                "Unsupported container backend runtime {:?} (expected php, rust, javascript, typescript, or python)",
                backend.runtime
            ));
        }
        if !is_safe_relative_path(&backend.entry, false) {
            return Err(format!("Invalid container backend entry path: {:?}", backend.entry));
        }
        if let Some(mode) = &backend.mode {
            if !matches!(mode.as_str(), "api" | "ssr") {
                return Err(format!("Invalid container backend mode {:?} (expected api or ssr)", mode));
            }
        }
        if let Some(root) = &backend.root {
            if !is_safe_relative_path(root, true) {
                return Err(format!("Invalid container backend root path: {:?}", root));
            }
        }
    }
    if let Some(frontend_root) = &manifest.frontend_root {
        if !is_safe_relative_path(frontend_root, true) {
            return Err(format!("Invalid frontendRoot path: {:?}", frontend_root));
        }
    }
    if let Some(databases) = &manifest.databases {
        if databases.len() > 16 {
            return Err("Manifest declares too many databases (max 16)".into());
        }
        for db in databases {
            if db.name.trim().is_empty() || db.name.contains("..") || db.name.contains(['/', '\\', ':']) {
                return Err(format!("Invalid database name: {:?}", db.name));
            }
            if let Some(engine) = &db.engine {
                if !engine.eq_ignore_ascii_case("sqlite") {
                    return Err(format!("Unsupported container database engine {:?}", engine));
                }
            }
        }
    }
    Ok(manifest)
}

/// An API v1 route of an app with a private database runs in a transaction:
/// one that declares none (or `"none"`) gets a read for GET and a write for
/// anything else, as on the PHP host, where a manifest without `transaction`
/// loads. An app without a database has no SQL to scope, so a declared
/// transaction there is ignored, with a warning, rather than refusing the app.
fn default_route_transactions(manifest: &mut ServerManifest) {
    let Some(server) = manifest.server.as_mut() else { return };
    if server.requires.is_none() {
        return;
    }
    let has_database = server.database.is_some();
    for route in server.routes.iter_mut().flatten() {
        if has_database && route.transaction == TransactionMode::None {
            route.transaction = if route.method.eq_ignore_ascii_case("GET") { TransactionMode::Read } else { TransactionMode::Write };
        } else if !has_database && route.transaction != TransactionMode::None {
            tracing::warn!(
                "Route {} {} declares a transaction but the app has no private database; it runs without one",
                route.method, route.path
            );
            route.transaction = TransactionMode::None;
        }
    }
}

/// Ensure a bundle-relative path has no traversal, NUL, drive prefix, or root component
/// (catching Windows rooted `\foo` and drive-relative `C:foo` on all platforms).
pub(crate) fn is_safe_relative_path(raw: &str, allow_cur_dir_only: bool) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || raw.contains('\0')
        || raw.starts_with('/')
        || raw.starts_with('\\')
        || raw.contains("..")
    {
        return false;
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    let mut has_normal = false;
    for comp in Path::new(raw).components() {
        match comp {
            std::path::Component::Normal(_) => has_normal = true,
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir
            | std::path::Component::RootDir
            | std::path::Component::Prefix(_) => return false,
        }
    }
    has_normal || (allow_cur_dir_only && trimmed == ".")
}

/// Validate a script path stays within the bundle directory.
pub(crate) fn validate_script_path(bundle_path: &Path, relative: &str) -> Result<PathBuf, String> {
    // Reject path traversal, absolute, rooted (`\foo`), and drive-relative (`C:foo`) paths.
    if !is_safe_relative_path(relative, false) {
        return Err(format!("Path traversal rejected in script path: {}", relative));
    }
    let full = bundle_path.join(relative);
    // Verify it resolves inside bundle
    if full.exists() {
        let canonical = fs::canonicalize(&full)
            .map_err(|e| format!("Failed to resolve {}: {}", relative, e))?;
        let canonical_bundle = fs::canonicalize(bundle_path)
            .map_err(|e| format!("Failed to resolve bundle path: {}", e))?;
        if !canonical.starts_with(&canonical_bundle) {
            return Err(format!("Script path escapes bundle: {}", relative));
        }
    }
    Ok(full)
}

/// Load all server scripts concatenated. `console` and the host bindings come
/// from the runtime preamble, not from here.
pub fn load_server_scripts(bundle_path: &Path, server: &ServerBlock) -> Result<String, String> {
    let entry = server.entry.as_deref().unwrap_or("server/main.logic");
    let mut source = String::new();

    // Load entry script
    let entry_path = validate_script_path(bundle_path, entry)?;
    let entry_src = fs::read_to_string(&entry_path)
        .map_err(|e| format!("Failed to read {}: {}", entry, e))?;
    source.push_str(&entry_src);
    source.push('\n');

    // Load additional scripts
    if let Some(scripts) = &server.scripts {
        for script in scripts {
            let script_path = validate_script_path(bundle_path, script)?;
            let script_src = fs::read_to_string(&script_path)
                .map_err(|e| format!("Failed to read {}: {}", script, e))?;
            source.push_str(&script_src);
            source.push('\n');
        }
    }

    Ok(source)
}

/// Build a client-safe manifest (strip server/backend secrets and private file paths).
pub fn client_manifest(manifest: &ServerManifest) -> serde_json::Value {
    let mut val = serde_json::json!({
        "name": manifest.name,
        "version": manifest.version,
    });
    if let Some(id) = &manifest.id {
        val["id"] = serde_json::json!(id);
    }
    if let Some(main) = &manifest.main {
        val["main"] = serde_json::json!(main);
    }
    if let Some(engine) = manifest.engine {
        val["engine"] = serde_json::json!(engine);
    }
    if let Some(container) = manifest.container {
        val["container"] = serde_json::json!(container);
    }
    if let Some(frontend_root) = &manifest.frontend_root {
        val["frontendRoot"] = serde_json::json!(frontend_root);
    }
    if let Some(files) = &manifest.files {
        // Filter out private server/backend paths so clients never see backend sources or secrets.
        let mut private_server_paths: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut private_dir_prefixes: Vec<String> = Vec::new();
        let norm_rel = |raw: &str| raw.replace('\\', "/").trim_start_matches("./").trim_start_matches('/').to_ascii_lowercase();
        let fe_root_norm = manifest
            .frontend_root
            .as_deref()
            .map(norm_rel)
            .map(|s| s.trim_end_matches('/').to_owned())
            .filter(|s| !s.is_empty());
        if let Some(server) = &manifest.server {
            if let Some(entry) = &server.entry {
                private_server_paths.insert(norm_rel(entry));
            }
            if let Some(scripts) = &server.scripts {
                for s in scripts {
                    private_server_paths.insert(norm_rel(s));
                }
            }
        }
        if let Some(backend) = &manifest.backend {
            let entry_norm = norm_rel(&backend.entry);
            if !entry_norm.is_empty() {
                private_server_paths.insert(entry_norm.clone());
                if let Some((parent, _)) = entry_norm.rsplit_once('/') {
                    let is_fe = fe_root_norm.as_deref() == Some(parent)
                        || matches!(parent, "public" | "static" | "dist" | "frontend" | "assets" | "css" | "js");
                    if !parent.is_empty() && !is_fe {
                        private_dir_prefixes.push(format!("{parent}/"));
                    }
                }
            }
            if let Some(root) = &backend.root {
                let root_norm = norm_rel(root).trim_end_matches('/').to_owned();
                if !root_norm.is_empty() {
                    private_server_paths.insert(root_norm.clone());
                    private_dir_prefixes.push(format!("{root_norm}/"));
                }
            }
        }
        if let Some(dbs) = &manifest.databases {
            for db_cfg in dbs {
                if let Some(file) = &db_cfg.file {
                    let f = norm_rel(file);
                    if !f.is_empty() {
                        private_server_paths.insert(f.clone());
                        for suf in ["-wal", "-shm", "-journal"] {
                            private_server_paths.insert(format!("{f}{suf}"));
                        }
                    }
                }
                if let Some(seed_sql) = &db_cfg.seed_sql {
                    let s = norm_rel(seed_sql);
                    if !s.is_empty() {
                        private_server_paths.insert(s);
                    }
                }
                if let Some(seed_json) = db_cfg.seed_json.as_ref().and_then(|v| v.as_str()) {
                    let s = norm_rel(seed_json);
                    if !s.is_empty() {
                        private_server_paths.insert(s);
                    }
                }
            }
        }
        let filtered: HashMap<String, Vec<String>> = files
            .iter()
            .filter(|(k, _)| {
                !matches!(
                    k.to_ascii_lowercase().as_str(),
                    "server" | "backend" | "private" | "db" | "database" | "migrations"
                )
            })
            .map(|(k, v)| {
                let safe: Vec<String> = v
                    .iter()
                    .filter(|p| {
                        let norm = norm_rel(p);
                        let base = norm.rsplit('/').next().unwrap_or(&norm);
                        !private_server_paths.contains(&norm)
                            && !private_dir_prefixes.iter().any(|pref| norm.starts_with(pref))
                            && !norm.starts_with("server/")
                            && !norm.starts_with("backend/")
                            && !norm.starts_with("private/")
                            && !norm.starts_with("db/")
                            && !norm.starts_with("database/")
                            && !norm.starts_with("migrations/")
                            && base != ".env"
                            && !base.starts_with(".env.")
                            && base != ".htaccess"
                            && base != ".htpasswd"
                            && base != "cargo.toml"
                            && base != "cargo.lock"
                            && base != "composer.json"
                            && base != "composer.lock"
                            && base != "seed.json"
                            && !base.ends_with(".php")
                            && !base.ends_with(".phtml")
                            && !base.ends_with(".php5")
                            && !base.ends_with(".php7")
                            && !base.ends_with(".php8")
                            && !base.ends_with(".pht")
                            && !base.ends_with(".phps")
                            && !base.ends_with(".phar")
                            && !base.ends_with(".inc")
                            && !base.ends_with(".tpl")
                            && !base.ends_with(".rs")
                            && !base.ends_with(".py")
                            && !base.ends_with(".sql")
                            && !base.ends_with(".sh")
                            && !base.ends_with(".bak")
                            && !base.ends_with(".yaml")
                            && !base.ends_with(".yml")
                            && !base.ends_with(".db")
                            && !base.ends_with(".db-wal")
                            && !base.ends_with(".db-shm")
                            && !base.ends_with(".db-journal")
                            && !base.ends_with(".sqlite")
                            && !base.ends_with(".sqlite-wal")
                            && !base.ends_with(".sqlite-shm")
                            && !base.ends_with(".sqlite-journal")
                            && !base.ends_with(".sqlite3")
                            && !base.ends_with(".sqlite3-wal")
                            && !base.ends_with(".sqlite3-shm")
                            && !base.ends_with(".sqlite3-journal")
                            && !base.ends_with(".pem")
                            && !base.ends_with(".key")
                            && !base.ends_with(".secret")
                            && !base.ends_with(".toml")
                    })
                    .cloned()
                    .collect();
                (k.clone(), safe)
            })
            .filter(|(_, v)| !v.is_empty())
            .collect();
        val["files"] = serde_json::to_value(filtered).unwrap_or_default();
    }
    // Include config (contains server URL, theme, etc. needed by clients)
    if let Some(config) = &manifest.config {
        val["config"] = config.clone();
        if let Some(server) = val["config"].get_mut("server").and_then(|s| s.as_object_mut()) {
            server.remove("auth_token");
            server.remove("authToken");
        }
    }
    val
}

#[cfg(test)]
mod tests {
    use super::*;
    /// The limit is on what an entry inflates to, whatever it declares.
    #[test]
    fn an_entry_is_read_no_further_than_the_limit_whatever_it_declares() {
        // Declares 16 bytes, holds a megabyte.
        let mut lying = std::io::repeat(0u8).take(1024 * 1024);
        let err = read_bounded(&mut lying, 16, 4096).unwrap_err();
        assert!(err.contains("past the 4096 byte limit"), "{err}");
        // It stopped a byte past the limit, not at the end of the stream.
        assert_eq!(lying.limit(), 1024 * 1024 - 4097);

        // An honest entry, and one exactly at the limit, come back whole.
        let mut honest = std::io::repeat(7u8).take(100);
        assert_eq!(read_bounded(&mut honest, 100, 4096).unwrap(), vec![7u8; 100]);
        let mut full = std::io::repeat(1u8).take(4096);
        assert_eq!(read_bounded(&mut full, 4096, 4096).unwrap().len(), 4096);
        // A declaration far past the limit reserves no more than the limit.
        let mut small = std::io::repeat(1u8).take(8);
        assert_eq!(read_bounded(&mut small, u64::MAX, 4096).unwrap().len(), 8);
    }

    /// Reading under the limit changes nothing for an archive that tells
    /// the truth: it extracts whole.
    #[test]
    fn an_archive_is_extracted_by_what_its_entries_hold() {
        use std::io::Write;
        let dir = crate::test_dirs::temp_path("softn-bundle", "");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("app.softn");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("manifest.json", options).unwrap();
        zip.write_all(br#"{"id":"app","name":"app","version":"1"}"#).unwrap();
        zip.start_file("assets/blank.bin", options).unwrap();
        zip.write_all(&vec![0u8; 256 * 1024]).unwrap();
        zip.finish().unwrap();

        let out = extract_softn_zip(&path).unwrap();
        assert_eq!(std::fs::read(out.join("assets/blank.bin")).unwrap().len(), 256 * 1024);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Two entries for one file, by name (`./`) or by case: which one is the
    /// file was which came last. Refused, and nothing is unpacked.
    #[test]
    fn an_archive_with_two_entries_for_one_file_is_refused() {
        use std::io::Write;
        for twin in ["./manifest.json", "MANIFEST.JSON"] {
            let dir = crate::test_dirs::temp_path("softn-bundle-twin", "");
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("app.softn");
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            zip.start_file("manifest.json", zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(br#"{"id":"app","name":"app","version":"1"}"#).unwrap();
            zip.start_file(twin, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(br#"{"id":"victim","name":"victim","version":"1"}"#).unwrap();
            zip.finish().unwrap();
            let refused = extract_softn_zip(&path);
            assert!(refused.as_ref().is_err_and(|e| e.contains("two files at")), "{twin}: {refused:?}");
            assert!(!dir.join("app_bundle").exists(), "{twin}");
            std::fs::remove_dir_all(&dir).ok();
        }
    }

    /// An entry named as an NTFS stream (`manifest.json::$DATA`) wrote
    /// `manifest.json` itself on Windows, past the duplicate check; a device
    /// name or a trailing dot is a different file on each system. Refused,
    /// and nothing is unpacked.
    #[test]
    fn an_archive_with_a_name_systems_read_differently_is_refused() {
        use std::io::Write;
        for odd in ["manifest.json::$DATA", "assets/a:b.png", "CON", "assets/nul.txt", "assets/x.", "assets/y ", "assets/q?.js"] {
            let dir = crate::test_dirs::temp_path("softn-bundle-odd", "");
            std::fs::create_dir_all(&dir).unwrap();
            let path = dir.join("app.softn");
            let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            zip.start_file("manifest.json", zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(br#"{"id":"app","name":"app","version":"1"}"#).unwrap();
            zip.start_file(odd, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(br#"{"id":"victim","name":"victim","version":"1"}"#).unwrap();
            zip.finish().unwrap();
            let refused = extract_softn_zip(&path);
            assert!(refused.as_ref().is_err_and(|e| e.contains("no system names alike")), "{odd}: {refused:?}");
            assert!(!dir.join("app_bundle").exists(), "{odd}");
            std::fs::remove_dir_all(&dir).ok();
        }
        for fine in ["assets/console.png", "assets/con-tents.txt", "a.b/c.d", "logic/main.logic"] {
            assert!(portable_entry_name(Path::new(fine)), "{fine}");
        }
    }

    #[test]
    fn validates_critical_server_fields_and_redacts_private_declarations() {
        let root = crate::test_dirs::temp_path("softn-manifest", "");
        std::fs::create_dir_all(&root).unwrap();
        let mut value = serde_json::json!({"id":"com.example.private", "name":"Private app", "version":"1",
            "server":{"requires":{"apiVersion":1,"capabilities":["sql"]},
                "database":{"kind":"private-sqlite","migrations":["server/001.sql"]},
                "routes":[{"method":"POST","path":"/api/test","handler":"api","authorization":"application","transaction":"write"}]},
            "files":{"logic":["server/private.logic","logic/public.logic"]}});
        let write = |v: &serde_json::Value| std::fs::write(root.join("manifest.json"), serde_json::to_vec(v).unwrap()).unwrap();
        write(&value);
        let manifest = load_manifest(&root).unwrap();
        let public = client_manifest(&manifest);
        assert!(public.get("server").is_none());
        assert_eq!(public["files"]["logic"], serde_json::json!(["logic/public.logic"]));
        value["server"]["routes"][0]["maxBodySize"] = 5_600_100.into(); write(&value);
        assert_eq!(load_manifest(&root).unwrap().server.unwrap().routes.unwrap()[0].max_body_size, Some(5_600_100));
        for size in [0, 16 * 1024 * 1024 + 1] {
            value["server"]["routes"][0]["maxBodySize"] = size.into(); write(&value);
            assert!(load_manifest(&root).is_err());
        }
        value["server"]["routes"][0].as_object_mut().unwrap().remove("maxBodySize");
        value["server"]["requires"]["apiVersion"] = 2.into(); write(&value);
        assert!(load_manifest(&root).is_err());
        value["server"]["requires"]["apiVersion"] = 1.into();
        value["server"]["requires"]["capabilities"] = serde_json::json!(["arbitrary-files"]); write(&value);
        assert!(load_manifest(&root).is_err());
        value["server"]["requires"]["capabilities"] = serde_json::json!(["sql"]);
        value["server"]["routes"][0].as_object_mut().unwrap().remove("authorization"); write(&value);
        assert!(load_manifest(&root).is_err());
        value["id"] = "..".into(); write(&value);
        assert!(load_manifest(&root).is_err());
    }

    /// A manifest written for the PHP host loads here: `poll` and `upload`
    /// route fields, and SQL routes that leave `transaction` to the method.
    #[test]
    fn php_host_route_declarations_load() {
        let root = crate::test_dirs::temp_path("softn-parity", "");
        std::fs::create_dir_all(&root).unwrap();
        let mut value = serde_json::json!({"id":"com.example.parity","name":"Parity","version":"1",
            "server":{"requires":{"apiVersion":1,"capabilities":["sql","photos"]},
                "database":{"kind":"private-sqlite","migrations":["server/001.sql"]},
                "routes":[
                    {"method":"GET","path":"/api/feed","handler":"feed","authorization":"application","poll":true},
                    {"method":"POST","path":"/api/photo","handler":"photo","authorization":"application","upload":"photo"},
                    {"method":"DELETE","path":"/api/item","handler":"remove","authorization":"application","transaction":"none"}
                ]}});
        let write = |v: &serde_json::Value| std::fs::write(root.join("manifest.json"), serde_json::to_vec(v).unwrap()).unwrap();
        write(&value);
        let manifest = load_manifest(&root).unwrap();
        let routes = manifest.server.as_ref().unwrap().routes.as_ref().unwrap();
        assert_eq!(routes[0].transaction, TransactionMode::Read);
        assert_eq!(routes[1].transaction, TransactionMode::Write);
        assert_eq!(routes[2].transaction, TransactionMode::Write);
        assert_eq!(route_body_limit(&routes[1], &manifest), PHOTO_UPLOAD_BODY_LIMIT);
        assert_eq!(route_body_limit(&routes[0], &manifest), DEFAULT_BODY_LIMIT);
        assert_eq!(requests_per_minute(&manifest), Some(120));
        // What the PHP host refuses, this host refuses.
        for (index, field, bad) in [
            (0, "poll", serde_json::json!("yes")),
            (1, "poll", serde_json::json!(true)),
            (1, "upload", serde_json::json!("video")),
            (0, "upload", serde_json::json!("photo")),
        ] {
            let mut broken = value.clone();
            broken["server"]["routes"][index][field] = bad.clone();
            write(&broken);
            assert!(load_manifest(&root).is_err(), "{field}: {bad} on route {index}");
        }
        value["server"]["requires"]["capabilities"] = serde_json::json!(["sql"]);
        write(&value);
        assert!(load_manifest(&root).is_err(), "a photo upload needs the photos capability");
    }

    /// The smaller of the route's and the app's declared limits, as on the
    /// PHP host; the app's alone used to cap a route that declared more.
    #[test]
    fn a_route_body_limit_is_the_smaller_declared_one() {
        let manifest = |server: serde_json::Value| -> ServerManifest {
            serde_json::from_value(serde_json::json!({"name":"x","version":"1","config":{"server":server}})).unwrap()
        };
        let route = |max: Option<usize>| -> RouteDefinition {
            serde_json::from_value(serde_json::json!({"method":"POST","path":"/api/x","handler":"h","maxBodySize":max})).unwrap()
        };
        assert_eq!(route_body_limit(&route(Some(5_000_000)), &manifest(serde_json::json!({}))), 5_000_000);
        assert_eq!(route_body_limit(&route(Some(5_000_000)), &manifest(serde_json::json!({"maxBodySize": 1000}))), 1000);
        assert_eq!(route_body_limit(&route(None), &manifest(serde_json::json!({"maxBodySize": 1000}))), 1000);
        assert_eq!(route_body_limit(&route(None), &manifest(serde_json::json!({}))), DEFAULT_BODY_LIMIT);
        assert_eq!(requests_per_minute(&manifest(serde_json::json!({}))), None, "a legacy bundle has no limit unless it sets one");
        assert_eq!(requests_per_minute(&manifest(serde_json::json!({"requestsPerMinute": 30}))), Some(30));
        assert_eq!(body_timeout(&manifest(serde_json::json!({}))), std::time::Duration::from_secs(DEFAULT_BODY_TIMEOUT_SECS));
        assert_eq!(body_timeout(&manifest(serde_json::json!({"bodyTimeoutSeconds": 5}))), std::time::Duration::from_secs(5));
    }

    #[test]
    fn server_config_types_are_checked_and_both_token_spellings_count() {
        let root = crate::test_dirs::temp_path("softn-config", "");
        std::fs::create_dir_all(&root).unwrap();
        let load = |server: serde_json::Value| {
            let manifest = serde_json::json!({"id":"com.example.config","name":"Config","version":"1","config":{"server":server}});
            std::fs::write(root.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
            load_manifest(&root)
        };
        for bad in [
            serde_json::json!({"auth_token": 123}),
            serde_json::json!({"auth_token": ""}),
            serde_json::json!({"auth_token": "a", "authToken": "b"}),
            serde_json::json!({"allowedOrigins": ["*"]}),
            serde_json::json!({"allowedOrigins": "https://app.example"}),
            serde_json::json!({"allowedOrigins": ["app.example"]}),
            serde_json::json!({"maxBodySize": 0}),
            serde_json::json!({"maxBodySize": 16 * 1024 * 1024 + 1}),
            serde_json::json!({"workers": "4"}),
            serde_json::json!({"forceServerTimestamps": "yes"}),
            serde_json::json!({"bodyTimeoutSeconds": 0}),
            serde_json::json!({"bodyTimeoutSeconds": 601}),
            serde_json::json!({"bodyTimeoutSeconds": 1.5}),
            serde_json::json!({"maxSyncConnectionsPerVisitor": "8"}),
        ] {
            assert!(load(bad.clone()).is_err(), "{bad} was accepted");
        }
        let manifest = load(serde_json::json!({"authToken": "camel", "allowedOrigins": ["https://App.example/"],
            "maxBodySize": 1024, "url": "wss://anything"})).unwrap();
        assert_eq!(manifest_auth_token(&manifest).as_deref(), Some("camel"));
        let manifest = load(serde_json::json!({"auth_token": "snake"})).unwrap();
        assert_eq!(manifest_auth_token(&manifest).as_deref(), Some("snake"));
        assert!(load(serde_json::json!({"allowedOrigins": ["null"]})).is_ok(), "listed on purpose, as the PHP host allows");
        for bad in [serde_json::json!({"token": ""}), serde_json::json!({"token": 7})] {
            assert!(load(bad.clone()).is_err(), "{bad} was accepted");
        }
    }

    #[test]
    fn the_sync_token_is_its_own_and_the_environment_wins() {
        let root = crate::test_dirs::temp_path("softn-sync-config", "");
        std::fs::create_dir_all(&root).unwrap();
        let load = |server: serde_json::Value| {
            let manifest = serde_json::json!({"id":"com.example.config","name":"Config","version":"1","config":{"server":server}});
            std::fs::write(root.join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
            load_manifest(&root).unwrap()
        };
        let manifest = load(serde_json::json!({"auth_token": "operator", "token": "browsers"}));
        let auth = sync_auth(&manifest, manifest_auth_token(&manifest), None).unwrap();
        assert_eq!((auth.operator.as_deref(), auth.sync.as_deref()), (Some("operator"), Some("browsers")));
        let auth = sync_auth(&manifest, Some("operator".into()), Some("from-env".into())).unwrap();
        assert_eq!(auth.sync.as_deref(), Some("from-env"));
        // An empty variable is not set.
        assert_eq!(sync_auth(&manifest, None, Some(String::new())).unwrap().sync.as_deref(), Some("browsers"));
        // The operator's own, by whichever route either came, is refused.
        assert!(sync_auth(&manifest, Some("browsers".into()), None).is_err());
        assert!(sync_auth(&manifest, Some("operator".into()), Some("operator".into())).is_err());
        // No sync token: the operator's guards sync alone, as before.
        let manifest = load(serde_json::json!({"auth_token": "operator"}));
        assert_eq!(sync_auth(&manifest, manifest_auth_token(&manifest), None).unwrap().sync, None);
    }
}
