//! SoftN WebAssembly Container Kernel (`softn_wasm`).
//!
//! By default compiles the lean zero-React legacy SoftN v1 `.ui` compiler kernel
//! (`SoftNArchive::fromFilesJson`, `compileLegacyUiBundleJson`, `compileLegacyUiJson`,
//! `runtimeVersion`) without pulling ZIP/deflate/SHA/HTML/ESM/XDB crates into the
//! browser WASM binary. Enable `--features full` for the complete security/archive/XDB
//! WASM surface.

#[cfg(feature = "full")]
use base64::engine::general_purpose::STANDARD as B64;
#[cfg(feature = "full")]
use base64::Engine as _;
use serde_json::Value;
use softn_core::archive::{
    validate_entry_path, ContainerArchive, MAX_ZIP_ENTRIES, MAX_ZIP_FILE_BYTES, MAX_ZIP_TOTAL_BYTES,
};
#[cfg(feature = "full")]
use softn_core::archive::{mime_type_for, resolve_vfs_path, BackendConfig, ContainerMode};
#[cfg(feature = "full")]
use softn_core::capabilities::{
    describe_capability, inspect_declaration, nested_permissions, CAPABILITIES,
    CAPABILITY_SCHEMA_VERSION,
};
#[cfg(feature = "full")]
use softn_core::cookies::{match_backend_target, VirtualCookieJar};
#[cfg(feature = "full")]
use softn_core::css::sanitize_css;
#[cfg(feature = "full")]
use softn_core::egress::{check_external_url, check_frame_url, EgressPolicy};
#[cfg(feature = "full")]
use softn_core::esm::{resolve_module_specifier, transform_es_module};
#[cfg(feature = "full")]
use softn_core::htaccess::{evaluate_htaccess, parse_htaccess, HtaccessRequest};
#[cfg(feature = "full")]
use softn_core::html::{
    prepare_html_document, sanitize_asset_url, validate_dom_ops, validate_dom_ops_stateful,
    DomValidatorState,
};
#[cfg(feature = "full")]
use softn_core::jsx::transform_jsx;
use softn_core::legacy_ui::compile_legacy_ui;
#[cfg(feature = "full")]
use softn_core::xdb::XdbStore;
#[cfg(feature = "full")]
use softn_core::zip::{create_zip, inspect_zip, sha256_hex};
use softn_core::RUNTIME_VERSION;
use std::collections::BTreeMap;
#[cfg(feature = "full")]
use std::collections::BTreeSet;
use wasm_bindgen::prelude::*;

// Accommodates up to MAX_ZIP_FILE_BYTES (64 MiB) entries plus JSON/base64 framing.
const MAX_FILES_JSON_BYTES: usize = 96 * 1024 * 1024;

fn js_err(msg: impl Into<String>) -> JsValue {
    JsValue::from_str(&msg.into())
}

#[cfg(feature = "full")]
fn safe_timestamp_ms(now_ms: f64) -> i64 {
    if now_ms.is_finite() {
        now_ms.clamp(i64::MIN as f64, i64::MAX as f64) as i64
    } else {
        0
    }
}

#[cfg(feature = "full")]
fn parse_policy(policy_json: &str) -> EgressPolicy {
    if policy_json.trim().is_empty() {
        return EgressPolicy::default();
    }
    serde_json::from_str(policy_json).unwrap_or_default()
}

#[wasm_bindgen(js_name = runtimeVersion)]
pub fn runtime_version() -> String {
    RUNTIME_VERSION.to_string()
}

#[wasm_bindgen(js_name = compileLegacyUiJson)]
pub fn wasm_compile_legacy_ui_json(ui_source: &str, ui_path: &str) -> Result<String, JsValue> {
    let compiled = compile_legacy_ui(ui_source, ui_path, None).map_err(js_err)?;
    Ok(serde_json::to_string(&compiled).unwrap_or_else(|_| "{}".into()))
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = capabilitySchemaVersion)]
pub fn capability_schema_version() -> u32 {
    CAPABILITY_SCHEMA_VERSION
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = sha256Hex)]
pub fn wasm_sha256_hex(bytes: &[u8]) -> String {
    sha256_hex(bytes)
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = inspectZipJson)]
pub fn wasm_inspect_zip_json(bytes: &[u8]) -> Result<String, JsValue> {
    let info = inspect_zip(bytes).map_err(js_err)?;
    serde_json::to_string(&info).map_err(|e| js_err(e.to_string()))
}

/// Create a `.softn` ZIP from a JSON object `{ "path": "utf8 text" | { "base64": "..." } }`.
#[cfg(feature = "full")]
#[wasm_bindgen(js_name = createZipFromJson)]
pub fn wasm_create_zip_from_json(files_json: &str) -> Result<Vec<u8>, JsValue> {
    if files_json.len() > MAX_FILES_JSON_BYTES {
        return Err(js_err("Files JSON exceeds maximum allowed size"));
    }
    let map: BTreeMap<String, Value> =
        serde_json::from_str(files_json).map_err(|e| js_err(format!("Invalid files JSON: {e}")))?;
    if map.len() > MAX_ZIP_ENTRIES {
        return Err(js_err(format!("Too many files ({} > {MAX_ZIP_ENTRIES})", map.len())));
    }
    let mut raw = BTreeMap::new();
    let mut total = 0usize;
    for (path, val) in map {
        let Some(clean) = validate_entry_path(&path).map_err(js_err)? else {
            continue;
        };
        if raw.contains_key(&clean) {
            return Err(js_err(format!("Duplicate normalized file path: {clean}")));
        }
        let bytes = if let Some(s) = val.as_str() {
            if s.len() > MAX_ZIP_FILE_BYTES {
                return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
            }
            s.as_bytes().to_vec()
        } else if let Some(b64) = val.get("base64").and_then(|v| v.as_str()) {
            let max_b64 = (MAX_ZIP_FILE_BYTES / 3).saturating_mul(4).saturating_add(4);
            if b64.len() > max_b64 {
                return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
            }
            B64.decode(b64)
                .map_err(|e| js_err(format!("Invalid base64 for {clean}: {e}")))?
        } else {
            return Err(js_err(format!("Unsupported file value for {clean}")));
        };
        if bytes.len() > MAX_ZIP_FILE_BYTES {
            return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
        }
        total = total
            .checked_add(bytes.len())
            .filter(|&t| t <= MAX_ZIP_TOTAL_BYTES)
            .ok_or_else(|| js_err("Archive exceeds total uncompressed size limit"))?;
        raw.insert(clean, bytes);
    }
    create_zip(&raw).map_err(js_err)
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = checkExternalUrlJson)]
pub fn wasm_check_external_url_json(url: &str, policy_json: &str, origin_only: bool) -> String {
    let policy = parse_policy(policy_json);
    let decision = check_external_url(url, &policy, origin_only);
    serde_json::to_string(&decision).unwrap_or_else(|_| r#"{"allowed":false}"#.into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = checkFrameUrlJson)]
pub fn wasm_check_frame_url_json(url: &str, policy_json: &str) -> String {
    let policy = parse_policy(policy_json);
    let decision = check_frame_url(url, &policy);
    serde_json::to_string(&decision).unwrap_or_else(|_| r#"{"allowed":false}"#.into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = sanitizeCssJson)]
pub fn wasm_sanitize_css_json(css: &str, policy_json: &str, base_page: &str) -> String {
    let policy = parse_policy(policy_json);
    let mut assets = Vec::new();
    let mut blocked = Vec::new();
    let res = sanitize_css(css, |u| {
        sanitize_asset_url(u, base_page, &policy, false, None, &mut assets, &mut blocked)
    });
    serde_json::to_string(&res).unwrap_or_else(|_| r#"{"css":""}"#.into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = inspectPermissionsJson)]
pub fn wasm_inspect_permissions_json(perm_json: &str) -> Result<String, JsValue> {
    let val: Value =
        serde_json::from_str(perm_json).map_err(|e| js_err(format!("Invalid JSON: {e}")))?;
    let report = inspect_declaration(&val);
    serde_json::to_string(&report).map_err(|e| js_err(e.to_string()))
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = describeCapabilityJson)]
pub fn wasm_describe_capability_json(name: &str) -> String {
    serde_json::to_string(&describe_capability(name)).unwrap_or_else(|_| "{}".into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = listCapabilitiesJson)]
pub fn wasm_list_capabilities_json() -> String {
    let list: Vec<_> = CAPABILITIES.iter().map(|c| describe_capability(c)).collect();
    serde_json::to_string(&list).unwrap_or_else(|_| "[]".into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = nestedPermissionsJson)]
pub fn wasm_nested_permissions_json(declared_json: &str, outer_json: &str) -> Result<String, JsValue> {
    let dec: Value = serde_json::from_str(declared_json).map_err(|e| js_err(e.to_string()))?;
    let out: Value = serde_json::from_str(outer_json).map_err(|e| js_err(e.to_string()))?;
    serde_json::to_string(&nested_permissions(&dec, &out)).map_err(|e| js_err(e.to_string()))
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = transformEsModuleJson)]
pub fn wasm_transform_es_module_json(source: &str, module_url: &str) -> String {
    let res = transform_es_module(source, module_url);
    serde_json::to_string(&res).unwrap_or_else(|_| "{}".into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = resolveModuleSpecifierJson)]
pub fn wasm_resolve_module_specifier_json(
    specifier: &str,
    importer_path: &str,
    import_map_json: &str,
    known_files_json: &str,
) -> String {
    let import_map: BTreeMap<String, String> =
        serde_json::from_str(import_map_json).unwrap_or_default();
    let known: BTreeSet<String> = serde_json::from_str(known_files_json).unwrap_or_default();
    let resolved = resolve_module_specifier(specifier, importer_path, &import_map, |p| {
        known.contains(p)
    });
    serde_json::to_string(&resolved).unwrap_or_else(|_| "{}".into())
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = transformJsx)]
pub fn wasm_transform_jsx(source: &str) -> String {
    transform_jsx(source)
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = evaluateHtaccessJson)]
pub fn wasm_evaluate_htaccess_json(
    htaccess_content: &str,
    dir_prefix: &str,
    req_json: &str,
    known_files_json: &str,
) -> Result<String, JsValue> {
    let parsed = parse_htaccess(dir_prefix, htaccess_content);
    let req: HtaccessRequest =
        serde_json::from_str(req_json).map_err(|e| js_err(format!("Invalid request JSON: {e}")))?;
    let files: BTreeSet<String> = serde_json::from_str(known_files_json).unwrap_or_default();
    let outcome = evaluate_htaccess(
        &parsed,
        &req,
        |p| files.contains(p.trim_start_matches('/')),
        |d| {
            let trimmed = d.trim_matches('/');
            if trimmed.is_empty() {
                !files.is_empty()
            } else {
                let prefix = format!("{trimmed}/");
                files.iter().any(|f| f.starts_with(&prefix))
            }
        },
    );
    serde_json::to_string(&outcome).map_err(|e| js_err(e.to_string()))
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = matchBackendTargetJson)]
pub fn wasm_match_backend_target_json(
    url: &str,
    backend_config_json: &str,
) -> Result<Option<String>, JsValue> {
    let cfg: BackendConfig = serde_json::from_str(backend_config_json)
        .map_err(|e| js_err(format!("Invalid backend config: {e}")))?;
    match match_backend_target(url, &cfg) {
        Some(m) => Ok(Some(
            serde_json::to_string(&m).map_err(|e| js_err(e.to_string()))?,
        )),
        None => Ok(None),
    }
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = validateDomOpsJson)]
pub fn wasm_validate_dom_ops_json(
    ops_json: &str,
    base_page: &str,
    policy_json: &str,
) -> Result<String, JsValue> {
    if ops_json.len() > MAX_FILES_JSON_BYTES {
        return Err(js_err("DOM ops JSON exceeds maximum allowed size"));
    }
    let ops: Vec<Value> = serde_json::from_str(ops_json).map_err(|e| js_err(e.to_string()))?;
    let policy = parse_policy(policy_json);
    let safe = validate_dom_ops(&ops, base_page, &policy, None);
    serde_json::to_string(&safe).map_err(|e| js_err(e.to_string()))
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = resolveVfsPath)]
pub fn wasm_resolve_vfs_path(input: &str, base_path: &str) -> Option<String> {
    resolve_vfs_path(input, base_path)
}

#[cfg(feature = "full")]
#[wasm_bindgen(js_name = mimeTypeFor)]
pub fn wasm_mime_type_for(path: &str) -> String {
    mime_type_for(path).to_string()
}

/// Live in-memory `.softn` container archive held in WASM linear memory.
#[wasm_bindgen]
pub struct SoftNArchive {
    inner: ContainerArchive,
    #[cfg(feature = "full")]
    dom_state: DomValidatorState,
}

fn decode_file_value(clean: &str, v: &Value) -> Result<Option<Vec<u8>>, JsValue> {
    if let Some(s) = v.as_str() {
        if s.len() > MAX_ZIP_FILE_BYTES {
            return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
        }
        return Ok(Some(s.as_bytes().to_vec()));
    }
    #[cfg(feature = "full")]
    if let Some(b64) = v.get("base64").and_then(|x| x.as_str()) {
        let max_b64 = (MAX_ZIP_FILE_BYTES / 3).saturating_mul(4).saturating_add(4);
        if b64.len() > max_b64 {
            return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
        }
        return B64.decode(b64).map(Some).map_err(|e| js_err(e.to_string()));
    }
    let _ = clean;
    Ok(None)
}

#[wasm_bindgen]
impl SoftNArchive {
    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = fromZip)]
    pub fn from_zip(bytes: &[u8]) -> Result<SoftNArchive, JsValue> {
        let inner = ContainerArchive::from_zip_bytes(bytes).map_err(js_err)?;
        Ok(Self { inner, dom_state: DomValidatorState::default() })
    }

    #[wasm_bindgen(js_name = fromFilesJson)]
    pub fn from_files_json(files_json: &str, app_id: Option<String>) -> Result<SoftNArchive, JsValue> {
        if files_json.len() > MAX_FILES_JSON_BYTES {
            return Err(js_err("Files JSON exceeds maximum allowed size"));
        }
        let map: BTreeMap<String, Value> =
            serde_json::from_str(files_json).map_err(|e| js_err(e.to_string()))?;
        if map.len() > MAX_ZIP_ENTRIES {
            return Err(js_err(format!("Too many files ({} > {MAX_ZIP_ENTRIES})", map.len())));
        }
        let mut raw = BTreeMap::new();
        let mut total = 0usize;
        for (k, v) in map {
            let Some(clean) = validate_entry_path(&k).map_err(js_err)? else {
                continue;
            };
            if raw.contains_key(&clean) {
                return Err(js_err(format!("Duplicate normalized file path: {clean}")));
            }
            let Some(bytes) = decode_file_value(&clean, &v)? else {
                continue;
            };
            if bytes.len() > MAX_ZIP_FILE_BYTES {
                return Err(js_err(format!("File '{clean}' exceeds maximum allowed size")));
            }
            total = total
                .checked_add(bytes.len())
                .filter(|&t| t <= MAX_ZIP_TOTAL_BYTES)
                .ok_or_else(|| js_err("Archive exceeds total uncompressed size limit"))?;
            raw.insert(clean, bytes);
        }
        let id = app_id.unwrap_or_else(|| {
            #[cfg(feature = "full")]
            {
                use sha2::{Digest, Sha256};
                let mut hasher = Sha256::new();
                for (k, v) in &raw {
                    hasher.update((k.len() as u32).to_le_bytes());
                    hasher.update(k.as_bytes());
                    hasher.update((v.len() as u32).to_le_bytes());
                    hasher.update(v);
                }
                let digest = hasher.finalize();
                let mut hex = String::with_capacity(7 + 64);
                hex.push_str("sha256:");
                for b in digest {
                    use std::fmt::Write;
                    let _ = write!(&mut hex, "{b:02x}");
                }
                hex
            }
            #[cfg(not(feature = "full"))]
            {
                "legacy-ui".to_string()
            }
        });
        let inner = ContainerArchive::from_raw_entries(id, raw, total).map_err(js_err)?;
        Ok(Self {
            inner,
            #[cfg(feature = "full")]
            dom_state: DomValidatorState::default(),
        })
    }

    #[wasm_bindgen(js_name = hasFile)]
    pub fn has_file(&self, path: &str) -> bool {
        self.inner.has_file(path)
    }

    #[wasm_bindgen(js_name = readText)]
    pub fn read_text(&self, path: &str) -> Option<String> {
        self.inner.read_text(path).map(str::to_string)
    }

    /// Compile a legacy SoftN v1 `.ui` entry (along with its imported `.ui` components and
    /// `.logic` scripts) into standard HTML + CSS + ES module JavaScript without React.
    /// Also returns `.xdb` seed paths so the container can hydrate `softn:db` on first boot.
    #[wasm_bindgen(js_name = compileLegacyUiBundleJson)]
    pub fn compile_legacy_ui_bundle_json(&self, page_path: Option<String>) -> Result<String, JsValue> {
        let raw = page_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(self.inner.manifest.main.trim());
        let target = self
            .inner
            .resolve_frontend_path(raw, "")
            .or_else(|| self.inner.resolve_frontend_path(raw, &self.inner.manifest.main))
            .ok_or_else(|| js_err(format!("Invalid .ui entry: {raw}")))?;
        if self.inner.is_frontend_private_path(&target) {
            return Err(js_err(format!("Access denied for private path: {target}")));
        }
        let ui_src = self
            .inner
            .read_text(&target)
            .ok_or_else(|| js_err(format!("Missing .ui entry: {target}")))?;
        let compiled = compile_legacy_ui(ui_src, &target, Some(&self.inner)).map_err(js_err)?;
        let html_path = "__legacy_ui_index.html".to_string();
        let entry_js_path = "__legacy_ui_entry.js".to_string();
        let xdb_files: Vec<String> = self
            .inner
            .text_files
            .keys()
            .filter(|k| k.ends_with(".xdb"))
            .cloned()
            .collect();
        let payload = serde_json::json!({
            "html": compiled.html,
            "htmlPath": html_path,
            "entryJsPath": entry_js_path,
            "entryJs": compiled.js,
            "css": compiled.css,
            "title": self.inner.manifest.name,
            "collections": compiled.collections,
            "xdbFiles": xdb_files,
            "pythonFiles": compiled.python_files,
            "diagnostics": compiled.diagnostics,
        });
        serde_json::to_string(&payload).map_err(|e| js_err(e.to_string()))
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = summaryJson)]
    pub fn summary_json(&self) -> String {
        serde_json::to_string(&self.inner.summary()).unwrap_or_else(|_| "{}".into())
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = readBytes)]
    pub fn read_bytes(&self, path: &str) -> Option<Vec<u8>> {
        self.inner.read_bytes(path)
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = readFrontendBytes)]
    pub fn read_frontend_bytes(&self, path: &str) -> Option<Vec<u8>> {
        if self.inner.is_frontend_private_path(path) {
            return None;
        }
        self.inner.read_bytes(path)
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = readBase64)]
    pub fn read_base64(&self, path: &str) -> Option<String> {
        self.inner.read_base64(path)
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = textFilesJson)]
    pub fn text_files_json(&self) -> String {
        serde_json::to_string(&self.inner.text_files).unwrap_or_else(|_| "{}".into())
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = frontendTextFilesJson)]
    pub fn frontend_text_files_json(&self) -> String {
        let filtered: BTreeMap<&String, &String> = self
            .inner
            .text_files
            .iter()
            .filter(|(k, _)| !self.inner.is_frontend_private_path(k))
            .collect();
        serde_json::to_string(&filtered).unwrap_or_else(|_| "{}".into())
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = binaryFilesBase64Json)]
    pub fn binary_files_base64_json(&self) -> String {
        let mut map = BTreeMap::new();
        for (k, v) in &self.inner.binary_files {
            map.insert(k.clone(), B64.encode(v));
        }
        serde_json::to_string(&map).unwrap_or_else(|_| "{}".into())
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = preparePageJson)]
    pub fn prepare_page_json(&mut self, page_path: Option<String>, policy_json: &str) -> Result<String, JsValue> {
        let policy = parse_policy(policy_json);
        let target = match page_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            None => {
                let raw = self.inner.manifest.main.trim();
                self.inner
                    .resolve_frontend_path(raw, "")
                    .ok_or_else(|| js_err(format!("Invalid manifest entry: {raw}")))?
            }
            Some(p) => {
                if let Some(root_res) = self.inner.resolve_frontend_path(p, "") {
                    if self.inner.has_file(&root_res) {
                        root_res
                    } else {
                        self.inner
                            .resolve_frontend_path(p, &self.inner.manifest.main)
                            .unwrap_or(root_res)
                    }
                } else {
                    self.inner
                        .resolve_frontend_path(p, &self.inner.manifest.main)
                        .ok_or_else(|| js_err(format!("Invalid page path: {p}")))?
                }
            }
        };
        if self.inner.is_frontend_private_path(&target) {
            return Err(js_err(format!("Access denied to private backend file: {target}")));
        }

        if target.to_ascii_lowercase().ends_with(".ui")
            || (self.inner.mode == ContainerMode::LegacyUi && page_path.is_none())
        {
            let ui_src = self
                .inner
                .read_text(&target)
                .ok_or_else(|| js_err(format!("Missing .ui entry: {target}")))?
                .to_string();
            let compiled = compile_legacy_ui(&ui_src, &target, Some(&self.inner)).map_err(js_err)?;
            let entry_js_path = "__legacy_ui_entry.js".to_string();
            let virtual_html_path = "__legacy_ui_index.html".to_string();
            self.inner.text_files.insert(entry_js_path, compiled.js);
            let mut prep =
                prepare_html_document(&compiled.html, &virtual_html_path, &policy, Some(&self.inner));
            if prep.title.is_empty() {
                prep.title = self.inner.manifest.name.clone();
            }
            self.dom_state.reset_from_seed(&prep.body_children);
            return serde_json::to_string(&prep).map_err(|e| js_err(e.to_string()));
        }

        let html_src = self
            .inner
            .read_text(&target)
            .ok_or_else(|| js_err(format!("Missing HTML entry: {target}")))?;
        let prep = prepare_html_document(html_src, &target, &policy, Some(&self.inner));
        self.dom_state.reset_from_seed(&prep.body_children);
        serde_json::to_string(&prep).map_err(|e| js_err(e.to_string()))
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = validateDomOpsJson)]
    pub fn validate_dom_ops_json(
        &mut self,
        ops_json: &str,
        base_page: &str,
        policy_json: &str,
    ) -> Result<String, JsValue> {
        if ops_json.len() > MAX_FILES_JSON_BYTES {
            return Err(js_err("DOM ops JSON exceeds maximum allowed size"));
        }
        let ops: Vec<Value> = serde_json::from_str(ops_json).map_err(|e| js_err(e.to_string()))?;
        let policy = parse_policy(policy_json);
        let safe = validate_dom_ops_stateful(&ops, base_page, &policy, Some(&self.inner), &mut self.dom_state);
        serde_json::to_string(&safe).map_err(|e| js_err(e.to_string()))
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = putTextFile)]
    pub fn put_text_file(&mut self, path: &str, content: &str) -> Result<(), JsValue> {
        let Some(clean) = validate_entry_path(path).map_err(js_err)? else {
            return Err(js_err("Invalid file path"));
        };
        if content.len() > MAX_ZIP_FILE_BYTES {
            return Err(js_err("File exceeds maximum allowed size"));
        }
        let already_exists =
            self.inner.text_files.contains_key(&clean) || self.inner.binary_files.contains_key(&clean);
        let cur_entries = self.inner.text_files.len() + self.inner.binary_files.len();
        if !already_exists && cur_entries >= MAX_ZIP_ENTRIES {
            return Err(js_err("Archive exceeds maximum allowed file count"));
        }
        let prev_bin_len = self.inner.binary_files.get(&clean).map(|b| b.len()).unwrap_or(0);
        let prev_txt_len = self.inner.text_files.get(&clean).map(|s| s.len()).unwrap_or(0);
        let next_total = self
            .inner
            .total_bytes
            .saturating_sub(prev_bin_len + prev_txt_len)
            .saturating_add(content.len());
        if next_total > MAX_ZIP_TOTAL_BYTES {
            return Err(js_err("Archive exceeds maximum allowed total size"));
        }
        self.inner.binary_files.remove(&clean);
        self.inner.text_files.insert(clean, content.to_string());
        self.inner.total_bytes = next_total;
        Ok(())
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = deleteFile)]
    pub fn delete_file(&mut self, path: &str) -> bool {
        let key = match validate_entry_path(path) {
            Ok(Some(clean)) => clean,
            _ => path.to_string(),
        };
        let a = self.inner.text_files.remove(&key);
        let b = self.inner.binary_files.remove(&key);
        let removed_bytes = a.as_ref().map(|s| s.len()).unwrap_or(0) + b.as_ref().map(|v| v.len()).unwrap_or(0);
        self.inner.total_bytes = self.inner.total_bytes.saturating_sub(removed_bytes);
        a.is_some() || b.is_some()
    }

    #[cfg(feature = "full")]
    #[wasm_bindgen(js_name = exportZip)]
    pub fn export_zip(&self) -> Result<Vec<u8>, JsValue> {
        let mut all = BTreeMap::new();
        for (k, v) in &self.inner.text_files {
            if k != "__legacy_ui_entry.js" {
                all.insert(k.clone(), v.as_bytes().to_vec());
            }
        }
        for (k, v) in &self.inner.binary_files {
            all.insert(k.clone(), v.clone());
        }
        create_zip(&all).map_err(js_err)
    }
}

/// Synchronous local XDB collection store running inside WASM linear memory.
#[cfg(feature = "full")]
#[wasm_bindgen]
pub struct SoftNXdb {
    inner: XdbStore,
}

#[cfg(feature = "full")]
impl Default for SoftNXdb {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(feature = "full")]
#[wasm_bindgen]
impl SoftNXdb {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: XdbStore::new(),
        }
    }

    #[wasm_bindgen(js_name = loadXdbJson)]
    pub fn load_xdb_json(&mut self, json: &str, now_ms: f64) -> Result<usize, JsValue> {
        self.inner.load_xdb_json(json, safe_timestamp_ms(now_ms)).map_err(js_err)
    }

    #[wasm_bindgen(js_name = collectionsJson)]
    pub fn collections_json(&self) -> String {
        serde_json::to_string(&self.inner.collections_list()).unwrap_or_else(|_| "[]".into())
    }

    #[wasm_bindgen(js_name = queryJson)]
    pub fn query_json(&self, collection: &str) -> String {
        serde_json::to_string(&self.inner.query(collection)).unwrap_or_else(|_| "[]".into())
    }

    #[wasm_bindgen(js_name = getJson)]
    pub fn get_json(&self, id: &str) -> Option<String> {
        self.inner
            .get(id)
            .and_then(|r| serde_json::to_string(&r).ok())
    }

    #[wasm_bindgen(js_name = createJson)]
    pub fn create_json(&mut self, collection: &str, data_json: &str, now_ms: f64) -> Result<String, JsValue> {
        let data: Value = serde_json::from_str(data_json).map_err(|e| js_err(e.to_string()))?;
        let rec = self
            .inner
            .create(collection, data, safe_timestamp_ms(now_ms))
            .map_err(js_err)?;
        serde_json::to_string(&rec).map_err(|e| js_err(e.to_string()))
    }

    #[wasm_bindgen(js_name = updateJson)]
    pub fn update_json(&mut self, id: &str, patch_json: &str, now_ms: f64) -> Result<Option<String>, JsValue> {
        let patch: Value = serde_json::from_str(patch_json).map_err(|e| js_err(e.to_string()))?;
        Ok(self
            .inner
            .update(id, patch, safe_timestamp_ms(now_ms))
            .and_then(|r| serde_json::to_string(&r).ok()))
    }

    pub fn delete(&mut self, id: &str) -> bool {
        self.inner.delete(id)
    }

    #[wasm_bindgen(js_name = exportSnapshotJson)]
    pub fn export_snapshot_json(&self) -> String {
        self.inner.export_snapshot_json()
    }

    #[wasm_bindgen(js_name = importSnapshotJson)]
    pub fn import_snapshot_json(&mut self, json: &str) -> Result<(), JsValue> {
        self.inner.import_snapshot_json(json).map_err(js_err)
    }
}

/// Isolated container-scoped Virtual Cookie Jar.
#[cfg(feature = "full")]
#[wasm_bindgen]
pub struct SoftNCookieJar {
    inner: VirtualCookieJar,
}

#[cfg(feature = "full")]
impl Default for SoftNCookieJar {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(feature = "full")]
#[wasm_bindgen]
impl SoftNCookieJar {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: VirtualCookieJar::new(),
        }
    }

    #[wasm_bindgen(js_name = setCookie)]
    pub fn set_cookie(&mut self, header: &str, path: &str, now_ms: f64) {
        self.inner.set_cookie(header, path, safe_timestamp_ms(now_ms));
    }

    #[wasm_bindgen(js_name = cookieHeader)]
    pub fn cookie_header(&mut self, path: &str, now_ms: f64, include_http_only: bool) -> String {
        self.inner
            .cookie_header(path, safe_timestamp_ms(now_ms), include_http_only)
    }

    #[wasm_bindgen(js_name = listJson)]
    pub fn list_json(&self) -> String {
        serde_json::to_string(&self.inner.list()).unwrap_or_else(|_| "[]".into())
    }

    pub fn clear(&mut self) {
        self.inner.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use softn_core::archive::ContainerMode;
    use std::collections::BTreeMap;

    #[test]
    fn exposes_runtime_version() {
        assert!(!runtime_version().is_empty());
    }

    #[cfg(feature = "full")]
    #[test]
    fn exposes_cookie_jar() {
        let mut jar = SoftNCookieJar::new();
        jar.set_cookie("sid=abc123; Path=/; HttpOnly", "/", 1000.0);
        assert_eq!(jar.cookie_header("/", 1000.0, false), "");
        assert_eq!(jar.cookie_header("/", 1000.0, true), "sid=abc123");
        jar.clear();
        assert_eq!(jar.list_json(), "[]");
    }

    #[test]
    fn archive_and_legacy_ui_bundle_compile_cleanly() {
        let mut files = BTreeMap::new();
        files.insert(
            "manifest.json".to_string(),
            br#"{"name":"WasmTestApp","main":"ui/main.ui"}"#.to_vec(),
        );
        files.insert(
            "ui/main.ui".to_string(),
            br#"<logic>let n = 1;</logic><App><p>{n}</p></App>"#.to_vec(),
        );
        let archive = ContainerArchive::from_raw_entries("wasmtest".into(), files, 500).unwrap();
        assert_eq!(archive.mode, ContainerMode::LegacyUi);
        let compiled = compile_legacy_ui(
            archive.read_text("ui/main.ui").unwrap(),
            "ui/main.ui",
            Some(&archive),
        )
        .unwrap();
        assert!(compiled.html.contains("<title>WasmTestApp</title>"));
        assert!(compiled.js.contains("let n = 1;"));
    }
}
