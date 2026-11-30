//! Canonical SoftN Capability Schema (v5) and permission declaration inspector.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const CAPABILITY_SCHEMA_VERSION: u32 = 5;

pub const CAPABILITIES: &[&str] = &[
    "net",
    "camera",
    "mic",
    "files",
    "qr",
    "ai",
    "gpu",
    "sync",
    "storage",
    "accel",
    "bluetooth",
    "location",
    "haptics",
    "notifications",
    "sqlite-workspace",
    "app-preview",
    "app-deploy",
];

pub const STORAGE_POLICIES: &[&str] = &[
    "public",
    "append-only",
    "owner-write",
    "private",
    "publisher",
];

const BLOCKED_KEYS: &[&str] = &["__proto__", "constructor", "prototype"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CapabilityInfo {
    pub name: String,
    pub label: String,
    pub summary: String,
    pub sensitive: bool,
    pub known: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeclarationReport {
    pub requested: Vec<String>,
    pub unknown: Vec<String>,
    pub malformed: Vec<String>,
    pub storage_policies: BTreeMap<String, String>,
    pub net_allowed_hosts: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PermissionConfig {
    #[serde(default)]
    pub permissions: BTreeMap<String, Value>,
}

pub fn is_capability(name: &str) -> bool {
    CAPABILITIES.contains(&name)
}

pub fn is_storage_policy(policy: &str) -> bool {
    STORAGE_POLICIES.contains(&policy)
}

pub fn describe_capability(name: &str) -> CapabilityInfo {
    let (label, summary, sensitive, known) = match name {
        "net" => ("Network", "may call the internet; the runtime asks you first", true, true),
        "camera" => ("Camera", "may take pictures, with your permission", true, true),
        "mic" => ("Microphone", "may record audio, with your permission", true, true),
        "files" => (
            "File chooser & saving",
            "may open files you pick via a file chooser or save files it creates (cannot browse your folders)",
            true,
            true,
        ),
        "qr" => ("QR codes", "scans QR codes with your camera", true, true),
        "ai" => ("AI models", "downloads and runs a model in your browser", false, true),
        "gpu" => ("GPU", "uses your graphics card for compute", false, true),
        "sync" => ("Sync", "replicates its data to your other devices and to peers", false, true),
        "storage" => (
            "Server storage",
            "keeps records in its own database on this site, shared with everyone running the app unless a collection says otherwise",
            false,
            true,
        ),
        "accel" => (
            "Host acceleration",
            "runs numeric code on your browser's own engine, bound to its own data",
            false,
            true,
        ),
        "bluetooth" => ("Bluetooth", "scans and connects to nearby Bluetooth Low Energy devices, with your permission", true, true),
        "location" => ("Location", "reads your device GPS or approximate location, with your permission", true, true),
        "haptics" => ("Haptics", "triggers device vibration and tactile feedback", false, true),
        "notifications" => ("Notifications", "displays local notifications on your device", false, true),
        "sqlite-workspace" => ("Temporary databases", "creates isolated temporary SQLite databases for local data processing", false, true),
        "app-preview" => ("App previews", "runs generated SoftN applications inside an isolated temporary preview sandbox", false, true),
        "app-deploy" => ("App publishing", "offers generated applications to the host platform with your confirmation", true, true),
        _ => (name, "a capability this build does not describe", false, false),
    };
    CapabilityInfo {
        name: name.to_string(),
        label: label.to_string(),
        summary: summary.to_string(),
        sensitive,
        known,
    }
}

fn is_valid_collection_name(name: &str) -> bool {
    if name == "*" {
        return true;
    }
    if BLOCKED_KEYS.contains(&name) {
        return false;
    }
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > 32 {
        return false;
    }
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_')
}

/// Inspect a parsed `permission.json` JSON value against schema v5.
pub fn inspect_declaration(config: &Value) -> DeclarationReport {
    let mut report = DeclarationReport::default();
    let Some(obj) = config.as_object() else {
        report.malformed.push("permissions".to_string());
        return report;
    };
    let Some(perms_val) = obj.get("permissions") else {
        return report;
    };
    if perms_val.is_null() {
        return report;
    }
    let Some(declared) = perms_val.as_object() else {
        report.malformed.push("permissions".to_string());
        return report;
    };

    for (name, entry) in declared {
        if !is_capability(name) {
            report.unknown.push(name.clone());
            continue;
        }
        if entry.is_null() {
            continue;
        }
        let Some(entry_obj) = entry.as_object() else {
            report.malformed.push(name.clone());
            continue;
        };
        if let Some(enabled) = entry_obj.get("enabled") {
            if !enabled.is_boolean() {
                report.malformed.push(name.clone());
                continue;
            }
        }
        let is_enabled = entry_obj.get("enabled").and_then(|v| v.as_bool()) == Some(true);
        if name == "storage" && is_enabled {
            if let Some(cols) = entry_obj.get("collections") {
                read_storage_policies(cols, &mut report);
            }
        }
        if name == "net" && is_enabled {
            if let Some(raw_hosts) = entry_obj
                .get("allowed_hosts")
                .or_else(|| entry_obj.get("allowedHosts"))
            {
                if let Some(hosts) = raw_hosts.as_array() {
                    let mut valid_count = 0usize;
                    for h in hosts {
                        match h.as_str() {
                            Some(s) => {
                                let trimmed = s.trim();
                                if !trimmed.is_empty() {
                                    report.net_allowed_hosts.push(trimmed.to_string());
                                    valid_count += 1;
                                } else {
                                    report.malformed.push("net.allowed_hosts".to_string());
                                }
                            }
                            None => {
                                report.malformed.push("net.allowed_hosts".to_string());
                            }
                        }
                    }
                    // Explicit empty `allowed_hosts: []` must never widen to allow-all `*`.
                    if valid_count == 0 {
                        report.malformed.push("net.allowed_hosts".to_string());
                    }
                } else {
                    report.malformed.push("net.allowed_hosts".to_string());
                }
            }
        }
    }

    for &cap in CAPABILITIES {
        if let Some(entry) = declared.get(cap).and_then(|v| v.as_object()) {
            if entry.get("enabled").and_then(|v| v.as_bool()) == Some(true) {
                // Fail closed when `net.allowed_hosts` is malformed so it can never widen to allow-all.
                if cap == "net" && report.malformed.iter().any(|m| m == "net.allowed_hosts") {
                    continue;
                }
                report.requested.push(cap.to_string());
            }
        }
    }

    report
}

fn read_storage_policies(collections: &Value, report: &mut DeclarationReport) {
    let Some(obj) = collections.as_object() else {
        report.malformed.push("storage.collections".to_string());
        return;
    };
    for (col, val) in obj {
        if !is_valid_collection_name(col) {
            report.malformed.push(format!("storage.collections.{col}"));
            continue;
        }
        match val.as_str() {
            Some(p) if is_storage_policy(p) => {
                report.storage_policies.insert(col.clone(), p.to_string());
            }
            _ => {
                report.malformed.push(format!("storage.collections.{col}"));
            }
        }
    }
}

enum FieldState<T> {
    Absent,
    Malformed,
    Present(T),
}

fn extract_allowed_hosts(entry: &Map<String, Value>) -> FieldState<Vec<String>> {
    let Some(raw) = entry
        .get("allowed_hosts")
        .or_else(|| entry.get("allowedHosts"))
    else {
        return FieldState::Absent;
    };
    let Some(arr) = raw.as_array() else {
        return FieldState::Malformed;
    };
    let mut hosts = Vec::with_capacity(arr.len());
    for v in arr {
        let Some(s) = v.as_str() else {
            return FieldState::Malformed;
        };
        let clean = s.trim().to_ascii_lowercase().trim_end_matches('.').to_string();
        if clean.is_empty() {
            return FieldState::Malformed;
        }
        hosts.push(clean);
    }
    if hosts.is_empty() {
        return FieldState::Malformed;
    }
    FieldState::Present(hosts)
}

fn extract_storage_collections(entry: &Map<String, Value>) -> FieldState<&Map<String, Value>> {
    let Some(raw) = entry.get("collections") else {
        return FieldState::Absent;
    };
    match raw.as_object() {
        Some(obj) => FieldState::Present(obj),
        None => FieldState::Malformed,
    }
}

/// Returns true if `candidate` host rule is covered by `outer_rule` (so nested does not escalate).
fn host_rule_within(candidate: &str, outer_rule: &str) -> bool {
    if outer_rule == "*" {
        return true;
    }
    if candidate == "*" {
        return false;
    }
    if let Some(outer_suf) = outer_rule.strip_prefix("*.") {
        if outer_suf.is_empty() || !outer_suf.contains('.') {
            return false;
        }
        if let Some(cand_suf) = candidate.strip_prefix("*.") {
            return cand_suf == outer_suf || cand_suf.ends_with(&format!(".{outer_suf}"));
        }
        return candidate.ends_with(&format!(".{outer_suf}")) && candidate.len() > outer_suf.len() + 1;
    }
    candidate == outer_rule
}

/// Intersect a nested app's declared permissions with the outer app's permissions.
/// Deployment/preview privileges (`app-deploy`, `app-preview`) and prototype-polluting keys
/// are never delegated, and host/collection scopes are strictly intersected (never escalated).
pub fn nested_permissions(declared: &Value, outer: &Value) -> Value {
    let mut out = Map::new();
    let asked = declared.get("permissions").and_then(|v| v.as_object());
    let had = outer.get("permissions").and_then(|v| v.as_object());
    if let (Some(asked), Some(had)) = (asked, had) {
        for (name, asked_entry) in asked {
            if BLOCKED_KEYS.contains(&name.as_str())
                || !is_capability(name)
                || name == "app-deploy"
                || name == "app-preview"
            {
                continue;
            }
            let Some(asked_obj) = asked_entry.as_object() else {
                continue;
            };
            if asked_obj.get("enabled").and_then(|v| v.as_bool()) != Some(true) {
                continue;
            }
            let Some(outer_obj) = had.get(name).and_then(|v| v.as_object()) else {
                continue;
            };
            if outer_obj.get("enabled").and_then(|v| v.as_bool()) != Some(true) {
                continue;
            }

            if name == "net" {
                let asked_state = extract_allowed_hosts(asked_obj);
                let outer_state = extract_allowed_hosts(outer_obj);
                let mut net_obj = Map::new();
                net_obj.insert("enabled".to_string(), Value::Bool(true));

                match (asked_state, outer_state) {
                    (FieldState::Malformed, _) | (_, FieldState::Malformed) => {
                        // Fail closed whenever either allowlist is malformed or explicit `[]`.
                        continue;
                    }
                    (FieldState::Absent, FieldState::Absent) => {
                        // Both unconstrained
                    }
                    (FieldState::Absent, FieldState::Present(outer_hosts)) => {
                        // Nested asked for unconstrained net; clamp to outer's allowlist
                        net_obj.insert(
                            "allowed_hosts".to_string(),
                            Value::Array(outer_hosts.into_iter().map(Value::String).collect()),
                        );
                    }
                    (FieldState::Present(asked_hosts), FieldState::Absent) => {
                        // Outer unconstrained; preserve nested's own narrower allowlist
                        net_obj.insert(
                            "allowed_hosts".to_string(),
                            Value::Array(asked_hosts.into_iter().map(Value::String).collect()),
                        );
                    }
                    (FieldState::Present(asked_hosts), FieldState::Present(outer_hosts)) => {
                        // Intersect both allowlists; omit `net` completely if intersection is empty
                        // (an empty allowlist would otherwise mean allow-all in egress.rs).
                        let mut narrowed = Vec::new();
                        for a in &asked_hosts {
                            if outer_hosts.iter().any(|o| host_rule_within(a, o)) && !narrowed.contains(a) {
                                narrowed.push(a.clone());
                            }
                        }
                        for o in &outer_hosts {
                            if asked_hosts.iter().any(|a| host_rule_within(o, a)) && !narrowed.contains(o) {
                                narrowed.push(o.clone());
                            }
                        }
                        if narrowed.is_empty() {
                            continue;
                        }
                        net_obj.insert(
                            "allowed_hosts".to_string(),
                            Value::Array(narrowed.into_iter().map(Value::String).collect()),
                        );
                    }
                }
                out.insert(name.clone(), Value::Object(net_obj));
            } else if name == "storage" {
                let mut st_obj = Map::new();
                st_obj.insert("enabled".to_string(), Value::Bool(true));
                let asked_cols = extract_storage_collections(asked_obj);
                let outer_cols = extract_storage_collections(outer_obj);
                let valid_policy = |v: &Value| v.as_str().is_some_and(is_storage_policy);
                match (asked_cols, outer_cols) {
                    (FieldState::Malformed, _) | (_, FieldState::Malformed) => {
                        // Fail closed if `collections` is present but non-object.
                        continue;
                    }
                    (FieldState::Absent, FieldState::Absent) => {
                        out.insert(name.clone(), Value::Object(st_obj));
                    }
                    (FieldState::Absent, FieldState::Present(oc)) => {
                        // Nested asked for unconstrained storage; clamp to outer's collection policies.
                        let mut cols = Map::new();
                        for (k, v) in oc {
                            if (k == "*" || is_valid_collection_name(k)) && valid_policy(v) {
                                cols.insert(k.clone(), v.clone());
                            }
                        }
                        if !cols.is_empty() {
                            st_obj.insert("collections".to_string(), Value::Object(cols));
                            out.insert(name.clone(), Value::Object(st_obj));
                        }
                    }
                    (FieldState::Present(ac), FieldState::Absent) => {
                        let mut cols = Map::new();
                        for (k, v) in ac {
                            if is_valid_collection_name(k) && valid_policy(v) {
                                cols.insert(k.clone(), v.clone());
                            }
                        }
                        if !cols.is_empty() {
                            st_obj.insert("collections".to_string(), Value::Object(cols));
                            out.insert(name.clone(), Value::Object(st_obj));
                        }
                    }
                    (FieldState::Present(ac), FieldState::Present(oc)) => {
                        let mut cols = Map::new();
                        for (k, v) in ac {
                            if !is_valid_collection_name(k) || !valid_policy(v) {
                                continue;
                            }
                            if let Some(ov) = oc.get(k).or_else(|| oc.get("*")) {
                                if ov == v && valid_policy(ov) {
                                    cols.insert(k.clone(), ov.clone());
                                }
                            }
                        }
                        if !cols.is_empty() {
                            st_obj.insert("collections".to_string(), Value::Object(cols));
                            out.insert(name.clone(), Value::Object(st_obj));
                        }
                    }
                }
            } else {
                let mut cap_obj = Map::new();
                cap_obj.insert("enabled".to_string(), Value::Bool(true));
                out.insert(name.clone(), Value::Object(cap_obj));
            }
        }
    }
    let mut root = Map::new();
    root.insert("permissions".to_string(), Value::Object(out));
    Value::Object(root)
}

/// Filter a set of granted capabilities to only those recognized by the schema.
pub fn sanitize_granted_capabilities(granted: &[String]) -> BTreeSet<String> {
    granted
        .iter()
        .filter(|c| is_capability(c.as_str()))
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn inspects_valid_and_invalid_permissions() {
        let cfg = json!({
            "permissions": {
                "net": { "enabled": true, "allowed_hosts": ["api.example.com"] },
                "storage": { "enabled": true, "collections": { "notes": "private", "bad!": "public" } },
                "network": { "enabled": true },
                "camera": { "enabled": "yes" }
            }
        });
        let r = inspect_declaration(&cfg);
        assert_eq!(r.requested, vec!["net", "storage"]);
        assert_eq!(r.unknown, vec!["network"]);
        assert!(r.malformed.contains(&"camera".to_string()));
        assert!(r.malformed.contains(&"storage.collections.bad!".to_string()));
        assert_eq!(r.storage_policies.get("notes").map(String::as_str), Some("private"));
        assert_eq!(r.net_allowed_hosts, vec!["api.example.com"]);
    }

    #[test]
    fn nested_permissions_never_escalates_or_delegates_deploy() {
        let disjoint = json!({
            "permissions": {
                "net": { "enabled": true, "allowed_hosts": ["evil.example"] },
                "app-deploy": { "enabled": true },
                "app-preview": { "enabled": true },
                "camera": { "enabled": true }
            }
        });
        let outer = json!({
            "permissions": {
                "net": { "enabled": true, "allowed_hosts": ["safe.example", "bank.example"] },
                "app-deploy": { "enabled": true },
                "app-preview": { "enabled": true }
            }
        });
        let merged = nested_permissions(&disjoint, &outer);
        let p = merged.get("permissions").unwrap().as_object().unwrap();
        assert!(!p.contains_key("app-deploy"));
        assert!(!p.contains_key("app-preview"));
        assert!(!p.contains_key("camera"));
        // Disjoint allowlists must omit `net` rather than escalating to `outer` or `[]`!
        assert!(!p.contains_key("net"));

        let overlapping = json!({
            "permissions": {
                "net": { "enabled": true, "allowed_hosts": ["safe.example", "evil.example"] }
            }
        });
        let merged2 = nested_permissions(&overlapping, &outer);
        let p2 = merged2.get("permissions").unwrap().as_object().unwrap();
        assert_eq!(p2["net"]["allowed_hosts"], json!(["safe.example"]));
    }
}
