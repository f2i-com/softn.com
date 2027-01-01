//! Text between ZIPP's PHP and everything that keeps text as characters, as the PHP host
//! (`apps/softn-host-php/runtime/php-text.mjs`) and the browser's container
//! (`packages/@softn/container/src/php-text.ts`) have it.
//!
//! A PHP string is bytes, and ZIPP hands each byte over as one character (U+0000 to U+00FF) and
//! takes a string the same way: of any other character it keeps the low byte. This host gave SQLite
//! PHP's strings as they came, so "José" was saved as "JosÃ©", which PHP alone read back rightly;
//! and it gave PHP what others had saved (a seed, a column's default, another program) as the
//! characters it is, so é came as a byte that is no UTF-8 and made `json_encode()` of the whole
//! answer false, and of ’ or 日 only a wrong byte was left.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{Connection, Row};
use serde_json::{json, Value};

/// `bytes` as ZIPP's PHP takes a string: a character for each.
pub fn php_bytes(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| char::from(b)).collect()
}

/// Text for ZIPP's PHP as its UTF-8 bytes ([`php_bytes`]); ASCII is the same either way.
pub fn php_text(text: &str) -> String {
    if text.is_ascii() {
        text.to_owned()
    } else {
        php_bytes(text.as_bytes())
    }
}

/// What a string of ZIPP's PHP is: text, or bytes that are none.
enum PhpString {
    Text(String),
    Bytes(Vec<u8>),
}

fn from_php(packed: &str) -> PhpString {
    if packed.is_ascii() || packed.chars().any(|c| u32::from(c) > 0xFF) {
        return PhpString::Text(packed.to_owned());
    }
    let bytes: Vec<u8> = packed.chars().map(|c| u32::from(c) as u8).collect();
    match String::from_utf8(bytes) {
        Ok(text) => PhpString::Text(text),
        Err(e) => PhpString::Bytes(e.into_bytes()),
    }
}

/// A header PHP set, as the text of its bytes. One whose bytes are not UTF-8 is left as it came.
pub fn php_string_text(text: &str) -> String {
    match from_php(text) {
        PhpString::Text(text) => text,
        PhpString::Bytes(_) => text.to_owned(),
    }
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut out, byte| {
        let _ = write!(out, "{byte:02x}");
        out
    })
}

/// A statement in its quoted values, quoted names, comments and what is between them.
fn sql_parts(sql: &str) -> Vec<&str> {
    let bytes = sql.as_bytes();
    let mut parts = Vec::new();
    let (mut start, mut at) = (0, 0);
    while at < bytes.len() {
        let rest = &sql[at..];
        let end = match bytes[at] {
            quote @ (b'\'' | b'"') => {
                let mut close = at + 1;
                while close < bytes.len() && (bytes[close] != quote || bytes.get(close + 1) == Some(&quote)) {
                    close += if bytes[close] == quote { 2 } else { 1 };
                }
                (close + 1).min(bytes.len())
            }
            b'-' if rest.starts_with("--") => rest.find('\n').map_or(bytes.len(), |n| at + n),
            b'/' if rest.starts_with("/*") => rest.find("*/").map_or(bytes.len(), |n| at + n + 2),
            _ => {
                at += 1;
                continue;
            }
        };
        if start < at {
            parts.push(&sql[start..at]);
        }
        parts.push(&sql[at..end]);
        (start, at) = (end, end);
    }
    if start < bytes.len() {
        parts.push(&sql[start..]);
    }
    parts
}

/// A statement of PHP's as text. A value written into it that is no text is written as a blob.
pub fn sql_from_php(sql: &str) -> String {
    if let PhpString::Text(text) = from_php(sql) {
        return text;
    }
    sql_parts(sql)
        .into_iter()
        .map(|part| match from_php(part) {
            PhpString::Text(text) => text,
            PhpString::Bytes(_) => match part.strip_prefix('\'').and_then(|value| value.strip_suffix('\'')) {
                Some(value) => match from_php(&value.replace("''", "'")) {
                    PhpString::Bytes(bytes) => format!("x'{}'", hex(&bytes)),
                    PhpString::Text(_) => part.to_owned(),
                },
                None => part.to_owned(),
            },
        })
        .collect()
}

fn value_from_php(value: Value) -> Value {
    match value {
        Value::String(packed) => match from_php(&packed) {
            PhpString::Text(text) => Value::String(text),
            PhpString::Bytes(bytes) => json!({ "hex": hex(&bytes) }),
        },
        Value::Array(items) => Value::Array(items.into_iter().map(value_from_php).collect()),
        Value::Object(map) => Value::Object(
            map.into_iter()
                .map(|(name, item)| (php_string_text(&name), value_from_php(item)))
                .collect(),
        ),
        other => other,
    }
}

/// The values of a statement (or the rows of a `seedJson`), as the JSON PHP sends.
pub fn params_from_php(params: &str) -> String {
    // An escape may be one of a character that is a byte. What is no JSON is refused where it is read.
    if params.is_ascii() && !params.contains("\\u00") {
        return params.to_owned();
    }
    serde_json::from_str(params).map_or_else(|_| params.to_owned(), |parsed| value_from_php(parsed).to_string())
}

/// Characters text does not have and a picture, a key or a packed number does.
fn not_written(c: char) -> bool {
    matches!(c, '\u{0}'..='\u{8}' | '\u{e}'..='\u{1f}' | '\u{7f}'..='\u{9f}')
}

/// A stored text as PHP meant it, where that is something else. A seed's "é" alone is no UTF-8 as
/// bytes, and stays.
fn unpacked(stored: &str, blob: bool) -> Option<SqlValue> {
    match from_php(stored) {
        PhpString::Text(text) => (text != stored).then_some(SqlValue::Text(text)),
        PhpString::Bytes(bytes) => (blob || stored.chars().any(not_written)).then_some(SqlValue::Blob(bytes)),
    }
}

/// A stored text for PHP. In a database that could not be converted (`packed`) what PHP wrote is its
/// bytes already, and what anybody else wrote is still text: told apart as [`unpacked`] does.
fn stored_for_php(stored: &str, packed: bool) -> String {
    if packed && unpacked(stored, false).is_some() {
        stored.to_owned()
    } else {
        php_text(stored)
    }
}

/// What a statement answered, for PHP: names, values and messages as their bytes.
pub fn answer_for_php(mut answer: Value, packed: bool) -> Value {
    let for_php = |value: &mut Value| {
        if let Value::String(text) = value {
            if !text.is_ascii() {
                *text = stored_for_php(text, packed);
            }
        }
    };
    if let Some(error) = answer.get_mut("error") {
        for_php(error);
    }
    if let Some(Value::Array(columns)) = answer.get_mut("columns") {
        columns.iter_mut().for_each(for_php);
    }
    if let Some(Value::Array(rows)) = answer.get_mut("rows") {
        for cells in rows.iter_mut().filter_map(Value::as_array_mut) {
            cells.iter_mut().for_each(for_php);
        }
    }
    answer
}

/// Why a database was not converted.
#[derive(Debug)]
pub enum NotConverted {
    /// It would fail again: by this code's own judgement, or by a constraint.
    Lasting(String),
    Failed(rusqlite::Error),
}

impl From<rusqlite::Error> for NotConverted {
    fn from(e: rusqlite::Error) -> Self {
        match e.sqlite_error_code() {
            Some(rusqlite::ErrorCode::ConstraintViolation) => Self::Lasting(e.to_string()),
            _ => Self::Failed(e),
        }
    }
}

impl std::fmt::Display for NotConverted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Lasting(why) => f.write_str(why),
            Self::Failed(e) => e.fmt(f),
        }
    }
}

fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// `a OR b OR …` no deeper than its logarithm: SQLite takes an expression of a thousand levels, not more.
fn balanced_or(terms: &[String]) -> String {
    match terms {
        [term] => term.clone(),
        _ => {
            let (left, right) = terms.split_at(terms.len() / 2);
            format!("({} OR {})", balanced_or(left), balanced_or(right))
        }
    }
}

struct Table {
    name: String,
    keys: Vec<String>,
    /// The columns, each with whether it is declared to hold bytes.
    columns: Vec<(String, bool)>,
    /// A row keeps its place when it is changed. One whose key is text moves.
    in_place: bool,
    read: String,
}

struct Change {
    columns: Vec<usize>,
    values: Vec<SqlValue>,
}

impl Table {
    fn of(conn: &Connection, name: &str, sql: &str, rootpage: i64) -> rusqlite::Result<Option<Self>> {
        let mut info = conn.prepare(&format!("PRAGMA table_xinfo({})", quoted(name)))?;
        let about: Vec<(String, String, i64, i64)> = info
            .query_map([], |row| Ok((row.get(1)?, row.get(2)?, row.get(5)?, row.get(6)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let names: HashSet<String> = about.iter().map(|(name, ..)| name.to_ascii_lowercase()).collect();
        let words: Vec<String> = sql.split_whitespace().map(str::to_ascii_lowercase).collect();
        let without_rowid = words.windows(2).any(|pair| pair[0].ends_with("without") && pair[1].starts_with("rowid"));
        let rowid = ["_rowid_", "rowid", "oid"].into_iter().find(|name| !without_rowid && !names.contains(*name));
        let keys: Vec<String> = match rowid {
            Some(name) => vec![name.to_owned()],
            None => about.iter().filter(|(_, _, pk, _)| *pk > 0).map(|(name, ..)| quoted(name)).collect(),
        };
        let columns: Vec<(String, bool)> = about
            .iter()
            .filter(|(.., hidden)| *hidden == 0)
            .map(|(name, declared, ..)| (quoted(name), declared.to_ascii_lowercase().contains("blob")))
            .collect();
        if keys.is_empty() || columns.is_empty() {
            return Ok(None);
        }
        // `length()` counts characters, and only as far as a NUL: a cheap way past rows that are all ASCII.
        let other: Vec<String> = columns
            .iter()
            .map(|(c, _)| format!("(typeof({c}) = 'text' AND length({c}) <> length(CAST({c} AS BLOB)))"))
            .collect();
        let read = format!(
            "SELECT {} FROM {} WHERE {}{}",
            keys.iter().chain(columns.iter().map(|(c, _)| c)).cloned().collect::<Vec<_>>().join(", "),
            quoted(name),
            balanced_or(&other),
            rowid.map(|name| format!(" ORDER BY {name}")).unwrap_or_default()
        );
        Ok(Some(Self { name: quoted(name), in_place: rowid.is_some() && rootpage > 0, keys, columns, read }))
    }

    /// Whether a row holds something that is surely PHP's.
    fn is_phps(&self, row: &Row<'_>) -> rusqlite::Result<bool> {
        for at in 0..self.columns.len() {
            if let ValueRef::Text(bytes) = row.get_ref(self.keys.len() + at)? {
                if std::str::from_utf8(bytes).is_ok_and(|stored| unpacked(stored, false).is_some()) {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    fn change(&self, row: &Row<'_>) -> rusqlite::Result<Option<Change>> {
        let mut change = Change { columns: Vec::new(), values: Vec::new() };
        for (at, (_, blob)) in self.columns.iter().enumerate() {
            let ValueRef::Text(bytes) = row.get_ref(self.keys.len() + at)? else {
                continue;
            };
            if let Some(value) = std::str::from_utf8(bytes).ok().and_then(|stored| unpacked(stored, *blob)) {
                change.columns.push(at);
                change.values.push(value);
            }
        }
        if change.columns.is_empty() {
            return Ok(None);
        }
        for at in 0..self.keys.len() {
            change.values.push(row.get(at)?);
        }
        Ok(Some(change))
    }

    fn apply(&self, conn: &Connection, change: Change) -> rusqlite::Result<()> {
        let set: Vec<String> = change.columns.iter().map(|&at| format!("{} = ?", self.columns[at].0)).collect();
        let key: Vec<String> = self.keys.iter().map(|key| format!("{key} IS ?")).collect();
        conn.prepare_cached(&format!("UPDATE {} SET {} WHERE {}", self.name, set.join(", "), key.join(" AND ")))?
            .execute(rusqlite::params_from_iter(change.values))?;
        Ok(())
    }
}

/// Writes what an older SoftN's PHP saved in a database as the text it is: all of it, in one
/// transaction, or none. Fails when that cannot be (two rows that must differ would no longer, or
/// the tables themselves were made with a name or a default that was written that way).
///
/// What PHP wrote and what a seed or another program stored rightly can be told apart: the
/// characters of a text's bytes are all below 0x100 and make valid UTF-8, which other text all but
/// never does. A few letters in a column of bytes may be either, so they are bytes only in a
/// database that holds something that is surely PHP's: one that was converted before has nothing of
/// the kind, and is left as it is however often it is looked through.
pub fn convert_packed_text(path: &Path, limit: Duration) -> Result<u64, NotConverted> {
    let deadline = Instant::now() + limit;
    let in_time = || {
        if Instant::now() > deadline {
            return Err(NotConverted::Lasting(format!("it is too large to convert in {} seconds", limit.as_secs_f32())));
        }
        Ok(())
    };
    // One of its own, without the limits and the authorizer an app's statements are held to. An open
    // transaction ends with it.
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;")?;
    let schema: Vec<(String, String, String, i64)> = conn
        .prepare("SELECT type, name, sql, rootpage FROM sqlite_master WHERE sql IS NOT NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut tables = Vec::new();
    for (kind, name, sql, rootpage) in &schema {
        // The host's own tables are not PHP's to have written in.
        if kind == "table" && !name.starts_with('_') && !name.to_ascii_lowercase().starts_with("sqlite_") {
            tables.extend(Table::of(&conn, name, sql, *rootpage)?);
        }
    }
    let mut phps = false;
    'looking: for table in &tables {
        let mut read = conn.prepare(&table.read)?;
        let mut rows = read.query([])?;
        while let Some(row) = rows.next()? {
            in_time()?;
            if table.is_phps(row)? {
                phps = true;
                break 'looking;
            }
        }
    }
    if !phps {
        return Ok(0);
    }
    for (_, name, sql, _) in &schema {
        let written: String =
            sql_parts(sql).into_iter().filter(|part| !part.starts_with("--") && !part.starts_with("/*")).collect();
        if unpacked(name, false).is_some() || unpacked(&written, false).is_some() {
            return Err(NotConverted::Lasting(format!("\"{name}\" was made with names or values that are not text")));
        }
    }
    // What is changed here is how the text is written, which nothing in the app is to act on.
    let triggers = || schema.iter().filter(|(kind, ..)| kind == "trigger");
    for (_, name, ..) in triggers() {
        conn.execute_batch(&format!("DROP TRIGGER {}", quoted(name)))?;
    }
    let mut changed = 0;
    for table in &tables {
        let mut moved = Vec::new();
        let mut read = conn.prepare(&table.read)?;
        let mut rows = read.query([])?;
        while let Some(row) = rows.next()? {
            in_time()?;
            match table.change(row)? {
                Some(change) if table.in_place => {
                    table.apply(&conn, change)?;
                    changed += 1;
                }
                Some(change) => moved.push(change),
                None => {}
            }
        }
        drop(rows);
        for change in moved {
            in_time()?;
            table.apply(&conn, change)?;
            changed += 1;
        }
    }
    for (_, _, sql, _) in triggers() {
        conn.execute_batch(sql)?;
    }
    conn.execute_batch("COMMIT")?;
    Ok(changed)
}

/// Beside each database PHP uses: whether its text is text or was left packed, and of which file and
/// which version of its schema that was said. A database put back from a backup is another file, or
/// has had its schema version raised by SQLite, so one from before the conversion is converted again.
fn mark_file(path: &Path) -> PathBuf {
    PathBuf::from(format!("{}.softn_text", path.display()))
}

fn file_id(path: &Path) -> Option<String> {
    let about = fs::metadata(path).ok()?;
    #[cfg(unix)]
    return Some(std::os::unix::fs::MetadataExt::ino(&about).to_string());
    #[cfg(not(unix))]
    return Some(about.created().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos().to_string());
}

/// Whether the mark says the database was left packed; `None` where no mark is for it as it is.
pub fn read_text_mark(path: &Path, schema: i64) -> Option<bool> {
    let mark: Value = serde_json::from_slice(&fs::read(mark_file(path)).ok()?).ok()?;
    (mark["schema"] == schema && mark["file"] == file_id(path)?.as_str()).then(|| mark["text"] == "packed")
}

/// Without it the database is looked through again when it is next opened, and found as this left it.
pub fn write_text_mark(path: &Path, schema: i64, packed: bool) {
    if let Some(file) = file_id(path) {
        let mark = json!({ "file": file, "schema": schema, "text": if packed { "packed" } else { "utf-8" } });
        let _ = fs::write(mark_file(path), mark.to_string());
    }
}

pub fn schema_number(conn: &Connection) -> rusqlite::Result<i64> {
    conn.query_row("PRAGMA schema_version", [], |row| row.get(0))
}

/// What is known of a database's text: whether it was left packed, and for which version of its
/// schema that was written down (`None`: it was not).
#[derive(Clone, Copy)]
pub struct TextState {
    pub packed: bool,
    pub schema: Option<i64>,
}

/// Has PHP's text in this database be text ([`convert_packed_text`]), once.
pub fn settle_text(path: &Path, limit: Duration) -> Result<TextState, String> {
    let number = || {
        let conn = Connection::open(path)?;
        conn.busy_timeout(Duration::from_secs(5))?;
        schema_number(&conn)
    };
    let schema = number().map_err(|e| e.to_string())?;
    if let Some(packed) = read_text_mark(path, schema) {
        return Ok(TextState { packed, schema: Some(schema) });
    }
    let packed = match convert_packed_text(path, limit) {
        Ok(_) => false,
        Err(NotConverted::Failed(e)) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::DatabaseBusy) => {
            return Err(e.to_string());
        }
        Err(e) => {
            tracing::warn!(
                "The accented letters PHP saved in {:?} stay as an older version wrote them: {e}",
                path.file_name().unwrap_or_default()
            );
            // No room, or a disk that fails, may be over the next time.
            if matches!(e, NotConverted::Failed(_)) {
                return Ok(TextState { packed: true, schema: None });
            }
            true
        }
    };
    let schema = number().map_err(|e| e.to_string())?;
    write_text_mark(path, schema, packed);
    Ok(TextState { packed, schema: Some(schema) })
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "Zoë O’Brien — 日本";

    fn scratch(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("softn-php-text-{label}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn rows(path: &Path, sql: &str) -> Vec<String> {
        let conn = Connection::open(path).unwrap();
        let mut stmt = conn.prepare(sql).unwrap();
        let found = stmt.query_map([], |row| row.get::<_, String>(0)).unwrap();
        found.collect::<rusqlite::Result<_>>().unwrap()
    }

    /// The same expectations as the browser's container (`php-text.test.ts`) and the PHP host have.
    #[test]
    fn statements_from_php_are_text_around_a_value_that_is_none() {
        let sql = format!("{}'\u{ff}''')", php_text("INSERT INTO \"é\" /* l’été */ VALUES ('à', "));
        assert_eq!(sql_from_php(&sql), "INSERT INTO \"é\" /* l’été */ VALUES ('à', x'ff27')");
        assert_eq!(sql_from_php(&php_text("SELECT 'é' -- ’\n")), "SELECT 'é' -- ’\n");
        let plain = r#"[1.0, 9007199254740993, "a\"b", null, true]"#;
        assert_eq!(params_from_php(plain), plain);
        assert_eq!(
            params_from_php(&format!("[9007199254740993,{}]", json!(php_text("é")))),
            "[9007199254740993,\"é\"]"
        );
        assert_eq!(params_from_php(&format!("{{{}: \"\\u00ff\"}}", json!(php_text(":é")))), "{\":é\":{\"hex\":\"ff\"}}");
    }

    #[test]
    fn a_database_an_older_softn_saved_is_put_right_once() {
        let dir = scratch("once");
        let path = dir.join("app.db");
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(&format!(
            "CREATE TABLE people (id INTEGER PRIMARY KEY, -- {}\n name TEXT UNIQUE, note TEXT, photo BLOB);
             CREATE TABLE words (word TEXT PRIMARY KEY, n) WITHOUT ROWID;
             CREATE TABLE log (what TEXT);
             CREATE TRIGGER changed AFTER UPDATE ON people BEGIN INSERT INTO log VALUES ('changed'); END;",
            php_text("l’été")
        ))
        .unwrap();
        let bytes = "\u{0}\u{ff}\u{e2}";
        conn.execute("INSERT INTO people (name, note, photo) VALUES (?, 'plain', ?)", [php_text(NAME), bytes.into()]).unwrap();
        // Stored by a seed, which was right.
        conn.execute("INSERT INTO people (name, note) VALUES ('Café', 'naïve’')", []).unwrap();
        conn.execute("INSERT INTO people (name, note, photo) VALUES ('ascii', ?, ?)", [bytes.into(), php_text("é")]).unwrap();
        conn.execute("INSERT INTO words VALUES (?, 1), ('plain', 2)", [php_text("été")]).unwrap();
        drop(conn);

        let state = settle_text(&path, Duration::from_secs(10)).unwrap();
        assert!(!state.packed);
        assert_eq!(rows(&path, "SELECT name || '|' || note FROM people WHERE id < 3"), [format!("{NAME}|plain"), "Café|naïve’".into()]);
        assert_eq!(rows(&path, "SELECT typeof(photo) || hex(photo) FROM people WHERE id = 1"), ["blob00FFE2"]);
        assert_eq!(rows(&path, "SELECT hex(note) || photo FROM people WHERE id = 3"), ["00FFE2é"]);
        assert_eq!(rows(&path, "SELECT word FROM words ORDER BY n"), ["été", "plain"]);
        // The app's trigger is there still, and was not told of this.
        assert_eq!(rows(&path, "SELECT count(*) || '' FROM log"), ["0"]);
        assert_eq!(rows(&path, "SELECT name FROM sqlite_master WHERE type = 'trigger'"), ["changed"]);

        // "Ã©" is what somebody may write about such a fault: from now on it is what it says.
        Connection::open(&path).unwrap().execute("INSERT INTO log VALUES ('Ã©')", []).unwrap();
        settle_text(&path, Duration::from_secs(10)).unwrap();
        assert_eq!(rows(&path, "SELECT what FROM log"), ["Ã©"]);
        // And a text in a column of bytes stays one, however often the database is looked through.
        Connection::open(&path).unwrap().execute("DELETE FROM log", []).unwrap();
        assert_eq!(convert_packed_text(&path, Duration::from_secs(10)).unwrap(), 0);
        assert_eq!(rows(&path, "SELECT photo FROM people WHERE id = 3"), ["é"]);

        // One put back from before, into the same file as a restore does it, is converted again.
        let old = Connection::open_in_memory().unwrap();
        old.execute_batch(&format!("CREATE TABLE t (a); INSERT INTO t VALUES ('{}')", php_text("é"))).unwrap();
        let mut live = Connection::open(&path).unwrap();
        rusqlite::backup::Backup::new(&old, &mut live).unwrap().step(-1).unwrap();
        drop(live);
        settle_text(&path, Duration::from_secs(10)).unwrap();
        assert_eq!(rows(&path, "SELECT a FROM t"), ["é"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn one_that_cannot_be_put_right_is_left_and_read_as_it_is() {
        let packed = php_text("été");
        for (label, sql) in [
            ("unique", format!("CREATE TABLE t (a TEXT UNIQUE); INSERT INTO t VALUES ('{packed}'), ('été')")),
            ("default", format!("CREATE TABLE t (a TEXT DEFAULT '{packed}'); INSERT INTO t VALUES ('{packed}'), ('été')")),
        ] {
            let dir = scratch(label);
            let path = dir.join("app.db");
            Connection::open(&path).unwrap().execute_batch(&sql).unwrap();
            let state = settle_text(&path, Duration::from_secs(10)).unwrap();
            assert!(state.packed, "{label}");
            assert_eq!(rows(&path, "SELECT a FROM t"), [packed.clone(), "été".into()], "{label}");
            // Written down, so it is not gone through again for every request.
            assert_eq!(read_text_mark(&path, state.schema.unwrap()), Some(true), "{label}");
            // PHP's own and everybody else's both come to PHP as the bytes of "été".
            let answer = answer_for_php(json!({ "columns": ["a"], "rows": [[packed], ["été"], ["日"], ["\u{0}\u{ff}"]] }), true);
            assert_eq!(answer["rows"], json!([[packed], [packed], [php_text("日")], ["\u{0}\u{ff}"]]), "{label}");
            let _ = fs::remove_dir_all(dir);
        }
    }
}
