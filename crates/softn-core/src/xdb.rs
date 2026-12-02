//! Local-First XDB Collection Store (`softn:db`).
//!
//! Runs synchronously inside `softn-wasm` (both in Browser Workers and on `softn-server`),
//! hydrated from bundle `*.xdb` seed files and persisted via JSON snapshots to IndexedDB.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XdbRecord {
    pub id: String,
    pub collection: String,
    pub data: Value,
    pub created_at: i64,
    pub updated_at: i64,
}

const BLOCKED_COLLECTIONS: &[&str] = &["__proto__", "constructor", "prototype"];
const MAX_XDB_COLLECTIONS: usize = 256;
const MAX_XDB_RECORDS_PER_COLLECTION: usize = 50_000;
const MAX_XDB_RECORD_BYTES: usize = 1024 * 1024;
const MAX_XDB_JSON_BYTES: usize = 32 * 1024 * 1024;

fn is_valid_xdb_collection(name: &str) -> bool {
    !name.is_empty() && name.len() <= 128 && !BLOCKED_COLLECTIONS.contains(&name)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct XdbStore {
    collections: BTreeMap<String, Vec<XdbRecord>>,
    seq: u64,
}

impl XdbStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Hydrate records from a `.xdb` JSON file (`{"collection":"tasks","records":[...]}`).
    pub fn load_xdb_json(&mut self, json_str: &str, now_ms: i64) -> Result<usize, String> {
        if json_str.len() > MAX_XDB_JSON_BYTES {
            return Err("XDB seed exceeds maximum allowed size".into());
        }
        let val: Value =
            serde_json::from_str(json_str).map_err(|e| format!("Invalid .xdb JSON: {e}"))?;
        let collection = val
            .get("collection")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Missing 'collection' in .xdb file".to_string())?
            .to_string();
        if !is_valid_xdb_collection(&collection) {
            return Err(format!("Invalid XDB collection name: '{collection}'"));
        }
        if !self.collections.contains_key(&collection) && self.collections.len() >= MAX_XDB_COLLECTIONS {
            return Err("Maximum XDB collection count exceeded".into());
        }
        let records = val
            .get("records")
            .and_then(|v| v.as_array())
            .ok_or_else(|| "Missing 'records' array in .xdb file".to_string())?;

        let list = self.collections.entry(collection.clone()).or_default();
        let mut seen_ids: std::collections::BTreeSet<String> =
            list.iter().map(|r| r.id.clone()).collect();
        let mut loaded = 0usize;
        for item in records {
            if list.len() >= MAX_XDB_RECORDS_PER_COLLECTION {
                break;
            }
            let Some(obj) = item.as_object() else {
                continue;
            };
            let id = obj
                .get("id")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .unwrap_or_else(|| {
                    self.seq += 1;
                    format!("{collection}_{}", self.seq)
                });
            let created_at = obj
                .get("createdAt")
                .and_then(|v| v.as_i64())
                .unwrap_or(now_ms);
            let updated_at = obj
                .get("updatedAt")
                .and_then(|v| v.as_i64())
                .unwrap_or(created_at);
            // Support both `{ id, data: {...} }` and flat `{ id, title, done }` seed records!
            let data = if let Some(d) = obj.get("data") {
                d.clone()
            } else {
                let mut m = Map::new();
                for (k, v) in obj {
                    if k != "id" && k != "collection" && k != "createdAt" && k != "updatedAt" {
                        m.insert(k.clone(), v.clone());
                    }
                }
                Value::Object(m)
            };
            if serde_json::to_string(&data).is_ok_and(|s| s.len() > MAX_XDB_RECORD_BYTES) {
                continue;
            }
            if seen_ids.insert(id.clone()) {
                list.push(XdbRecord {
                    id,
                    collection: collection.clone(),
                    data,
                    created_at,
                    updated_at,
                });
                loaded += 1;
            }
        }
        Ok(loaded)
    }

    pub fn query(&self, collection: &str) -> Vec<XdbRecord> {
        self.collections
            .get(collection)
            .cloned()
            .unwrap_or_default()
    }

    pub fn collections_list(&self) -> Vec<String> {
        self.collections.keys().cloned().collect()
    }

    pub fn get(&self, id: &str) -> Option<XdbRecord> {
        for list in self.collections.values() {
            if let Some(rec) = list.iter().find(|r| r.id == id) {
                return Some(rec.clone());
            }
        }
        None
    }

    pub fn create(&mut self, collection: &str, data: Value, now_ms: i64) -> Result<XdbRecord, String> {
        if !is_valid_xdb_collection(collection) {
            return Err(format!("Invalid XDB collection name: '{collection}'"));
        }
        let safe_col = collection;
        if !self.collections.contains_key(safe_col) && self.collections.len() >= MAX_XDB_COLLECTIONS {
            return Err("Maximum XDB collection count exceeded".into());
        }
        if serde_json::to_string(&data).is_ok_and(|s| s.len() > MAX_XDB_RECORD_BYTES) {
            return Err("XDB record payload exceeds maximum allowed size".into());
        }
        let list = self.collections.entry(safe_col.to_string()).or_default();
        if list.len() >= MAX_XDB_RECORDS_PER_COLLECTION {
            return Err(format!("Collection '{safe_col}' reached maximum record limit"));
        }
        self.seq += 1;
        let id = format!("rec_{}_{}", now_ms, self.seq);
        let rec = XdbRecord {
            id,
            collection: safe_col.to_string(),
            data,
            created_at: now_ms,
            updated_at: now_ms,
        };
        list.push(rec.clone());
        Ok(rec)
    }

    pub fn update(&mut self, id: &str, patch: Value, now_ms: i64) -> Option<XdbRecord> {
        for list in self.collections.values_mut() {
            if let Some(rec) = list.iter_mut().find(|r| r.id == id) {
                let next_data = if let (Some(dst), Some(src)) = (rec.data.as_object(), patch.as_object()) {
                    let mut merged = dst.clone();
                    for (k, v) in src {
                        merged.insert(k.clone(), v.clone());
                    }
                    Value::Object(merged)
                } else {
                    patch
                };
                if serde_json::to_string(&next_data).is_ok_and(|s| s.len() > MAX_XDB_RECORD_BYTES) {
                    return None;
                }
                rec.data = next_data;
                rec.updated_at = now_ms;
                return Some(rec.clone());
            }
        }
        None
    }

    pub fn delete(&mut self, id: &str) -> bool {
        for list in self.collections.values_mut() {
            let before = list.len();
            list.retain(|r| r.id != id);
            if list.len() != before {
                return true;
            }
        }
        false
    }

    pub fn export_snapshot_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".into())
    }

    pub fn import_snapshot_json(&mut self, json: &str) -> Result<(), String> {
        if json.len() > MAX_XDB_JSON_BYTES {
            return Err("XDB snapshot exceeds maximum allowed size".into());
        }
        let parsed: XdbStore =
            serde_json::from_str(json).map_err(|e| format!("Invalid XDB snapshot: {e}"))?;
        let mut clean_cols = BTreeMap::new();
        let mut total_seen: u64 = 0;
        for (col, records) in parsed.collections {
            if clean_cols.len() >= MAX_XDB_COLLECTIONS {
                break;
            }
            if !is_valid_xdb_collection(&col) {
                continue;
            }
            let mut dedup = Vec::new();
            let mut seen_ids = std::collections::BTreeSet::new();
            for mut rec in records.into_iter().take(MAX_XDB_RECORDS_PER_COLLECTION) {
                if rec.id.is_empty() || !seen_ids.insert(rec.id.clone()) {
                    continue;
                }
                if serde_json::to_string(&rec.data).is_ok_and(|s| s.len() > MAX_XDB_RECORD_BYTES) {
                    continue;
                }
                rec.collection = col.clone();
                dedup.push(rec);
                total_seen += 1;
            }
            clean_cols.insert(col, dedup);
        }
        self.collections = clean_cols;
        self.seq = parsed.seq.max(self.seq).max(total_seen);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn crud_and_xdb_seed_hydration() {
        let mut store = XdbStore::new();
        let seed = r#"{"collection":"tasks","records":[{"id":"t1","title":"Ship WASM","done":false}]}"#;
        assert_eq!(store.load_xdb_json(seed, 100).unwrap(), 1);
        let created = store.create("tasks", json!({"title":"Zero React","done":true}), 200).unwrap();
        assert_eq!(store.query("tasks").len(), 2);
        let updated = store.update("t1", json!({"done":true}), 300).unwrap();
        assert_eq!(updated.data["done"], true);
        assert_eq!(updated.data["title"], "Ship WASM");
        assert!(store.delete(&created.id));
        assert_eq!(store.query("tasks").len(), 1);
        assert!(store.create("__proto__", json!({}), 400).is_err());
        let huge = "x".repeat(MAX_XDB_RECORD_BYTES + 16);
        assert!(store.create("tasks", json!({"blob": huge}), 500).is_err());
    }
}
