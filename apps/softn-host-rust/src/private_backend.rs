//! Operator-owned grants and private migration lifecycle, shared by both loaders.
use crate::{
    bridges::{
        crypto::{hex, CryptoDomains, NativeCrypto},
        sql::{self, NativeSql},
    },
    bundle::{ServerBlock, ServerManifest},
};
use rusqlite::OptionalExtension;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct OperatorConfig {
    bundle_path: PathBuf,
    capabilities: Vec<String>,
    #[serde(default)]
    development: bool,
    key_hex: Option<String>,
    #[serde(default)]
    crypto_domains: CryptoDomains,
}

#[derive(Clone, Default)]
pub struct PrivateBackend {
    database: Option<PathBuf>,
    pub crypto: Option<NativeCrypto>,
    pub time: bool,
    pub development: bool,
    pub photos: bool,
}

impl PrivateBackend {
    pub fn load(
        manifest: &ServerManifest,
        bundle_path: &Path,
        data_dir: &Path,
    ) -> Result<Self, String> {
        sql::reject_symlink(data_dir)?;
        let registered = data_dir.join("backend.json").exists();
        if manifest
            .server
            .as_ref()
            .and_then(|s| s.requires.as_ref())
            .is_none()
        {
            if registered {
                return Err(
                    "An operator-registered private backend cannot be opened by a legacy bundle"
                        .into(),
                );
            }
            return Ok(Self::default());
        }
        let server = manifest.server.as_ref().unwrap();
        let required = server.requires.as_ref().unwrap();
        sql::reject_symlink(data_dir)?;
        let config_path = data_dir.join("backend.json");
        sql::reject_symlink(&config_path)?;
        let config_bytes = std::fs::read(&config_path)
            .map_err(|_| "API v1 requires operator-owned backend.json in --data-dir")?;
        if config_bytes.len() > 16_384 {
            return Err("Operator backend configuration is too large".into());
        }
        let config: OperatorConfig =
            serde_json::from_slice(&config_bytes).map_err(|_| "Invalid operator backend.json")?;
        let approved = std::fs::canonicalize(&config.bundle_path)
            .map_err(|_| "Operator bundlePath is not an existing deployment directory")?;
        let actual = std::fs::canonicalize(bundle_path)
            .map_err(|_| "Cannot resolve private bundle directory")?;
        if approved != actual {
            return Err("This bundle does not own the configured private backend directory".into());
        }
        let canonical_data =
            std::fs::canonicalize(data_dir).map_err(|_| "Cannot resolve private data directory")?;
        if canonical_data.starts_with(&actual) || actual.starts_with(&canonical_data) {
            return Err(
                "The private data directory and deployment directory must not overlap".into(),
            );
        }
        let granted: HashSet<&str> = config.capabilities.iter().map(String::as_str).collect();
        for capability in &required.capabilities {
            if !granted.contains(capability.as_str()) {
                return Err(format!(
                    "Operator has not granted required capability: {capability}"
                ));
            }
        }
        let requested = |c: &str| required.capabilities.iter().any(|r| r == c);
        let crypto = if requested("crypto") {
            Some(NativeCrypto::from_hex(
                config
                    .key_hex
                    .as_deref()
                    .ok_or("Crypto requires operator keyHex in backend.json")?,
                &config.crypto_domains,
            )?)
        } else {
            None
        };
        let database = if requested("sql") {
            let db = server
                .database
                .as_ref()
                .ok_or("SQL requires a private database declaration")?;
            if db.kind != "private-sqlite" {
                return Err("Unsupported private database kind".into());
            }
            let path = data_dir.join("application.sqlite");
            apply_migrations(&path, bundle_path, server)?;
            Some(path)
        } else {
            None
        };
        Ok(Self {
            database,
            crypto,
            time: requested("time"),
            development: config.development,
            photos: requested("photos"),
        })
    }

    pub fn sql(&self) -> Option<NativeSql> {
        self.database.clone().map(NativeSql::new)
    }
}

pub fn sync_enabled(manifest: &ServerManifest) -> bool {
    if let Some(sync) = manifest.server.as_ref().and_then(|s| s.sync.as_ref()) {
        return sync.enabled;
    }
    // V2 container bundles do not expose v1 XDB `/sync` unless explicitly opted in.
    if manifest.backend.is_some()
        || manifest.engine == Some(2)
        || manifest.container == Some(true)
    {
        return false;
    }
    true
}

/// Schema objects in the host's `_` namespace (the migration ledger, ...).
fn reserved_names(conn: &rusqlite::Connection) -> Result<HashSet<String>, String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE substr(name, 1, 1) = '_'")
        .map_err(|_| "Cannot read the schema")?;
    let names = stmt
        .query_map([], |r| r.get(0))
        .map_err(|_| "Cannot read the schema")?
        .collect::<Result<_, _>>()
        .map_err(|_| "Cannot read the schema");
    Ok(names?)
}

/// The most one migration file may be: what the PHP host takes
/// (runtime/migrations.mjs). It was 256 KiB here, so a bundle that host
/// deployed could stop this one at start.
const MAX_MIGRATION_BYTES: usize = 1_000_000;

fn apply_migrations(path: &Path, bundle: &Path, server: &ServerBlock) -> Result<(), String> {
    let mut conn = sql::open_connection(path)?;
    // A request's statement is held to 256 KiB of SQL (`open_connection`); a
    // migration is handed to SQLite whole, so this connection takes a file's
    // worth. It is opened for the migrations and closed after them.
    conn.set_limit(rusqlite::limits::Limit::SQLITE_LIMIT_SQL_LENGTH, MAX_MIGRATION_BYTES as i32)
        .map_err(|_| "Cannot configure SQLite migration size limit")?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS _migrations(name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT;")
        .map_err(|_| "Cannot open migration ledger")?;
    let mut migrations = server.database.as_ref().unwrap().migrations.clone();
    migrations.sort();
    if migrations.windows(2).any(|m| m[0] == m[1]) {
        return Err("Duplicate migration path".into());
    }
    let mut names = HashSet::new();
    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|_| "Private migration database is busy")?;
    let result = (|| {
        for relative in migrations {
            let full = crate::bundle::validate_script_path(bundle, &relative)?;
            let name = full
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or("Invalid migration filename")?;
            if !name.ends_with(".sql") || !names.insert(name.to_string()) {
                return Err("Migration filenames must be unique .sql files".into());
            }
            let bytes = std::fs::read(&full).map_err(|_| "Cannot read declared migration")?;
            if bytes.len() > MAX_MIGRATION_BYTES {
                return Err("Migration exceeds byte limit".into());
            }
            let script = std::str::from_utf8(&bytes).map_err(|_| "Migration must be UTF-8")?;
            let checksum = hex(&Sha256::digest(&bytes));
            let previous: Option<String> = conn
                .query_row("SELECT sha256 FROM _migrations WHERE name=?", [name], |r| {
                    r.get(0)
                })
                .optional()
                .map_err(|_| "Cannot read migration ledger")?;
            if let Some(previous) = previous {
                if previous != checksum {
                    return Err(format!("Applied migration checksum changed: {name}"));
                }
                continue;
            }
            let deadline = Instant::now() + Duration::from_secs(10);
            let mut steps = 0u64;
            conn.progress_handler(
                1000,
                Some(move || {
                    steps += 1000;
                    steps > 5_000_000 || Instant::now() > deadline
                }),
            ).map_err(|_| "Cannot configure SQLite migration budget")?;
            let reserved_before = reserved_names(&conn)?;
            conn.authorizer(Some(|ctx: rusqlite::hooks::AuthContext<'_>| {
                sql::authorize(ctx, true, true)
            })).map_err(|_| "Cannot configure SQLite migration authorizer")?;
            // Each statement stepped to its end, as the PHP host's
            // node:sqlite exec (sqlite3_exec) runs it: execute_batch steps
            // once, so a SELECT whose second row fails (an integer overflow)
            // was applied here and refused there.
            let applied = (|| -> rusqlite::Result<()> {
                use rusqlite::fallible_iterator::FallibleIterator as _;
                let mut batch = rusqlite::Batch::new(&conn, script);
                while let Some(mut statement) = batch.next()? {
                    let mut rows = statement.raw_query();
                    while rows.next()?.is_some() {}
                }
                Ok(())
            })();
            sql::clear_authorizer(&mut conn).map_err(|_| "Cannot clear SQLite migration authorizer")?;
            conn.progress_handler(0, None::<fn() -> bool>).map_err(|_| "Cannot clear SQLite migration budget")?;
            applied.map_err(|e| format!("Migration {name} failed: {e}"))?;
            // The authorizer sees the old name of `ALTER TABLE t RENAME TO x`,
            // never x: nothing may move into the host's `_` namespace that way.
            // The caller rolls the whole transaction back.
            if !reserved_names(&conn)?.is_subset(&reserved_before) {
                return Err(format!(
                    "Migration {name} failed: it named a host-reserved (_-prefixed) table or index"
                ));
            }
            conn.execute(
                "INSERT INTO _migrations VALUES(?,?,?)",
                rusqlite::params![name, checksum, chrono::Utc::now().timestamp()],
            )
            .map_err(|_| "Cannot update migration ledger")?;
        }
        let existing: Vec<String> = conn
            .prepare("SELECT name FROM _migrations")
            .map_err(|_| "Cannot read migration ledger")?
            .query_map([], |r| r.get(0))
            .map_err(|_| "Cannot read migration ledger")?
            .collect::<Result<_, _>>()
            .map_err(|_| "Cannot read migration ledger")?;
        if existing.iter().any(|name| !names.contains(name)) {
            return Err("Deployment removed a previously applied migration".into());
        }
        Ok(())
    })();
    match result {
        Ok(()) => conn
            .execute_batch("COMMIT")
            .map_err(|_| "Cannot commit migrations".into()),
        Err(e) => {
            let _ = sql::clear_authorizer(&mut conn);
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operator_registration_and_grants_fail_closed() {
        let root = crate::test_dirs::temp_path("softn-grants", "");
        let bundle = root.join("bundle");
        let data = root.join("data");
        let sibling = root.join("sibling");
        for path in [&bundle, &data, &sibling] {
            std::fs::create_dir_all(path).unwrap();
        }
        let manifest: ServerManifest = serde_json::from_value(serde_json::json!({
            "id":"com.example.private", "name":"Private", "version":"1",
            "server":{"requires":{"apiVersion":1,"capabilities":["crypto","time"]}}
        }))
        .unwrap();
        assert!(PrivateBackend::load(&manifest, &bundle, &data).is_err());
        let mut config = serde_json::json!({"bundlePath":bundle,"capabilities":["crypto","time"],"development":false,"keyHex":"11".repeat(32)});
        let write = |value: &serde_json::Value| {
            std::fs::write(
                data.join("backend.json"),
                serde_json::to_vec(value).unwrap(),
            )
            .unwrap()
        };
        write(&config);
        assert!(PrivateBackend::load(&manifest, &bundle, &data).is_ok());
        assert!(PrivateBackend::load(&manifest, &sibling, &data).is_err());
        let legacy: ServerManifest = serde_json::from_value(serde_json::json!({
            "id":"com.example.private", "name":"application", "version":"1"
        }))
        .unwrap();
        assert!(PrivateBackend::load(&legacy, &sibling, &data).is_err());
        config["capabilities"] = serde_json::json!(["time"]);
        write(&config);
        assert!(PrivateBackend::load(&manifest, &bundle, &data).is_err());
        config["capabilities"] = serde_json::json!(["crypto", "time"]);
        config["keyHex"] = "invalid".into();
        write(&config);
        assert!(PrivateBackend::load(&manifest, &bundle, &data).is_err());
    }

    /// A second migration that adds a column, and a default taken from the
    /// clock: both run on the PHP host (`migrations.mjs` allows ALTER TABLE
    /// and the date/time functions) and must run here, or one bundle's schema
    /// history would load on one host and not the other.
    #[test]
    fn migrations_may_alter_tables_and_use_date_functions() {
        let root = crate::test_dirs::temp_path("softn-migrations-alter", "");
        std::fs::create_dir_all(root.join("server")).unwrap();
        std::fs::write(root.join("server/001.sql"), "CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, created INTEGER DEFAULT (unixepoch()));").unwrap();
        std::fs::write(root.join("server/002.sql"), "ALTER TABLE users ADD COLUMN email TEXT; ALTER TABLE users RENAME COLUMN name TO display_name; UPDATE users SET email = lower(display_name) || '@' || strftime('%Y', 'now');").unwrap();
        let path = root.join("application.sqlite");
        let server: ServerBlock = serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":["server/001.sql","server/002.sql"]}})).unwrap();
        apply_migrations(&path, &root, &server).unwrap();
        let conn = sql::open_connection(&path).unwrap();
        conn.execute("INSERT INTO users(display_name, email) VALUES('a', 'a@example')", []).unwrap();
        assert!(conn.query_row("SELECT created FROM users", [], |r| r.get::<_, i64>(0)).unwrap() > 0);
        // The host's own ledger stays out of reach.
        for bad in ["ALTER TABLE _migrations ADD COLUMN x TEXT;", "ALTER TABLE _migrations RENAME TO ledger;"] {
            std::fs::write(root.join("server/003.sql"), bad).unwrap();
            let server: ServerBlock = serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":["server/001.sql","server/002.sql","server/003.sql"]}})).unwrap();
            assert!(apply_migrations(&path, &root, &server).is_err(), "{bad}");
        }
    }

    /// DROP COLUMN runs (SQLite's authorizer passes the column where it
    /// passes the database name elsewhere), and nothing enters the host's `_`
    /// namespace: not by RENAME TO (the authorizer never sees the new name),
    /// not by an index name, and no host index can be dropped.
    #[test]
    fn migrations_may_drop_columns_but_not_claim_the_host_namespace() {
        let root = crate::test_dirs::temp_path("softn-migrations-drop", "");
        std::fs::create_dir_all(root.join("server")).unwrap();
        std::fs::write(root.join("server/001.sql"), "CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, note TEXT);").unwrap();
        std::fs::write(root.join("server/002.sql"), "ALTER TABLE users DROP COLUMN note;").unwrap();
        let path = root.join("application.sqlite");
        let server = |files: &[&str]| -> ServerBlock {
            serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":files}})).unwrap()
        };
        apply_migrations(&path, &root, &server(&["server/001.sql", "server/002.sql"])).unwrap();
        let conn = sql::open_connection(&path).unwrap();
        let columns = |conn: &rusqlite::Connection| -> i64 {
            conn.query_row("SELECT count(*) FROM pragma_table_info('users')", [], |r| r.get(0)).unwrap()
        };
        assert_eq!(columns(&conn), 2);
        // An index the host owns, which no migration may drop.
        conn.execute_batch("CREATE INDEX _host_users ON users(name);").unwrap();
        let schema = |conn: &rusqlite::Connection| -> Vec<String> {
            conn.prepare("SELECT name FROM sqlite_master ORDER BY name").unwrap()
                .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap()
        };
        let before = schema(&conn);
        for bad in [
            "ALTER TABLE users RENAME TO _users;",
            "CREATE TABLE later(x); ALTER TABLE later RENAME TO _later;",
            "CREATE INDEX _users_name ON users(name);",
            "DROP INDEX _host_users;",
            "ALTER TABLE _migrations DROP COLUMN applied_at;",
        ] {
            std::fs::write(root.join("server/003.sql"), bad).unwrap();
            let files = ["server/001.sql", "server/002.sql", "server/003.sql"];
            assert!(apply_migrations(&path, &root, &server(&files)).is_err(), "{bad}");
            assert_eq!(schema(&conn), before, "{bad}");
        }
        assert!(apply_migrations(&path, &root, &server(&["server/001.sql", "server/002.sql"])).is_ok());
    }

    /// A migration may be as large as the PHP host takes: 1,000,000 bytes.
    /// The limit here was 262,144, so a bundle whose seed data ran to 300 KB
    /// deployed on that host and stopped this one at start.
    #[test]
    fn a_migration_may_be_as_large_as_the_php_host_takes() {
        let root = crate::test_dirs::temp_path("softn-migrations-large", "");
        std::fs::create_dir_all(root.join("server")).unwrap();
        let path = root.join("application.sqlite");
        let server = |file: &str| -> ServerBlock {
            serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":[file]}})).unwrap()
        };
        let row = format!("INSERT INTO seeds(note) VALUES('{}');\n", "x".repeat(200));
        let seeds = |bytes: usize| {
            let mut script = String::from("CREATE TABLE IF NOT EXISTS seeds(id INTEGER PRIMARY KEY, note TEXT);\n");
            while script.len() + row.len() <= bytes {
                script.push_str(&row);
            }
            script.push_str(&" ".repeat(bytes - script.len()));
            script
        };
        std::fs::write(root.join("server/001.sql"), seeds(1_000_000)).unwrap();
        apply_migrations(&path, &root, &server("server/001.sql")).unwrap();
        let conn = sql::open_connection(&path).unwrap();
        assert!(conn.query_row("SELECT COUNT(*) FROM seeds", [], |r| r.get::<_, i64>(0)).unwrap() > 4000);
        // One byte more is too large, there and here.
        std::fs::write(root.join("server/002.sql"), seeds(1_000_001)).unwrap();
        let both: ServerBlock = serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":["server/001.sql","server/002.sql"]}})).unwrap();
        assert!(apply_migrations(&path, &root, &both).unwrap_err().contains("byte limit"));
    }

    #[test]
    fn migrations_are_atomic_checksummed_and_cannot_escape() {
        let root = crate::test_dirs::temp_path("softn-migrations", "");
        std::fs::create_dir_all(root.join("server")).unwrap();
        let path = root.join("application.sqlite");
        let migration = root.join("server/001_initial.sql");
        std::fs::write(&migration, "CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT) STRICT; CREATE INDEX users_name ON users(name);").unwrap();
        let server: ServerBlock = serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":["server/001_initial.sql"]}})).unwrap();
        apply_migrations(&path, &root, &server).unwrap();
        apply_migrations(&path, &root, &server).unwrap();
        std::fs::write(&migration, "CREATE TABLE changed(x);").unwrap();
        assert!(apply_migrations(&path, &root, &server)
            .unwrap_err()
            .contains("checksum changed"));
        let bad: ServerBlock = serde_json::from_value(serde_json::json!({"database":{"kind":"private-sqlite","migrations":["../outside.sql"]}})).unwrap();
        assert!(apply_migrations(&path, &root, &bad).is_err());
        std::fs::write(
            &migration,
            "CREATE TABLE temporary_app_data(x); ATTACH DATABASE ':memory:' AS escape;",
        )
        .unwrap();
        let new_path = root.join("new.sqlite");
        assert!(apply_migrations(&new_path, &root, &server).is_err());
        let conn = sql::open_connection(&new_path).unwrap();
        assert_eq!(
            conn.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE name='temporary_app_data'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
    }

    #[test]
    fn sync_defaults_off_for_v2_container_manifests_unless_explicitly_enabled() {
        let legacy: ServerManifest = serde_json::from_value(serde_json::json!({
            "name": "Legacy",
            "version": "1.0.0",
            "main": "ui/main.ui"
        }))
        .unwrap();
        assert!(sync_enabled(&legacy));

        for raw in [
            serde_json::json!({
                "name": "Container Backend",
                "version": "1.0.0",
                "main": "index.html",
                "backend": { "runtime": "php", "entry": "index.php" }
            }),
            serde_json::json!({
                "name": "Container Engine 2",
                "version": "1.0.0",
                "main": "index.html",
                "engine": 2
            }),
            serde_json::json!({
                "name": "Container Flag",
                "version": "1.0.0",
                "main": "index.html",
                "container": true
            }),
        ] {
            let manifest: ServerManifest = serde_json::from_value(raw).unwrap();
            assert!(!sync_enabled(&manifest), "v2 container should not expose /sync by default");
        }

        let explicit: ServerManifest = serde_json::from_value(serde_json::json!({
            "name": "Explicit Sync Container",
            "version": "1.0.0",
            "main": "index.html",
            "engine": 2,
            "server": { "sync": { "enabled": true } }
        }))
        .unwrap();
        assert!(sync_enabled(&explicit));
    }
}

#[cfg(test)]
#[path = "sql_parity_tests.rs"]
mod sql_parity_tests;
