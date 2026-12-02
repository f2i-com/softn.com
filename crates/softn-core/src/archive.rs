//! Zero-config `.softn` archive abstraction, VFS path resolver, MIME registry,
//! manifest/permission loader, and tiered ZIPP WASM engine selector.

#[cfg(feature = "full")]
use crate::capabilities::{inspect_declaration, DeclarationReport};
#[cfg(feature = "full")]
use crate::zip::{extract_zip, ValidatedZip};
use crate::VIRTUAL_ORIGIN;
#[cfg(feature = "full")]
use base64::engine::general_purpose::STANDARD as B64;
#[cfg(feature = "full")]
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const UNSAFE_SEGMENTS: &[&str] = &["__proto__", "constructor", "prototype"];

pub const MAX_ZIP_INPUT_BYTES: usize = 200 * 1024 * 1024;
pub const MAX_ZIP_ENTRIES: usize = 10_000;
pub const MAX_ZIP_FILE_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_ZIP_TOTAL_BYTES: usize = 500 * 1024 * 1024;

/// Normalize and strictly validate an archive entry path. Returns `None` for directories,
/// `Err` for hostile paths (traversal, NUL, drive letters, prototype-polluting segments).
pub fn validate_entry_path(raw: &str) -> Result<Option<String>, String> {
    if raw.contains('\0') {
        return Err("Archive entry path contains NUL byte".into());
    }
    let normalized = raw.replace('\\', "/");
    if normalized.ends_with('/') {
        return Ok(None);
    }
    if normalized.starts_with('/') {
        return Err(format!("Absolute archive path rejected: {raw}"));
    }
    if normalized.len() >= 2 && normalized.as_bytes()[0].is_ascii_alphabetic() && normalized.as_bytes()[1] == b':' {
        return Err(format!("Drive-prefixed archive path rejected: {raw}"));
    }
    let mut parts = Vec::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(format!("Path traversal rejected in archive: {raw}"));
        }
        if UNSAFE_SEGMENTS.contains(&seg) {
            return Err(format!("Reserved JS property segment rejected: {raw}"));
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return Ok(None);
    }
    Ok(Some(parts.join("/")))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ContainerMode {
    Web,
    LegacyUi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ZippEngineTier {
    Lite,
    Javascript,
    Typescript,
    Python,
    PythonTorch,
    Php,
    Rust,
}

impl ZippEngineTier {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Lite => "lite",
            Self::Javascript => "javascript",
            Self::Typescript => "typescript",
            Self::Python => "python",
            Self::PythonTorch => "python-torch",
            Self::Php => "php",
            Self::Rust => "rust",
        }
    }

    pub fn engine_filename(&self) -> &'static str {
        match self {
            Self::Lite => "zipp-javascript-lite.wasm",
            Self::Javascript => "zipp-javascript.wasm",
            Self::Typescript => "zipp-typescript.wasm",
            Self::Python | Self::PythonTorch => "zipp-python-base.wasm",
            Self::Php => "zipp-php.wasm",
            Self::Rust => "zipp-rust.wasm",
        }
    }

    pub fn glue_filename(&self) -> &'static str {
        match self {
            Self::Lite => "zipp-javascript-lite.glue.js",
            Self::Javascript => "zipp-javascript.glue.js",
            Self::Typescript => "zipp-typescript.glue.js",
            Self::Python | Self::PythonTorch => "zipp-python-base.glue.js",
            Self::Php => "zipp-php.glue.js",
            Self::Rust => "zipp-rust.glue.js",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendConfig {
    pub runtime: String,
    pub entry: String,
    #[serde(default)]
    pub root: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub routes: Vec<String>,
    #[serde(default)]
    pub intercept_origins: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub php_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseMigration {
    pub version: u32,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub sql: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConfig {
    pub name: String,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub seed_sql: Option<String>,
    #[serde(default)]
    pub seed_json: Option<Value>,
    #[serde(default = "default_true")]
    pub persist: bool,
    #[serde(default)]
    pub schema_version: Option<u32>,
    #[serde(default)]
    pub migrations: Vec<DatabaseMigration>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerManifest {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub engine: Option<u8>,
    pub main: String,
    #[serde(default)]
    pub frontend_root: Option<String>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub backend: Option<BackendConfig>,
    #[serde(default)]
    pub databases: Vec<DatabaseConfig>,
    #[serde(default)]
    pub python_packages: Vec<String>,
    #[serde(default)]
    pub logic_files: Vec<String>,
}

fn default_version() -> String {
    "1.0.0".to_string()
}

#[cfg(feature = "full")]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveSummary {
    pub app_id: String,
    pub mode: ContainerMode,
    pub engine_tier: ZippEngineTier,
    pub engine_file: String,
    pub glue_file: String,
    pub manifest: ContainerManifest,
    pub permissions: DeclarationReport,
    pub file_count: usize,
    pub total_bytes: usize,
    pub files: Vec<String>,
    pub xdb_files: Vec<String>,
    pub has_backend: bool,
    pub has_sqlite: bool,
}

#[derive(Debug, Clone)]
pub struct ContainerArchive {
    pub app_id: String,
    pub mode: ContainerMode,
    pub engine_tier: ZippEngineTier,
    pub manifest: ContainerManifest,
    pub raw_permissions: Value,
    #[cfg(feature = "full")]
    pub permissions: DeclarationReport,
    pub text_files: BTreeMap<String, String>,
    pub binary_files: BTreeMap<String, Vec<u8>>,
    pub total_bytes: usize,
}

pub fn ext_of(path: &str) -> String {
    let clean = path.split(&['?', '#'][..]).next().unwrap_or("");
    match clean.rfind('.') {
        Some(dot) => clean[dot + 1..].to_ascii_lowercase(),
        None => String::new(),
    }
}

pub fn mime_type_for(path: &str) -> &'static str {
    match ext_of(path).as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" | "cjs" => "text/javascript; charset=utf-8",
        "ts" | "mts" => "text/typescript; charset=utf-8",
        "tsx" => "text/tsx; charset=utf-8",
        "jsx" => "text/jsx; charset=utf-8",
        "vue" => "text/plain; charset=utf-8",
        "py" => "text/x-python; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "webmanifest" => "application/manifest+json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "opus" => "audio/ogg",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "flac" => "audio/flac",
        "vtt" => "text/vtt; charset=utf-8",
        "mp4" => "video/mp4",
        "ogv" => "video/ogg",
        "webm" => "video/webm",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "txt" | "md" => "text/plain; charset=utf-8",
        "csv" => "text/csv; charset=utf-8",
        "xml" => "application/xml; charset=utf-8",
        _ => "application/octet-stream",
    }
}

pub fn is_text_path(path: &str) -> bool {
    let base = path.rsplit('/').next().unwrap_or(path);
    if base == ".htaccess" || base == ".env" || base.starts_with(".env.") {
        return true;
    }
    matches!(
        ext_of(path).as_str(),
        "html"
            | "htm"
            | "css"
            | "js"
            | "mjs"
            | "cjs"
            | "ts"
            | "mts"
            | "tsx"
            | "jsx"
            | "vue"
            | "py"
            | "php"
            | "phtml"
            | "inc"
            | "tpl"
            | "rs"
            | "toml"
            | "sql"
            | "htaccess"
            | "ini"
            | "env"
            | "yml"
            | "yaml"
            | "lock"
            | "json"
            | "importmap"
            | "svg"
            | "txt"
            | "md"
            | "csv"
            | "xml"
            | "ui"
            | "logic"
            | "xdb"
            | "wgsl"
            | "glsl"
            | "vert"
            | "frag"
            | "obj"
            | "mtl"
            | "gltf"
    )
}

/// Returns true for private/backend files that must never be served statically to the frontend.
pub fn is_backend_private_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let base = lower.rsplit('/').next().unwrap_or(&lower);
    if matches!(
        base,
        ".htaccess"
            | ".htpasswd"
            | ".env"
            | "cargo.toml"
            | "cargo.lock"
            | "manifest.json"
            | "permission.json"
            | "seed.json"
            | "database.seed.json"
    ) || base.starts_with(".env.")
    {
        return true;
    }
    matches!(
        ext_of(&lower).as_str(),
        "php"
            | "phtml"
            | "php5"
            | "php7"
            | "php8"
            | "pht"
            | "phps"
            | "inc"
            | "phar"
            | "tpl"
            | "rs"
            | "db"
            | "db-wal"
            | "db-shm"
            | "db-journal"
            | "sqlite"
            | "sqlite3"
            | "sql"
            | "ini"
            | "bak"
            | "log"
            | "sh"
            | "env"
            | "pem"
            | "key"
    )
}

fn canonical_rel_prefix(raw: &str) -> String {
    let mut s = raw.trim().replace('\\', "/");
    while let Some(rest) = s.strip_prefix("./") {
        s = rest.to_string();
    }
    s.trim_matches('/').to_string()
}

/// Returns true if a file belongs exclusively to the container's private backend
/// (either by sensitive filename/extension or because it matches `manifest.backend.entry` /
/// a dedicated non-frontend `manifest.backend.root`).
pub fn is_backend_private_for_manifest(path: &str, manifest: &ContainerManifest) -> bool {
    if is_backend_private_path(path) {
        return true;
    }
    let Some(backend) = &manifest.backend else {
        return false;
    };
    let norm = canonical_rel_prefix(path);
    let entry = canonical_rel_prefix(&backend.entry);
    if !entry.is_empty() && norm.eq_ignore_ascii_case(&entry) {
        return true;
    }
    if let Some(root) = &backend.root {
        let clean_root = canonical_rel_prefix(root);
        if !clean_root.is_empty() && clean_root != "." {
            let fe_root = canonical_rel_prefix(manifest.frontend_root.as_deref().unwrap_or(""));
            let main_norm = canonical_rel_prefix(&manifest.main);
            let root_prefix = format!("{clean_root}/");
            // Only mark the entire backend.root private when it doesn't overlap the frontend root or main entry.
            let overlaps_frontend = (!fe_root.is_empty()
                && (fe_root.eq_ignore_ascii_case(&clean_root)
                    || fe_root.to_ascii_lowercase().starts_with(&root_prefix.to_ascii_lowercase())))
                || main_norm.eq_ignore_ascii_case(&clean_root)
                || main_norm
                    .to_ascii_lowercase()
                    .starts_with(&root_prefix.to_ascii_lowercase());
            if !overlaps_frontend
                && norm
                    .to_ascii_lowercase()
                    .starts_with(&root_prefix.to_ascii_lowercase())
            {
                return true;
            }
        }
    }
    false
}

fn percent_decode_segment(seg: &str) -> Option<String> {
    let bytes = seg.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Resolve a relative, root-relative, or `https://app.softn.local/` URL against `base_path`
/// inside the container VFS. Returns `None` if external or attempting to escape root.
pub fn resolve_vfs_path(input: &str, base_path: &str) -> Option<String> {
    let raw = input.trim();
    if raw.is_empty()
        || raw.starts_with('#')
        || raw.starts_with("data:")
        || raw.starts_with("blob:")
        || raw.starts_with("javascript:")
        || raw.starts_with("softn:")
        || raw.starts_with("softn-vendor:")
    {
        return None;
    }

    let pathname: String;
    if raw.starts_with("//") {
        return None;
    } else if let Some(colon) = raw.find(':') {
        let scheme = &raw[..colon];
        if !scheme.is_empty()
            && scheme.as_bytes()[0].is_ascii_alphabetic()
            && scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
        {
            let lower_raw = raw.to_ascii_lowercase();
            let origin_lower = VIRTUAL_ORIGIN.to_ascii_lowercase();
            let prefix = format!("{origin_lower}/");
            if lower_raw.starts_with(&prefix) {
                let rest = &raw[prefix.len()..];
                pathname = format!("/{}", rest.split(&['?', '#'][..]).next().unwrap_or(""));
            } else if lower_raw == origin_lower
                || lower_raw.starts_with(&format!("{origin_lower}?"))
                || lower_raw.starts_with(&format!("{origin_lower}#"))
            {
                pathname = "/".to_string();
            } else {
                return None;
            }
        } else {
            pathname = raw
                .split(&['?', '#'][..])
                .next()
                .unwrap_or("")
                .replace('\\', "/");
        }
    } else {
        pathname = raw
            .split(&['?', '#'][..])
            .next()
            .unwrap_or("")
            .replace('\\', "/");
    }

    let combined = if raw.starts_with('?') {
        base_path.replace('\\', "/").trim_start_matches('/').to_string()
    } else if let Some(stripped) = pathname.strip_prefix('/') {
        stripped.to_string()
    } else {
        let clean_base = base_path.replace('\\', "/");
        let clean_base = clean_base.trim_start_matches('/');
        let dir = match clean_base.rfind('/') {
            Some(idx) => &clean_base[..=idx],
            None => "",
        };
        format!("{dir}{pathname}")
    };

    let mut resolved: Vec<String> = Vec::new();
    for raw_seg in combined.split('/') {
        if raw_seg.is_empty() {
            continue;
        }
        let decoded = percent_decode_segment(raw_seg)?;
        if decoded.is_empty() || decoded == "." {
            continue;
        }
        if decoded.contains('/') || decoded.contains('\\') || decoded.contains('\0') {
            return None;
        }
        if decoded == ".." {
            resolved.pop()?;
            continue;
        }
        if UNSAFE_SEGMENTS.contains(&decoded.as_str()) {
            return None;
        }
        resolved.push(decoded);
    }
    if resolved.is_empty() {
        None
    } else {
        Some(resolved.join("/"))
    }
}

/// Detect whether every entry shares a single wrapper folder (e.g. `dist/index.html` -> `index.html`).
fn strip_single_wrapper_dir(entries: BTreeMap<String, Vec<u8>>) -> BTreeMap<String, Vec<u8>> {
    if entries.is_empty() {
        return entries;
    }
    // Never strip if root already contains manifest.json or index.html
    if entries.contains_key("manifest.json") || entries.contains_key("index.html") {
        return entries;
    }
    let mut top_dirs = BTreeSet::new();
    for key in entries.keys() {
        let Some((first, rest)) = key.split_once('/') else {
            return entries;
        };
        if rest.is_empty() {
            return entries;
        }
        top_dirs.insert(first.to_string());
        if top_dirs.len() > 1 {
            return entries;
        }
    }
    let prefix = format!("{}/", top_dirs.into_iter().next().unwrap());
    // Strip only if the inner root actually looks like an app root.
    let inner_has_entry = entries.keys().any(|k| {
        let rest = &k[prefix.len()..];
        matches!(rest, "index.html" | "manifest.json" | "ui/main.ui" | "public/index.html")
    });
    if !inner_has_entry {
        return entries;
    }
    entries
        .into_iter()
        .map(|(k, v)| (k[prefix.len()..].to_string(), v))
        .collect()
}

fn extract_html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let start = lower.find("<title")?;
    let open_end = lower[start..].find('>')? + start + 1;
    let close = lower[open_end..].find("</title>")? + open_end;
    let title = html[open_end..close].trim();
    if title.is_empty() {
        None
    } else {
        Some(title.to_string())
    }
}

fn needs_full_javascript(code: &str) -> bool {
    code.contains("Intl")
        || code.contains("Temporal")
        || code.contains(".toLocaleString")
        || code.contains(".toLocaleDateString")
        || code.contains(".toLocaleTimeString")
        || code.contains(".toLocaleUpperCase")
        || code.contains(".toLocaleLowerCase")
        || code.contains(".localeCompare")
}

pub fn select_engine_tier(
    text_files: &BTreeMap<String, String>,
    python_packages: &[String],
) -> ZippEngineTier {
    let mut has_python = false;
    let mut wants_torch = python_packages.iter().any(|p| p == "torch");
    let mut has_ts = false;
    let mut wants_full_js = false;

    for (path, content) in text_files {
        let ext = ext_of(path);
        match ext.as_str() {
            "py" => {
                has_python = true;
                if content.contains("import torch") || content.contains("from torch") {
                    wants_torch = true;
                }
            }
            "ts" | "tsx" | "mts" => {
                has_ts = true;
            }
            "js" | "mjs" | "jsx" | "html" | "htm" | "logic"
                if !wants_full_js && needs_full_javascript(content) =>
            {
                wants_full_js = true;
            }
            _ => {}
        }
    }

    if has_python {
        if wants_torch {
            ZippEngineTier::PythonTorch
        } else {
            ZippEngineTier::Python
        }
    } else if has_ts {
        ZippEngineTier::Typescript
    } else if wants_full_js {
        ZippEngineTier::Javascript
    } else {
        ZippEngineTier::Lite
    }
}

impl ContainerArchive {
    /// Open and validate a `.softn` / `.zip` archive from raw bytes.
    #[cfg(feature = "full")]
    pub fn from_zip_bytes(bytes: &[u8]) -> Result<Self, String> {
        let ValidatedZip {
            sha256_id,
            entries,
            total_uncompressed_bytes,
        } = extract_zip(bytes)?;
        Self::from_raw_entries(sha256_id, entries, total_uncompressed_bytes)
    }

    /// Build a `ContainerArchive` from an in-memory map of path -> raw bytes (e.g. unpacked folder or Studio workspace).
    pub fn from_raw_entries(
        app_id: String,
        raw_entries: BTreeMap<String, Vec<u8>>,
        total_bytes: usize,
    ) -> Result<Self, String> {
        let entries = strip_single_wrapper_dir(raw_entries);
        let mut text_files = BTreeMap::new();
        let mut binary_files = BTreeMap::new();

        for (path, data) in entries {
            if is_text_path(&path) {
                let text = String::from_utf8_lossy(&data).into_owned();
                text_files.insert(path, text);
            } else {
                binary_files.insert(path, data);
            }
        }

        // Parse optional `permission.json`
        let raw_permissions = if let Some(perm_text) = text_files.get("permission.json") {
            serde_json::from_str::<Value>(perm_text)
                .map_err(|e| format!("Invalid permission.json: {e}"))?
        } else {
            serde_json::json!({ "permissions": {} })
        };
        #[cfg(feature = "full")]
        let permissions = inspect_declaration(&raw_permissions);

        // Parse optional `manifest.json` or perform zero-config discovery
        let manifest_json: Option<Value> = if let Some(m_text) = text_files.get("manifest.json") {
            Some(
                serde_json::from_str::<Value>(m_text)
                    .map_err(|e| format!("Invalid manifest.json: {e}"))?,
            )
        } else {
            None
        };

        let (mode, manifest) = Self::resolve_manifest(&manifest_json, &text_files, &binary_files)?;
        let frontend_text: BTreeMap<String, String> = text_files
            .iter()
            .filter(|(p, _)| !is_backend_private_for_manifest(p, &manifest))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let engine_tier = select_engine_tier(&frontend_text, &manifest.python_packages);

        Ok(Self {
            app_id,
            mode,
            engine_tier,
            manifest,
            raw_permissions,
            #[cfg(feature = "full")]
            permissions,
            text_files,
            binary_files,
            total_bytes,
        })
    }

    fn resolve_manifest(
        manifest_json: &Option<Value>,
        text_files: &BTreeMap<String, String>,
        binary_files: &BTreeMap<String, Vec<u8>>,
    ) -> Result<(ContainerMode, ContainerManifest), String> {
        if let Some(val) = manifest_json {
            let engine_num = val.get("engine").and_then(|v| v.as_u64()).map(|n| n as u8);
            let explicit_main = val
                .get("main")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            let discovered_main = explicit_main.unwrap_or_else(|| {
                if text_files.contains_key("public/index.html") {
                    "public/index.html".into()
                } else if text_files.contains_key("index.html") {
                    "index.html".into()
                } else if text_files.contains_key("ui/main.ui") {
                    "ui/main.ui".into()
                } else {
                    text_files
                        .keys()
                        .find(|k| k.ends_with(".html") || k.ends_with(".ui"))
                        .cloned()
                        .unwrap_or_else(|| "index.html".into())
                }
            });

            let main_lower = discovered_main.to_ascii_lowercase();
            let mode = if engine_num == Some(2) || main_lower.ends_with(".html") || main_lower.ends_with(".htm") {
                ContainerMode::Web
            } else if main_lower.ends_with(".ui") {
                ContainerMode::LegacyUi
            } else {
                ContainerMode::Web
            };

            let name = val
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string)
                .or_else(|| text_files.get(&discovered_main).and_then(|h| extract_html_title(h)))
                .unwrap_or_else(|| "SoftN App".into());

            let backend = val
                .get("backend")
                .and_then(|b| serde_json::from_value::<BackendConfig>(b.clone()).ok());
            let databases = val
                .get("databases")
                .and_then(|d| serde_json::from_value::<Vec<DatabaseConfig>>(d.clone()).ok())
                .unwrap_or_default();
            let python_packages = val
                .get("pythonPackages")
                .or_else(|| val.get("python_packages"))
                .and_then(|p| serde_json::from_value::<Vec<String>>(p.clone()).ok())
                .unwrap_or_default();
            let logic_files = val
                .get("files")
                .and_then(|f| f.get("logic"))
                .and_then(|l| serde_json::from_value::<Vec<String>>(l.clone()).ok())
                .unwrap_or_default();
            let theme = val
                .get("theme")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .or_else(|| {
                    val.get("config")
                        .and_then(|c| c.get("theme"))
                        .and_then(|t| t.get("mode"))
                        .and_then(|m| m.as_str())
                        .map(str::to_string)
                });

            let manifest = ContainerManifest {
                id: val.get("id").and_then(|v| v.as_str()).map(str::to_string),
                name,
                version: val
                    .get("version")
                    .and_then(|v| v.as_str())
                    .unwrap_or("1.0.0")
                    .to_string(),
                description: val.get("description").and_then(|v| v.as_str()).map(str::to_string),
                engine: engine_num,
                main: discovered_main,
                frontend_root: val.get("frontendRoot").and_then(|v| v.as_str()).map(str::to_string),
                theme,
                icon: val.get("icon").and_then(|v| v.as_str()).map(str::to_string),
                backend,
                databases,
                python_packages,
                logic_files,
            };
            return Ok((mode, manifest));
        }

        // Zero-config auto-discovery (no manifest.json!)
        let main = if text_files.contains_key("index.html") {
            "index.html".to_string()
        } else if text_files.contains_key("public/index.html") {
            "public/index.html".to_string()
        } else if text_files.contains_key("ui/main.ui") {
            "ui/main.ui".to_string()
        } else if let Some(first_html) = text_files.keys().find(|k| !k.contains('/') && k.ends_with(".html")) {
            first_html.clone()
        } else if let Some(first_ui) = text_files.keys().find(|k| k.ends_with(".ui")) {
            first_ui.clone()
        } else {
            return Err("Archive has no manifest.json, index.html, or .ui entry point".into());
        };

        let mode = if main.ends_with(".ui") {
            ContainerMode::LegacyUi
        } else {
            ContainerMode::Web
        };
        let name = text_files
            .get(&main)
            .and_then(|h| extract_html_title(h))
            .unwrap_or_else(|| "SoftN Container".into());

        // Zero-config PHP / SQLite discovery
        let backend = if text_files.contains_key("backend/index.php") {
            Some(BackendConfig {
                runtime: "php".into(),
                entry: "backend/index.php".into(),
                root: Some("backend".into()),
                mode: Some("api".into()),
                routes: vec!["/api/".into()],
                intercept_origins: vec![],
                env: BTreeMap::new(),
                php_mode: Some("sapi".into()),
            })
        } else if text_files.contains_key("backend/server.js") {
            Some(BackendConfig {
                runtime: "javascript".into(),
                entry: "backend/server.js".into(),
                root: Some("backend".into()),
                mode: Some("api".into()),
                routes: vec!["/api/".into()],
                intercept_origins: vec![],
                env: BTreeMap::new(),
                php_mode: None,
            })
        } else {
            None
        };

        let mut databases = Vec::new();
        for db_path in binary_files
            .keys()
            .filter(|k| k.ends_with(".db") || k.ends_with(".sqlite") || k.ends_with(".sqlite3"))
        {
            let file_name = db_path.rsplit('/').next().unwrap_or("app");
            let db_name = file_name
                .rsplit_once('.')
                .map(|(stem, _)| stem)
                .filter(|s| !s.is_empty())
                .unwrap_or("app")
                .to_string();
            databases.push(DatabaseConfig {
                name: db_name,
                engine: Some("sqlite".into()),
                file: Some(db_path.clone()),
                seed_sql: None,
                seed_json: None,
                persist: true,
                schema_version: None,
                migrations: vec![],
            });
        }

        let manifest = ContainerManifest {
            id: None,
            name,
            version: "1.0.0".into(),
            description: None,
            engine: Some(if mode == ContainerMode::Web { 2 } else { 1 }),
            main,
            frontend_root: if text_files.contains_key("public/index.html") {
                Some("public".into())
            } else {
                None
            },
            theme: None,
            icon: None,
            backend,
            databases,
            python_packages: vec![],
            logic_files: vec![],
        };
        Ok((mode, manifest))
    }

    pub fn has_file(&self, path: &str) -> bool {
        self.text_files.contains_key(path) || self.binary_files.contains_key(path)
    }

    pub fn read_text(&self, path: &str) -> Option<&str> {
        self.text_files.get(path).map(String::as_str)
    }

    pub fn read_bytes(&self, path: &str) -> Option<Vec<u8>> {
        if let Some(t) = self.text_files.get(path) {
            return Some(t.as_bytes().to_vec());
        }
        self.binary_files.get(path).cloned()
    }

    #[cfg(feature = "full")]
    pub fn read_base64(&self, path: &str) -> Option<String> {
        self.read_bytes(path).map(|b| B64.encode(b))
    }

    /// True if `path` belongs to the container's private backend and must not be exposed to the frontend.
    pub fn is_frontend_private_path(&self, path: &str) -> bool {
        is_backend_private_for_manifest(path, &self.manifest)
    }

    /// Resolve a path taking `frontendRoot` into account (for `/assets/...` in full-stack apps).
    pub fn resolve_frontend_path(&self, raw: &str, base_page: &str) -> Option<String> {
        let direct = resolve_vfs_path(raw, base_page)?;
        if self.has_file(&direct) {
            return Some(direct);
        }
        if let Some(root) = &self.manifest.frontend_root {
            let trimmed_root = root.trim_matches('/');
            if !trimmed_root.is_empty() && !direct.starts_with(&format!("{trimmed_root}/")) {
                let prefixed = format!("{trimmed_root}/{direct}");
                if self.has_file(&prefixed) {
                    return Some(prefixed);
                }
            }
        }
        Some(direct)
    }

    #[cfg(feature = "full")]
    pub fn summary(&self) -> ArchiveSummary {
        let mut files: Vec<String> = self
            .text_files
            .keys()
            .chain(self.binary_files.keys())
            .cloned()
            .collect();
        files.sort();
        let xdb_files: Vec<String> = self
            .text_files
            .keys()
            .filter(|k| k.ends_with(".xdb"))
            .cloned()
            .collect();
        ArchiveSummary {
            app_id: self.app_id.clone(),
            mode: self.mode,
            engine_tier: self.engine_tier,
            engine_file: self.engine_tier.engine_filename().into(),
            glue_file: self.engine_tier.glue_filename().into(),
            manifest: self.manifest.clone(),
            permissions: self.permissions.clone(),
            file_count: files.len(),
            total_bytes: self.total_bytes,
            files,
            xdb_files,
            has_backend: self.manifest.backend.is_some(),
            has_sqlite: !self.manifest.databases.is_empty(),
        }
    }
}

#[cfg(all(test, feature = "full"))]
mod tests {
    use super::*;
    use crate::zip::create_zip;

    #[test]
    fn auto_discovers_dist_folder_zero_config() {
        let mut files = BTreeMap::new();
        files.insert("dist/index.html".into(), b"<title>Kanban</title><div id='root'></div>".to_vec());
        files.insert("dist/app.js".into(), b"console.log(1)".to_vec());
        let zip_bytes = create_zip(&files).unwrap();
        let arch = ContainerArchive::from_zip_bytes(&zip_bytes).unwrap();
        assert_eq!(arch.mode, ContainerMode::Web);
        assert_eq!(arch.manifest.name, "Kanban");
        assert_eq!(arch.manifest.main, "index.html");
        assert_eq!(arch.engine_tier, ZippEngineTier::Lite);
    }

    #[test]
    fn resolves_vfs_paths_safely() {
        assert_eq!(resolve_vfs_path("./app.js", "index.html"), Some("app.js".into()));
        assert_eq!(resolve_vfs_path("../data/a.json", "assets/main.js"), Some("data/a.json".into()));
        assert_eq!(resolve_vfs_path("../../etc/passwd", "assets/main.js"), None);
        assert_eq!(resolve_vfs_path("assets/%2e%2e/%2e%2e/secret", "index.html"), None);
        assert_eq!(resolve_vfs_path("https://app.softn.local/api/items?x=1", "index.html"), Some("api/items".into()));
        assert_eq!(resolve_vfs_path("https://evil.com/x.js", "index.html"), None);
    }
}
