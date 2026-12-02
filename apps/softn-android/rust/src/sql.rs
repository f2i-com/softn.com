//! Persistent sandboxed SQLite 3 storage manager (`app.sql.*` + app KV store).
//!
//! Stores each `.softn` app's SQLite databases in Android's private `filesDir`
//! (`<data_dir>/<app_id>/databases/`), pre-seeding `seedSql` / `seedJson` / bundled `.db`
//! files on first boot and exposing the exact `app.sql.*` JSON protocol expected by
//! `zipp-vm` (PHP `PDO`/`SQLite3`, JS `sqlite.open`, Python `sqlite3`, Rust SQL).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Once};

use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::limits::Limit;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params, params_from_iter, Connection};
use serde_json::{json, Value};

use crate::backend::WallDeadlineGuard;
use crate::bundle::{normalize_vfs_path, DatabaseConfig};

const MAX_OPEN_HANDLES: usize = 64;
const MAX_CONTAINER_DATABASES: usize = 8;
const MAX_RESULT_ROWS: usize = 10_000;
const MAX_RESULT_BYTES: usize = 8 * 1024 * 1024;
const MAX_SQL_PAGES: i64 = 131_072; // 512 MiB @ 4 KiB page size
const SQLITE_HARD_HEAP_LIMIT_BYTES: i64 = 64 * 1024 * 1024; // 64 MiB hard cap on mobile
const MAX_SEED_TABLES: usize = 64;
const MAX_SEED_COLS: usize = 128;
const MAX_SEED_ROWS: usize = 50_000;

fn install_sqlite_hard_heap_limit() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // SAFETY: Process-wide SQLite hard heap cap preventing a single SQL query/BLOB from OOMing Android.
        unsafe {
            rusqlite::ffi::sqlite3_hard_heap_limit64(SQLITE_HARD_HEAP_LIMIT_BYTES);
        }
    });
}

fn reject_symlink(path: &Path) -> Result<(), String> {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return Err(format!(
                "Refusing to open symlinked SQLite path: {}",
                path.display()
            ));
        }
    }
    Ok(())
}

#[derive(Clone)]
pub struct SqlStorage {
    pub db_dir: PathBuf,
    pub kv_path: PathBuf,
    pub databases: Vec<DatabaseConfig>,
    kv_conn: Arc<Mutex<Connection>>,
}

impl SqlStorage {
    pub fn new(app_data_dir: &Path, databases: Vec<DatabaseConfig>) -> Result<Self, String> {
        let db_dir = app_data_dir.join("databases");
        fs::create_dir_all(&db_dir)
            .map_err(|e| format!("Failed to create app database directory: {e}"))?;
        let kv_path = app_data_dir.join("softn_kv.sqlite");
        let conn = Self::open_kv_connection(&kv_path)?;
        let storage = Self {
            db_dir,
            kv_path,
            databases,
            kv_conn: Arc::new(Mutex::new(conn)),
        };
        Ok(storage)
    }

    fn open_kv_connection(kv_path: &Path) -> Result<Connection, String> {
        install_sqlite_hard_heap_limit();
        reject_symlink(kv_path)?;
        for suffix in ["-wal", "-shm", "-journal"] {
            reject_symlink(&PathBuf::from(format!("{}{suffix}", kv_path.display())))?;
        }
        let conn = Connection::open(kv_path)
            .map_err(|e| format!("Failed to open KV SQLite: {e}"))?;
        let _ = conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true);
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        conn.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA trusted_schema=OFF;
             PRAGMA temp_store=MEMORY;
             PRAGMA cache_size=-2000;
             PRAGMA max_page_count=32768;
             CREATE TABLE IF NOT EXISTS local_storage (
                 k TEXT PRIMARY KEY,
                 v TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS xdb_collections (
                 collection TEXT PRIMARY KEY,
                 records_json TEXT NOT NULL
             );",
        )
        .map_err(|e| format!("Failed to initialize KV tables: {e}"))?;
        Ok(conn)
    }

    pub fn load_local_storage(&self) -> HashMap<String, String> {
        let mut map = HashMap::new();
        let Ok(conn) = self.kv_conn.lock() else {
            return map;
        };
        let Ok(mut stmt) = conn.prepare_cached("SELECT k, v FROM local_storage") else {
            return map;
        };
        let Ok(rows) = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))) else {
            return map;
        };
        for row in rows.flatten() {
            map.insert(row.0, row.1);
        }
        map
    }

    pub fn set_local_storage(&self, key: &str, value: &str) {
        if let Ok(conn) = self.kv_conn.lock() {
            if let Ok(mut stmt) = conn.prepare_cached(
                "INSERT INTO local_storage (k, v) VALUES (?1, ?2)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v",
            ) {
                let _ = stmt.execute(params![key, value]);
            }
        }
    }

    pub fn replace_local_storage(&self, entries: &[(String, String)]) {
        if let Ok(mut conn) = self.kv_conn.lock() {
            if let Ok(tx) = conn.transaction() {
                let _ = tx.execute("DELETE FROM local_storage", []);
                if let Ok(mut stmt) = tx.prepare_cached(
                    "INSERT INTO local_storage (k, v) VALUES (?1, ?2)
                     ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                ) {
                    for (k, v) in entries {
                        let _ = stmt.execute(params![k, v]);
                    }
                }
                let _ = tx.commit();
            }
        }
    }

    pub fn remove_local_storage(&self, key: &str) {
        if let Ok(conn) = self.kv_conn.lock() {
            if let Ok(mut stmt) = conn.prepare_cached("DELETE FROM local_storage WHERE k = ?1") {
                let _ = stmt.execute(params![key]);
            }
        }
    }

    pub fn clear_local_storage(&self) {
        if let Ok(conn) = self.kv_conn.lock() {
            let _ = conn.execute("DELETE FROM local_storage", []);
        }
    }

    pub fn load_xdb_collections(&self) -> HashMap<String, Value> {
        let mut map = HashMap::new();
        let Ok(conn) = self.kv_conn.lock() else {
            return map;
        };
        let Ok(mut stmt) = conn.prepare_cached("SELECT collection, records_json FROM xdb_collections") else {
            return map;
        };
        let Ok(rows) = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))) else {
            return map;
        };
        for (col, raw) in rows.flatten() {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                map.insert(col, val);
            }
        }
        map
    }

    pub fn save_xdb_collection(&self, collection: &str, records_json: &str) {
        if let Ok(conn) = self.kv_conn.lock() {
            if let Ok(mut stmt) = conn.prepare_cached(
                "INSERT INTO xdb_collections (collection, records_json) VALUES (?1, ?2)
                 ON CONFLICT(collection) DO UPDATE SET records_json = excluded.records_json",
            ) {
                let _ = stmt.execute(params![collection, records_json]);
            }
        }
    }

    pub fn clear_xdb_collections(&self) {
        if let Ok(conn) = self.kv_conn.lock() {
            let _ = conn.execute("DELETE FROM xdb_collections", []);
        }
    }

    pub fn count_local_storage_keys(&self) -> usize {
        self.kv_conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row("SELECT COUNT(*) FROM local_storage", [], |r| r.get::<_, i64>(0))
                    .ok()
            })
            .unwrap_or(0)
            .max(0) as usize
    }

    pub fn has_local_storage_key(&self, key: &str) -> bool {
        self.kv_conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row(
                    "SELECT 1 FROM local_storage WHERE k = ?1 LIMIT 1",
                    params![key],
                    |_| Ok(true),
                )
                .ok()
            })
            .unwrap_or(false)
    }

    pub fn count_xdb_collections(&self) -> usize {
        self.kv_conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row("SELECT COUNT(*) FROM xdb_collections", [], |r| r.get::<_, i64>(0))
                    .ok()
            })
            .unwrap_or(0)
            .max(0) as usize
    }

    pub fn has_xdb_collection(&self, collection: &str) -> bool {
        self.kv_conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row(
                    "SELECT 1 FROM xdb_collections WHERE collection = ?1 LIMIT 1",
                    params![collection],
                    |_| Ok(true),
                )
                .ok()
            })
            .unwrap_or(false)
    }

    pub fn normalize_db_key(raw: &str) -> (String, bool) {
        let mut s = raw.trim().to_string();
        if s.is_empty() || s == ":memory:" || s == "sqlite::memory:" || s == "sqlite://:memory:" {
            return (":memory:".to_string(), true);
        }
        if let Some(rest) = s.strip_prefix("sqlite://") {
            s = rest.to_string();
        } else if let Some(rest) = s.strip_prefix("sqlite:") {
            s = rest.to_string();
        } else if let Some(rest) = s.strip_prefix("file:") {
            s = rest.to_string();
        }
        if let Some((before, query)) = s.split_once('?') {
            if query.contains("mode=memory") && !query.contains("cache=shared") {
                return (":memory:".to_string(), true);
            }
            s = before.to_string();
        }
        if s == ":memory:" {
            return (":memory:".to_string(), true);
        }
        let clean = normalize_vfs_path(&s);
        if clean.is_empty() {
            ("default.db".to_string(), false)
        } else {
            (clean, false)
        }
    }

    pub fn resolve_db_path(&self, raw: &str) -> Result<Option<PathBuf>, String> {
        let (key, in_memory) = Self::normalize_db_key(raw);
        if in_memory {
            return Ok(None);
        }
        let filename = key
            .rsplit('/')
            .next()
            .unwrap_or("app.db")
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect::<String>();

        let mut safe_name = if filename.is_empty() || filename.starts_with('.') {
            "app.db".to_string()
        } else {
            filename
        };
        if !safe_name.ends_with(".db")
            && !safe_name.ends_with(".sqlite")
            && !safe_name.ends_with(".sqlite3")
        {
            safe_name.push_str(".db");
        }

        // If the manifest declares exactly one database and the script opens a generic alias
        // (e.g. `app.db`, `data/app.db`, `sales.db`), map cleanly to that configured DB file.
        let resolved = if self.databases.len() == 1 {
            let cfg = &self.databases[0];
            let target = cfg.file.as_deref().unwrap_or(&cfg.name);
            let (t_key, _) = Self::normalize_db_key(target);
            let t_base = t_key.rsplit('/').next().unwrap_or(&cfg.name);
            let mut t_name: String = t_base
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
                        c
                    } else {
                        '_'
                    }
                })
                .collect();
            if t_name.is_empty() || t_name.starts_with('.') {
                t_name = "app.db".to_string();
            }
            if !t_name.ends_with(".db")
                && !t_name.ends_with(".sqlite")
                && !t_name.ends_with(".sqlite3")
            {
                t_name.push_str(".db");
            }
            if safe_name == "app.db" || safe_name == "default.db" || safe_name == t_name {
                self.db_dir.join(t_name)
            } else {
                self.db_dir.join(safe_name)
            }
        } else {
            self.db_dir.join(safe_name)
        };

        reject_symlink(&resolved)?;
        for suffix in ["-wal", "-shm", "-journal"] {
            reject_symlink(&PathBuf::from(format!("{}{suffix}", resolved.display())))?;
        }
        Ok(Some(resolved))
    }

    pub fn open_configured_connection(path: Option<&Path>) -> Result<Connection, String> {
        Ok(Self::open_configured_connection_with_guard(path)?.0)
    }

    pub fn open_configured_connection_with_guard(
        path: Option<&Path>,
    ) -> Result<(Connection, Arc<AtomicBool>), String> {
        install_sqlite_hard_heap_limit();
        if let Some(p) = path {
            reject_symlink(p)?;
        }
        let mut conn = match path {
            Some(p) => Connection::open(p).map_err(|e| format!("Failed to open SQLite DB: {e}"))?,
            None => Connection::open_in_memory()
                .map_err(|e| format!("Failed to open in-memory SQLite DB: {e}"))?,
        };
        let _ = conn.busy_timeout(std::time::Duration::from_secs(5));
        conn.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)
            .map_err(|e| format!("Failed to enable SQLite defensive mode: {e}"))?;
        conn.execute_batch("PRAGMA trusted_schema=OFF;")
            .map_err(|e| format!("Failed to disable SQLite trusted_schema: {e}"))?;
        conn.execute_batch("PRAGMA foreign_keys=ON;")
            .map_err(|e| format!("Failed to enable SQLite foreign_keys: {e}"))?;
        conn.execute_batch("PRAGMA temp_store=MEMORY;")
            .map_err(|e| format!("Failed to set SQLite temp_store: {e}"))?;
        let _ = conn.pragma_update(None, "max_page_count", MAX_SQL_PAGES);
        if path.is_some() {
            let _ = conn.execute_batch(
                "PRAGMA journal_mode=WAL;
                 PRAGMA synchronous=NORMAL;
                 PRAGMA cache_size=-4000;",
            );
        }
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_LENGTH, MAX_RESULT_BYTES as i32);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_SQL_LENGTH, 512 * 1024);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_COLUMN, 256);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_ATTACHED, 0);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 999);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_EXPR_DEPTH, 128);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_COMPOUND_SELECT, 64);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_VDBE_OP, 250_000);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_WORKER_THREADS, 0);
        let _ = conn.set_limit(Limit::SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 512);

        let in_host_savepoint = Arc::new(AtomicBool::new(false));
        let in_sp = Arc::clone(&in_host_savepoint);
        conn.authorizer(Some(move |ctx: AuthContext<'_>| {
            let is_reserved_table = |name: &str| name.trim().starts_with('_');
            // Check AlterTable BEFORE ctx.database_name because SQLite passes the
            // column name in arg3 (ctx.database_name) for ALTER TABLE ... DROP COLUMN.
            if let AuthAction::AlterTable { database_name, table_name } = ctx.action {
                if (database_name != "main" && database_name != "temp")
                    || is_reserved_table(table_name)
                {
                    return Authorization::Deny;
                }
                return Authorization::Allow;
            }
            if let Some(db_name) = ctx.database_name {
                if db_name != "main" && db_name != "temp" {
                    return Authorization::Deny;
                }
            }
            match ctx.action {
                AuthAction::Transaction { .. } | AuthAction::Savepoint { .. }
                    if in_sp.load(Ordering::Acquire) =>
                {
                    Authorization::Deny
                }
                AuthAction::Attach { .. }
                | AuthAction::Detach { .. }
                | AuthAction::CreateVtable { .. }
                | AuthAction::DropVtable { .. } => Authorization::Deny,
                AuthAction::CreateTable { table_name }
                | AuthAction::CreateTempTable { table_name }
                | AuthAction::DropTable { table_name }
                | AuthAction::DropTempTable { table_name }
                | AuthAction::Insert { table_name }
                | AuthAction::Delete { table_name }
                | AuthAction::Update { table_name, .. }
                | AuthAction::Analyze { table_name } => {
                    // Direct guest writes to sqlite_master/sqlite_schema are blocked by
                    // SQLITE_DBCONFIG_DEFENSIVE while still permitting SQLite's own internal DDL.
                    if is_reserved_table(table_name) {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::Read { table_name, .. } => {
                    let lower = table_name.trim().to_ascii_lowercase();
                    if is_reserved_table(table_name) {
                        Authorization::Deny
                    } else if lower.starts_with("sqlite_")
                        && !matches!(
                            lower.as_str(),
                            "sqlite_master"
                                | "sqlite_schema"
                                | "sqlite_temp_master"
                                | "sqlite_temp_schema"
                                | "sqlite_sequence"
                        )
                    {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::CreateIndex { index_name, table_name }
                | AuthAction::CreateTempIndex { index_name, table_name }
                | AuthAction::DropIndex { index_name, table_name }
                | AuthAction::DropTempIndex { index_name, table_name } => {
                    if is_reserved_table(index_name) || is_reserved_table(table_name) {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::CreateTrigger { trigger_name, table_name }
                | AuthAction::CreateTempTrigger { trigger_name, table_name }
                | AuthAction::DropTrigger { trigger_name, table_name }
                | AuthAction::DropTempTrigger { trigger_name, table_name } => {
                    if is_reserved_table(trigger_name) || is_reserved_table(table_name) {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::CreateView { view_name }
                | AuthAction::CreateTempView { view_name }
                | AuthAction::DropView { view_name }
                | AuthAction::DropTempView { view_name } => {
                    if is_reserved_table(view_name) {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::Reindex { index_name } => {
                    if is_reserved_table(index_name) {
                        Authorization::Deny
                    } else {
                        Authorization::Allow
                    }
                }
                AuthAction::Function { function_name }
                    if function_name.eq_ignore_ascii_case("load_extension")
                        || function_name.eq_ignore_ascii_case("fts3_tokenizer") =>
                {
                    Authorization::Deny
                }
                AuthAction::Pragma { pragma_name, pragma_value } => {
                    let lower = pragma_name.to_ascii_lowercase();
                    let allowed_read = matches!(
                        lower.as_str(),
                        "table_info"
                            | "table_xinfo"
                            | "index_list"
                            | "index_info"
                            | "index_xinfo"
                            | "foreign_key_list"
                            | "foreign_keys"
                            | "user_version"
                            | "application_id"
                            | "schema_version"
                            | "busy_timeout"
                            | "encoding"
                            | "integrity_check"
                            | "quick_check"
                            | "page_count"
                            | "page_size"
                            | "freelist_count"
                    );
                    if !allowed_read {
                        return Authorization::Deny;
                    }
                    if let Some(val) = pragma_value {
                        let is_introspection = matches!(
                            lower.as_str(),
                            "table_info"
                                | "table_xinfo"
                                | "index_list"
                                | "index_info"
                                | "index_xinfo"
                                | "foreign_key_list"
                        );
                        if is_introspection {
                            let target = val
                                .trim()
                                .trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == '[' || c == ']');
                            let target_lower = target.to_ascii_lowercase();
                            if target.starts_with('_') || target_lower.starts_with("sqlite_") {
                                return Authorization::Deny;
                            }
                        } else if !matches!(
                            lower.as_str(),
                            "foreign_keys" | "user_version" | "application_id"
                        ) {
                            return Authorization::Deny;
                        }
                    }
                    Authorization::Allow
                }
                _ => Authorization::Allow,
            }
        }))
        .map_err(|e| format!("Cannot install SQLite authorizer: {e}"))?;

        Ok((conn, in_host_savepoint))
    }

    pub fn preseed_all(&self, vfs: &HashMap<String, Vec<u8>>) -> Result<(), String> {
        if self.databases.len() > MAX_CONTAINER_DATABASES {
            return Err(format!(
                "Manifest declares {} databases, exceeding limit ({MAX_CONTAINER_DATABASES})",
                self.databases.len()
            ));
        }
        fs::create_dir_all(&self.db_dir)
            .map_err(|e| format!("Failed to create databases dir: {e}"))?;

        for cfg in &self.databases {
            let target = cfg.file.as_deref().unwrap_or(&cfg.name);
            let Some(path) = self.resolve_db_path(target)? else {
                continue;
            };
            let marker = PathBuf::from(format!("{}.softn_seeded", path.display()));
            if marker.exists() {
                continue;
            }
            if !path.exists() {
                if let Some(file_key) = cfg.file.as_deref() {
                    let norm = normalize_vfs_path(file_key);
                    if let Some(bytes) = vfs.get(&norm) {
                        fs::write(&path, bytes)
                            .map_err(|e| format!("Failed to unpack bundled DB '{norm}': {e}"))?;
                    }
                }
            }
            let (mut conn, in_host_savepoint) = Self::open_configured_connection_with_guard(Some(&path))?;
            let abort = Arc::new(AtomicBool::new(false));
            let _seed_watchdog = WallDeadlineGuard::arm(Arc::clone(&abort), 15_000);
            let abort_cb = Arc::clone(&abort);
            conn.progress_handler(1000, Some(move || abort_cb.load(Ordering::Relaxed)))
                .map_err(|e| format!("Failed to arm SQLite progress handler: {}", e))?;
            if let Some(seed_sql) = &cfg.seed_sql {
                let norm = normalize_vfs_path(seed_sql);
                let sql_text = vfs
                    .get(&norm)
                    .map(|b| String::from_utf8_lossy(b).into_owned())
                    .unwrap_or_else(|| seed_sql.clone());
                if !sql_text.trim().is_empty() {
                    let before_reserved = reserved_sqlite_objects(&conn)?;
                    conn.execute_batch("SAVEPOINT softn_seed_guard")
                        .map_err(|e| format!("Failed to guard seedSql for DB '{}': {e}", cfg.name))?;
                    let exec_res = {
                        in_host_savepoint.store(true, Ordering::Release);
                        let _reset = SavepointFlagReset(&in_host_savepoint);
                        conn.execute_batch(&sql_text)
                    };
                    if let Err(e) = exec_res {
                        let _ = conn.execute_batch("ROLLBACK TO softn_seed_guard; RELEASE softn_seed_guard");
                        return Err(format!("Failed to run seedSql for DB '{}': {e}", cfg.name));
                    }
                    let after_reserved = reserved_sqlite_objects(&conn)?;
                    if after_reserved != before_reserved {
                        let _ = conn.execute_batch("ROLLBACK TO softn_seed_guard; RELEASE softn_seed_guard");
                        return Err(format!(
                            "seedSql for DB '{}' attempted to create or modify reserved '_' SQLite objects",
                            cfg.name
                        ));
                    }
                    conn.execute_batch("RELEASE softn_seed_guard")
                        .map_err(|e| format!("Failed to commit seedSql for DB '{}': {e}", cfg.name))?;
                }
            }
            if let Some(seed_json) = &cfg.seed_json {
                let payload = match seed_json {
                    Value::String(s) => {
                        let norm = normalize_vfs_path(s);
                        vfs.get(&norm)
                            .map(|b| String::from_utf8_lossy(b).into_owned())
                            .unwrap_or_else(|| s.clone())
                    }
                    other => other.to_string(),
                };
                if !payload.trim().is_empty() {
                    let _ = apply_seed_json(&conn, &payload)?;
                }
            }
            let _ = fs::write(&marker, b"1");
        }
        Ok(())
    }
}

pub struct RequestSqlBridge {
    storage: SqlStorage,
    handles: HashMap<u64, (Connection, Arc<AtomicBool>)>,
    next_id: u64,
    abort: Arc<AtomicBool>,
}

impl RequestSqlBridge {
    pub fn new(storage: SqlStorage, abort: Arc<AtomicBool>) -> Self {
        Self {
            storage,
            handles: HashMap::new(),
            next_id: 1,
            abort,
        }
    }

    fn is_sidecar_name(raw: &str) -> bool {
        let (key, _) = SqlStorage::normalize_db_key(raw);
        let lower = key.to_ascii_lowercase();
        lower.ends_with("-wal")
            || lower.ends_with("-shm")
            || lower.ends_with("-journal")
            || lower.ends_with(".softn_seeded")
    }

    fn count_db_files(&self) -> usize {
        let Ok(entries) = fs::read_dir(&self.storage.db_dir) else {
            return 0;
        };
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                (name.ends_with(".db") || name.ends_with(".sqlite") || name.ends_with(".sqlite3"))
                    && !name.ends_with("-wal")
                    && !name.ends_with("-shm")
                    && !name.ends_with("-journal")
            })
            .count()
    }

    pub fn call(&mut self, kind: &str, args: &[String]) -> String {
        if self.abort.load(Ordering::Relaxed) {
            return json!({ "error": "Request timed out", "code": 9, "unique": false }).to_string();
        }
        let op = kind.strip_prefix("app.sql.").unwrap_or(kind);
        let arg = |idx: usize| args.get(idx).map(String::as_str).unwrap_or("");
        match op {
            "open" => {
                if self.handles.len() >= MAX_OPEN_HANDLES {
                    return json!({ "error": "Too many open SQLite handles", "code": 18, "unique": false }).to_string();
                }
                if Self::is_sidecar_name(arg(0)) {
                    return json!({ "error": "Cannot open SQLite sidecar file directly", "code": 1, "unique": false }).to_string();
                }
                match self.storage.resolve_db_path(arg(0)) {
                    Ok(path) => {
                        if let Some(ref p) = path {
                            if !p.exists() && self.count_db_files() >= MAX_CONTAINER_DATABASES {
                                return json!({
                                    "error": format!("Database file limit exceeded (max {MAX_CONTAINER_DATABASES})"),
                                    "code": 18,
                                    "unique": false
                                })
                                .to_string();
                            }
                        }
                        match SqlStorage::open_configured_connection_with_guard(path.as_deref()) {
                            Ok((mut conn, in_host_savepoint)) => {
                                let abort = self.abort.clone();
                                let _ = conn.progress_handler(
                                    1000,
                                    Some(move || abort.load(Ordering::Relaxed)),
                                );
                                let id = self.next_id;
                                self.next_id += 1;
                                self.handles.insert(id, (conn, in_host_savepoint));
                                json!({ "id": id }).to_string()
                            }
                            Err(e) => classify_sqlite_error(&e).to_string(),
                        }
                    }
                    Err(e) => classify_sqlite_error(&e).to_string(),
                }
            }
            "execute" => {
                let id = arg(0).parse::<u64>().unwrap_or(0);
                let sql = arg(1);
                let params_raw = arg(2).trim();
                let Some((conn, in_host_savepoint)) = self.handles.get(&id) else {
                    return json!({ "error": format!("Invalid sqlite handle {id}"), "code": 21, "unique": false }).to_string();
                };
                match run_execute(conn, in_host_savepoint, sql, params_raw) {
                    Ok(v) => v.to_string(),
                    Err(e) => classify_sqlite_error(&e).to_string(),
                }
            }
            "query" => {
                let id = arg(0).parse::<u64>().unwrap_or(0);
                let sql = arg(1);
                let params_raw = arg(2).trim();
                let Some((conn, _)) = self.handles.get(&id) else {
                    return json!({ "error": format!("Invalid sqlite handle {id}"), "code": 21, "unique": false }).to_string();
                };
                match run_query(conn, sql, params_raw) {
                    Ok(v) => v.to_string(),
                    Err(e) => classify_sqlite_error(&e).to_string(),
                }
            }
            "seed_json" => {
                let id = arg(0).parse::<u64>().unwrap_or(0);
                let payload = arg(1);
                let Some((conn, _)) = self.handles.get(&id) else {
                    return json!({ "error": format!("Invalid sqlite handle {id}"), "code": 21, "unique": false }).to_string();
                };
                match apply_seed_json(conn, payload) {
                    Ok(v) => v.to_string(),
                    Err(e) => classify_sqlite_error(&e).to_string(),
                }
            }
            "close" => {
                let id = arg(0).parse::<u64>().unwrap_or(0);
                self.handles.remove(&id);
                json!({ "ok": true }).to_string()
            }
            other => json!({ "error": format!("Unsupported app.sql op: {other}"), "code": 1, "unique": false }).to_string(),
        }
    }
}

fn parse_sql_params(params_raw: &str) -> Result<Vec<SqlValue>, String> {
    if params_raw.is_empty() {
        return Ok(Vec::new());
    }
    let val: Value = serde_json::from_str(params_raw)
        .map_err(|e| format!("Invalid SQL params JSON: {e}"))?;
    match val {
        Value::Array(arr) => Ok(arr.iter().map(json_to_sql_value).collect()),
        Value::Null => Ok(Vec::new()),
        other => Ok(vec![json_to_sql_value(&other)]),
    }
}

fn has_multiple_sql_statements(sql: &str) -> bool {
    let bytes = sql.as_bytes();
    let mut i = 0usize;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut in_bracket = false;
    let mut saw_semi = false;
    while i < bytes.len() {
        let b = bytes[i];
        if in_single {
            if b == b'\'' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'\'' {
                    i += 2;
                    continue;
                }
                in_single = false;
            }
            i += 1;
            continue;
        }
        if in_double {
            if b == b'"' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'"' {
                    i += 2;
                    continue;
                }
                in_double = false;
            }
            i += 1;
            continue;
        }
        if in_backtick {
            if b == b'`' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'`' {
                    i += 2;
                    continue;
                }
                in_backtick = false;
            }
            i += 1;
            continue;
        }
        if in_bracket {
            if b == b']' {
                in_bracket = false;
            }
            i += 1;
            continue;
        }
        if b == b'-' && i + 1 < bytes.len() && bytes[i + 1] == b'-' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' || b >= 0x80 {
            if saw_semi {
                return true;
            }
            i += 1;
            while i < bytes.len() && is_sqlite_ident_byte(bytes[i]) {
                i += 1;
            }
            continue;
        }
        if matches!(b, b'$' | b':' | b'@' | b'#') {
            if saw_semi {
                return true;
            }
            i = scan_sqlite_variable_token(bytes, i);
            continue;
        }
        if b == b'\'' {
            in_single = true;
            if saw_semi {
                return true;
            }
        } else if b == b'"' {
            in_double = true;
            if saw_semi {
                return true;
            }
        } else if b == b'`' {
            in_backtick = true;
            if saw_semi {
                return true;
            }
        } else if b == b'[' {
            in_bracket = true;
            if saw_semi {
                return true;
            }
        } else if b == b';' {
            saw_semi = true;
        } else if !b.is_ascii_whitespace() && saw_semi {
            return true;
        }
        i += 1;
    }
    false
}

fn is_sqlite_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80
}

fn scan_sqlite_variable_token(bytes: &[u8], start: usize) -> usize {
    let mut j = start + 1;
    let mut chars = 0usize;
    while j < bytes.len() {
        let c = bytes[j];
        if is_sqlite_ident_byte(c) {
            j += 1;
            chars += 1;
        } else if c == b':' && j + 1 < bytes.len() && bytes[j + 1] == b':' {
            j += 2;
        } else if c == b'(' && chars > 0 {
            j += 1;
            while j < bytes.len() && bytes[j] != b')' && bytes[j] > 0x20 {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b')' {
                j += 1;
            }
            break;
        } else {
            break;
        }
    }
    if chars > 0 { j } else { start + 1 }
}

fn reserved_sqlite_objects(conn: &Connection) -> Result<Vec<(String, String, String, String)>, String> {
    let mut rows = Vec::new();
    for catalog in ["sqlite_master", "sqlite_temp_master"] {
        let query = format!(
            "SELECT type, name, tbl_name, COALESCE(sql, '') FROM {catalog} ORDER BY type, name, tbl_name"
        );
        let mut stmt = conn.prepare(&query).map_err(|e| e.to_string())?;
        let iter = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for item in iter {
            let row = item.map_err(|e| e.to_string())?;
            if row.1.trim().starts_with('_') || row.2.trim().starts_with('_') {
                rows.push(row);
            }
        }
    }
    Ok(rows)
}

struct SavepointFlagReset<'a>(&'a AtomicBool);
impl Drop for SavepointFlagReset<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

struct SqlKeywordAnalysis {
    may_mutate_schema: bool,
    has_tx_control: bool,
}

fn analyze_sql_keywords(sql: &str) -> SqlKeywordAnalysis {
    let bytes = sql.as_bytes();
    let mut i = 0usize;
    let mut may_mutate_schema = false;
    let mut has_tx_control = false;
    let mut at_stmt_start = true;
    let mut stmt_is_create = false;
    let mut in_trigger_header = false;
    let mut trigger_depth = 0usize;
    let mut case_depth = 0usize;

    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\'' {
            at_stmt_start = false;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\'' {
                    if i + 1 < bytes.len() && bytes[i + 1] == b'\'' {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            continue;
        }
        if matches!(b, b'$' | b':' | b'@' | b'#') {
            at_stmt_start = false;
            i = scan_sqlite_variable_token(bytes, i);
            continue;
        }
        if b == b'"' || b == b'`' {
            let q = b;
            at_stmt_start = false;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == q {
                    if i + 1 < bytes.len() && bytes[i + 1] == q {
                        i += 2;
                        continue;
                    }
                    i += 1;
                    break;
                }
                i += 1;
            }
            continue;
        }
        if b == b'[' {
            at_stmt_start = false;
            i += 1;
            while i < bytes.len() && bytes[i] != b']' {
                i += 1;
            }
            if i < bytes.len() {
                i += 1;
            }
            continue;
        }
        if b == b'-' && i + 1 < bytes.len() && bytes[i + 1] == b'-' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b';' {
            at_stmt_start = true;
            stmt_is_create = false;
            if trigger_depth == 0 {
                in_trigger_header = false;
            }
            i += 1;
            continue;
        }
        if b.is_ascii_alphabetic() || b == b'_' || b >= 0x80 {
            let start = i;
            i += 1;
            while i < bytes.len() && is_sqlite_ident_byte(bytes[i]) {
                i += 1;
            }
            let kw = std::str::from_utf8(&bytes[start..i]).unwrap_or("").to_ascii_lowercase();
            let keep_create_flag = matches!(kw.as_str(), "create" | "temp" | "temporary");
            match kw.as_str() {
                "alter" | "rename" => may_mutate_schema = true,
                "create" => {
                    may_mutate_schema = true;
                    if at_stmt_start {
                        stmt_is_create = true;
                    }
                }
                "trigger" if stmt_is_create => {
                    in_trigger_header = true;
                }
                "savepoint" | "release" | "commit" | "rollback" => {
                    has_tx_control = true;
                }
                "case" => {
                    case_depth += 1;
                }
                "begin" => {
                    if in_trigger_header {
                        in_trigger_header = false;
                        trigger_depth += 1;
                    } else if at_stmt_start && trigger_depth == 0 {
                        has_tx_control = true;
                    }
                }
                "end" => {
                    if case_depth > 0 {
                        case_depth -= 1;
                    } else if trigger_depth > 0 {
                        trigger_depth -= 1;
                    } else if at_stmt_start {
                        has_tx_control = true;
                    }
                }
                _ => {}
            }
            if !keep_create_flag {
                stmt_is_create = false;
            }
            at_stmt_start = false;
            continue;
        }
        if !b.is_ascii_whitespace() {
            at_stmt_start = false;
        }
        i += 1;
    }

    SqlKeywordAnalysis {
        may_mutate_schema,
        has_tx_control,
    }
}

fn run_execute(
    conn: &Connection,
    in_host_savepoint: &AtomicBool,
    sql: &str,
    params_raw: &str,
) -> Result<Value, String> {
    static DDL_SP_SEQ: AtomicU64 = AtomicU64::new(1);
    let sql_params = parse_sql_params(params_raw)?;
    let analysis = analyze_sql_keywords(sql);
    let is_multi = sql_params.is_empty() && has_multiple_sql_statements(sql);
    if analysis.may_mutate_schema && is_multi && analysis.has_tx_control {
        return Err("Cannot mix transaction/savepoint control with multi-statement DDL".into());
    }
    let guard_reserved = analysis.may_mutate_schema || (is_multi && !analysis.has_tx_control);
    let check_reserved = guard_reserved || is_multi;
    let before_reserved = if check_reserved {
        Some(reserved_sqlite_objects(conn)?)
    } else {
        None
    };
    let sp_name = format!("softn_ddl_{}", DDL_SP_SEQ.fetch_add(1, Ordering::Relaxed));
    let use_sp = if guard_reserved {
        conn.execute_batch(&format!("SAVEPOINT {sp_name}"))
            .map_err(|e| format!("Failed to open SQLite DDL guard savepoint: {e}"))?;
        true
    } else {
        false
    };

    let exec_res: Result<(usize, i64), String> = {
        let _sp_guard = if use_sp {
            in_host_savepoint.store(true, Ordering::Release);
            Some(SavepointFlagReset(in_host_savepoint))
        } else {
            None
        };
        if is_multi {
            conn.execute_batch(sql.trim()).map_err(|e| e.to_string())?;
            Ok((conn.changes() as usize, conn.last_insert_rowid()))
        } else {
            let changes = conn
                .execute(sql, params_from_iter(sql_params))
                .map_err(|e| e.to_string())?;
            Ok((changes, conn.last_insert_rowid()))
        }
    };

    if let Some(before) = before_reserved {
        let mutated_reserved = exec_res.is_ok() && reserved_sqlite_objects(conn)? != before;
        if mutated_reserved {
            if use_sp {
                let _ = conn.execute_batch(&format!("ROLLBACK TO {sp_name}; RELEASE {sp_name}"));
            }
            return Err("Modifying or renaming into reserved '_' SQLite tables is not permitted".into());
        }
    }

    if use_sp {
        if exec_res.is_ok() {
            if conn.execute_batch(&format!("RELEASE {sp_name}")).is_err() {
                let _ = conn.execute_batch(&format!("ROLLBACK TO {sp_name}; RELEASE {sp_name}"));
                return Err("SQLite DDL savepoint integrity check failed".into());
            }
        } else {
            let _ = conn.execute_batch(&format!("ROLLBACK TO {sp_name}; RELEASE {sp_name}"));
        }
    }

    let (changes, last_id) = exec_res?;
    Ok(json!({
        "changes": changes,
        "rows_affected": changes,
        "lastInsertRowid": last_id,
        "last_insert_rowid": last_id
    }))
}

fn run_query(conn: &Connection, sql: &str, params_raw: &str) -> Result<Value, String> {
    let sql_params = parse_sql_params(params_raw)?;
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    if !stmt.readonly() {
        return Err("SQLite query() only permits read-only statements; use execute() for writes/DDL".into());
    }
    let col_count = stmt.column_count();
    if col_count == 0 {
        let changes = stmt
            .execute(params_from_iter(sql_params))
            .map_err(|e| e.to_string())?;
        let last_id = conn.last_insert_rowid();
        return Ok(json!({
            "columns": [],
            "rows": [],
            "changes": changes,
            "rows_affected": changes,
            "lastInsertRowid": last_id,
            "last_insert_rowid": last_id
        }));
    }
    let columns: Vec<String> = (0..col_count)
        .map(|i| stmt.column_name(i).unwrap_or("").to_string())
        .collect();

    let mut rows_out: Vec<Value> = Vec::new();
    let mut total_bytes: usize = 0;
    {
        let mut rows = stmt
            .query(params_from_iter(sql_params))
            .map_err(|e| e.to_string())?;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            if rows_out.len() >= MAX_RESULT_ROWS {
                return Err(format!(
                    "SQLite query result exceeded maximum row limit ({MAX_RESULT_ROWS})"
                ));
            }
            let mut arr = Vec::with_capacity(col_count);
            for i in 0..col_count {
                let vref = row.get_ref(i).map_err(|e| e.to_string())?;
                // Account serialized byte budget BEFORE materializing JSON arrays/hex for BLOBs
                // so a single large BLOB cannot OOM-kill the process before the limit check runs.
                let est_bytes = match vref {
                    ValueRef::Text(t) => t.len().saturating_add(4),
                    ValueRef::Blob(b) => b.len().saturating_mul(6).saturating_add(32),
                    _ => 12,
                };
                total_bytes = total_bytes.saturating_add(est_bytes);
                if total_bytes > MAX_RESULT_BYTES {
                    return Err("SQLite query result exceeded maximum byte limit".into());
                }
                arr.push(sql_ref_to_json(vref));
            }
            rows_out.push(Value::Array(arr));
        }
    }

    Ok(json!({
        "columns": columns,
        "rows": rows_out,
        "changes": conn.changes(),
        "rows_affected": conn.changes(),
        "lastInsertRowid": conn.last_insert_rowid(),
        "last_insert_rowid": conn.last_insert_rowid()
    }))
}

fn json_to_sql_value(v: &Value) -> SqlValue {
    match v {
        Value::Null => SqlValue::Null,
        Value::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(u) = n.as_u64() {
                if u <= i64::MAX as u64 {
                    SqlValue::Integer(u as i64)
                } else {
                    SqlValue::Real(u as f64)
                }
            } else if let Some(f) = n.as_f64() {
                if f.is_finite() {
                    SqlValue::Real(f)
                } else {
                    SqlValue::Null
                }
            } else {
                SqlValue::Null
            }
        }
        Value::String(s) => SqlValue::Text(s.clone()),
        Value::Object(map) => {
            if let Some(Value::Array(arr)) = map.get("__blob") {
                let bytes: Vec<u8> = arr
                    .iter()
                    .filter_map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()))
                    .collect();
                return SqlValue::Blob(bytes);
            }
            if let Some(Value::String(hex)) = map.get("hex") {
                if let Some(bytes) = decode_hex(hex) {
                    return SqlValue::Blob(bytes);
                }
            }
            SqlValue::Text(v.to_string())
        }
        Value::Array(_) => SqlValue::Text(v.to_string()),
    }
}

fn decode_hex(hex: &str) -> Option<Vec<u8>> {
    if !hex.len().is_multiple_of(2) {
        return None;
    }
    let mut out = Vec::with_capacity(hex.len() / 2);
    let bytes = hex.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let s = std::str::from_utf8(&bytes[i..i + 2]).ok()?;
        out.push(u8::from_str_radix(s, 16).ok()?);
    }
    Some(out)
}

fn encode_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn sql_ref_to_json(val: ValueRef<'_>) -> Value {
    match val {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => serde_json::Number::from_f64(f)
            .map(Value::Number)
            .unwrap_or(Value::Null),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => json!({ "__blob": b, "hex": encode_hex(b) }),
    }
}

fn classify_sqlite_error(msg: &str) -> Value {
    let lower = msg.to_ascii_lowercase();
    let unique = lower.contains("unique constraint failed")
        || lower.contains("primary key constraint failed");
    let constraint = unique
        || lower.contains("not null constraint failed")
        || lower.contains("foreign key constraint failed")
        || lower.contains("check constraint failed");
    let code = if unique {
        2067
    } else if constraint {
        19
    } else {
        1
    };
    json!({ "error": msg, "code": code, "unique": unique })
}

fn sanitize_ident(name: &str) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err(format!("Invalid SQL identifier in seedJson: {name:?}"));
    }
    Ok(format!("\"{name}\""))
}

fn apply_seed_json(conn: &Connection, payload: &str) -> Result<Value, String> {
    if payload.len() > MAX_RESULT_BYTES * 2 {
        return Err("seedJson payload exceeds maximum byte limit".into());
    }
    let parsed: Value = serde_json::from_str(payload)
        .map_err(|e| format!("Invalid seedJson payload: {e}"))?;
    let mut tables_created = 0usize;
    let mut tables_seeded = 0usize;
    let mut rows_inserted = 0usize;
    let mut statements = 0usize;

    let tables = parsed
        .get("tables")
        .and_then(|v| v.as_object())
        .or_else(|| parsed.as_object());
    let Some(tables) = tables else {
        return Ok(json!({
            "tablesCreated": 0,
            "tablesSeeded": 0,
            "rowsInserted": 0,
            "statementsExecuted": 0
        }));
    };

    if tables.len() > MAX_SEED_TABLES {
        return Err(format!("seedJson exceeds max table limit ({MAX_SEED_TABLES})"));
    }

    let in_tx = !conn.is_autocommit();
    if !in_tx {
        conn.execute_batch("BEGIN")
            .map_err(|e| format!("seedJson BEGIN failed: {e}"))?;
    }

    let run = (|| -> Result<Value, String> {
        let mut total_rows_seen = 0usize;
        for (table_name, rows_val) in tables {
            let Some(rows) = rows_val.as_array() else {
                continue;
            };
            if rows.is_empty() {
                continue;
            }
            total_rows_seen = total_rows_seen.saturating_add(rows.len());
            if total_rows_seen > MAX_SEED_ROWS {
                return Err(format!("seedJson exceeds max row limit ({MAX_SEED_ROWS})"));
            }
            if table_name.starts_with('_') || table_name.to_ascii_lowercase().starts_with("sqlite_") {
                return Err(format!("Reserved table name not allowed in seedJson: {table_name:?}"));
            }
            let quoted_table = sanitize_ident(table_name)?;
            let mut col_names: Vec<String> = Vec::new();
            let mut col_seen: HashSet<&str> = HashSet::new();
            for row in rows {
                if let Some(obj) = row.as_object() {
                    for k in obj.keys() {
                        if col_seen.insert(k.as_str()) {
                            if col_names.len() >= MAX_SEED_COLS {
                                return Err(format!(
                                    "seedJson table '{table_name}' exceeds max column limit ({MAX_SEED_COLS})"
                                ));
                            }
                            col_names.push(k.clone());
                        }
                    }
                }
            }
            if col_names.is_empty() {
                continue;
            }
            let col_defs: Result<Vec<String>, String> = col_names
                .iter()
                .map(|c| Ok(format!("{} TEXT", sanitize_ident(c)?)))
                .collect();
            let create_sql = format!(
                "CREATE TABLE IF NOT EXISTS {} ({})",
                quoted_table,
                col_defs?.join(", ")
            );
            conn.execute(&create_sql, [])
                .map_err(|e| format!("seedJson CREATE TABLE failed: {e}"))?;
            tables_created += 1;
            statements += 1;

            let quoted_cols: Result<Vec<String>, String> =
                col_names.iter().map(|c| sanitize_ident(c)).collect();
            let placeholders = vec!["?"; col_names.len()].join(", ");
            let insert_sql = format!(
                "INSERT OR IGNORE INTO {} ({}) VALUES ({})",
                quoted_table,
                quoted_cols?.join(", "),
                placeholders
            );
            let mut stmt = conn
                .prepare(&insert_sql)
                .map_err(|e| format!("seedJson prepare failed: {e}"))?;
            for row in rows {
                if let Some(obj) = row.as_object() {
                    let vals: Vec<SqlValue> = col_names
                        .iter()
                        .map(|c| obj.get(c).map(json_to_sql_value).unwrap_or(SqlValue::Null))
                        .collect();
                    let n = stmt
                        .execute(params_from_iter(vals))
                        .map_err(|e| format!("seedJson insert failed: {e}"))?;
                    rows_inserted += n;
                    statements += 1;
                }
            }
            tables_seeded += 1;
        }
        Ok(json!({
            "tablesCreated": tables_created,
            "tablesSeeded": tables_seeded,
            "rowsInserted": rows_inserted,
            "statementsExecuted": statements
        }))
    })();

    if !in_tx {
        match &run {
            Ok(_) => {
                conn.execute_batch("COMMIT")
                    .map_err(|e| format!("seedJson COMMIT failed: {e}"))?;
            }
            Err(_) => {
                let _ = conn.execute_batch("ROLLBACK");
            }
        }
    }
    run
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sql_blocks_tcl_rename_smuggling_and_preserves_normal_ddl() {
        let (conn, in_sp) = SqlStorage::open_configured_connection_with_guard(None).unwrap();
        assert!(run_execute(
            &conn,
            &in_sp,
            "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, extra TEXT)",
            ""
        )
        .is_ok());
        assert!(run_execute(&conn, &in_sp, "ALTER TABLE items DROP COLUMN extra", "").is_ok());
        assert!(run_execute(&conn, &in_sp, "BEGIN", "").is_ok());
        assert!(run_execute(
            &conn,
            &in_sp,
            "INSERT INTO items (name) VALUES (?)",
            r#"["ok"]"#
        )
        .is_ok());
        assert!(run_execute(&conn, &in_sp, "COMMIT", "").is_ok());

        // Direct rename into reserved '_' namespace must fail and roll back
        let direct = run_execute(&conn, &in_sp, "ALTER TABLE items RENAME TO _secret", "");
        assert!(direct.is_err(), "direct rename into _secret must be blocked");

        // Multi-statement Tcl-variable smuggling with `$` inside variable name must fail
        let smuggled = run_execute(
            &conn,
            &in_sp,
            "BEGIN; SELECT $a$('); ALTER TABLE items RENAME TO _secret; COMMIT; -- '",
            "",
        );
        assert!(smuggled.is_err(), "Tcl $a$(') rename smuggling must be blocked");

        // Unquoted identifier containing `$` followed by `("...')` must not desync lexer
        let ident_desync = run_execute(
            &conn,
            &in_sp,
            r#"WITH c$a("x)'") AS (SELECT 1) SELECT 1 FROM c$a; ALTER TABLE items RENAME TO _secret; -- '"#,
            "",
        );
        assert!(ident_desync.is_err(), "c$a identifier lexer desync must be blocked");

        // Whitespace-prefixed and single-quoted reserved '_' renames must fail
        let ws_rename = run_execute(&conn, &in_sp, r#"ALTER TABLE items RENAME TO " _secret""#, "");
        assert!(ws_rename.is_err(), "whitespace-prefixed reserved rename must be blocked");
        let sq_rename = run_execute(&conn, &in_sp, "ALTER TABLE items RENAME TO '_secret'", "");
        assert!(sq_rename.is_err(), "single-quoted reserved rename must be blocked");

        // Verify items still exists and _secret does not
        let q = run_query(
            &conn,
            "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
            "",
        )
        .unwrap();
        let rows = q["rows"].as_array().unwrap();
        let names: Vec<&str> = rows
            .iter()
            .filter_map(|r| r.as_array().and_then(|a| a.first()).and_then(|v| v.as_str()))
            .collect();
        assert!(names.contains(&"items"), "items table must remain intact: {names:?}");
        assert!(!names.contains(&"_secret"), "_secret must not exist: {names:?}");
    }
}
