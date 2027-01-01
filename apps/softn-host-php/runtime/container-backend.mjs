/**
 * SoftN v2 Web Container multi-user backend runner for `apps/softn-host-php`.
 *
 * Executes embedded container backends (`php`, `javascript`, `typescript`, `python`, `rust`)
 * strictly inside ZIPP WebAssembly `safe-sandbox` engines — NEVER native OS PHP, Python,
 * or shell execution — backed by Node 24's built-in `node:sqlite` (`DatabaseSync`) in
 * multi-user WAL mode under `private/data/databases/`.
 */
import {DatabaseSync, constants as SQLITE_CONST} from 'node:sqlite';
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  lstatSync,
  statSync,
  realpathSync,
  existsSync,
  mkdirSync,
  chmodSync,
  copyFileSync,
  rmSync,
  renameSync,
  openSync,
  closeSync,
} from 'node:fs';
import {join, dirname, basename, relative, isAbsolute, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {SQL_LIMITS} from './sql.mjs';
import {answerForPhp, convertPackedText, isLasting, paramsFromPhp, phpBytes, phpStringText, phpText, readTextMark, sqlFromPhp, writeTextMark} from './php-text.mjs';

const MAX_VFS_FILES = 4000;
const MAX_VFS_TOTAL_BYTES = 64 * 1024 * 1024;
const INSTRUCTION_BUDGET = 200_000_000;
const BOOT_INSTRUCTION_BUDGET = 1_500_000_000;

const ZIPP_SQL_CAPABILITIES = [
  'app.sql.open',
  'app.sql.execute',
  'app.sql.query',
  'app.sql.seed_json',
  'app.sql.copy',
  'app.sql.remove',
  'app.sql.close',
];

const PRIVATE_STATIC_BLOCK =
  /(?:^|\/)(?:\.htaccess|\.htpasswd|\.env(?:\.[^/]*)?|cargo\.toml|cargo\.lock|composer\.json|composer\.lock|manifest\.json|permission\.json)$|\.(?:php|phtml|php5|php7|php8|pht|phps|phar|inc|tpl|rs|py|pem|key|secret|toml|db|db-wal|db-shm|db-journal|sqlite|sqlite-wal|sqlite-shm|sqlite-journal|sqlite3|sqlite3-wal|sqlite3-shm|sqlite3-journal|sql|ini|bak|log|sh|logic)$/i;

const JS_BACKEND_PRELUDE = `
(function () {
  function sqlCall(op, a, b, c) {
    var raw = __zippHostCall("app.sql." + op, String(a === undefined ? "" : a), String(b === undefined ? "" : b), String(c === undefined ? "" : c));
    return raw ? JSON.parse(raw) : null;
  }
  function openDb(url) {
    var r = sqlCall("open", url || "app.db", "1", "");
    if (r && r.error) throw new Error(r.error);
    var id = r.id;
    return {
      id: id,
      query: function (sql, params) {
        var res = sqlCall("query", id, sql, params !== undefined ? JSON.stringify(params) : "");
        if (res && res.error) throw new Error(res.error);
        var cols = res.columns || [];
        var rows = (res.rows || []).map(function (arr) {
          var obj = {};
          for (var i = 0; i < cols.length; i++) obj[cols[i]] = arr[i];
          return obj;
        });
        return { columns: cols, rows: rows, rawRows: res.rows || [] };
      },
      execute: function (sql, params) {
        var res = sqlCall("execute", id, sql, params !== undefined ? JSON.stringify(params) : "");
        if (res && res.error) throw new Error(res.error);
        return res;
      },
      all: function (sql, params) {
        return this.query(sql, params).rows;
      },
      first: function (sql, params) {
        var rows = this.query(sql, params).rows;
        return rows.length > 0 ? rows[0] : null;
      },
      get: function (sql, params) {
        return this.first(sql, params);
      },
      run: function (sql, params) {
        return this.execute(sql, params);
      },
      seedJson: function (seed) {
        var payload = typeof seed === "string" ? seed : JSON.stringify(seed);
        var res = sqlCall("seed_json", id, payload, "");
        if (res && res.error) throw new Error(res.error);
        return res;
      },
      close: function () {
        return sqlCall("close", id, "", "");
      }
    };
  }
  globalThis.sqlite = { open: openDb };
})();
function __softnBackendDispatch(reqJson) {
  var req = JSON.parse(reqJson);
  var fn = typeof globalThis.handleRequest === "function"
    ? globalThis.handleRequest
    : (typeof globalThis.fetch === "function" ? globalThis.fetch : null);
  if (!fn) {
    return JSON.stringify({
      status: 500,
      headers: [["Content-Type", "text/plain; charset=utf-8"]],
      body: "JS/TS backend did not define handleRequest(req) or fetch(req)"
    });
  }
  var res = fn(req);
  if (res && typeof res.then === "function") {
    throw new Error("Async promise return from JS backend requires synchronous resolution");
  }
  if (typeof res === "string") {
    return JSON.stringify({ status: 200, headers: [["Content-Type", "text/html; charset=utf-8"]], body: res });
  }
  if (res && typeof res === "object") {
    var status = typeof res.status === "number" ? res.status : 200;
    var headers = [];
    if (Array.isArray(res.headers)) {
      headers = res.headers;
    } else if (res.headers && typeof res.headers === "object") {
      var ks = Object.keys(res.headers);
      for (var i = 0; i < ks.length; i++) headers.push([ks[i], String(res.headers[ks[i]])]);
    }
    var body = "";
    if (typeof res.body === "string") {
      body = res.body;
    } else if (res.json !== undefined) {
      body = JSON.stringify(res.json);
      if (!headers.some(function (h) { return String(h[0]).toLowerCase() === "content-type"; })) {
        headers.push(["Content-Type", "application/json; charset=utf-8"]);
      }
    } else if (res.body !== undefined && res.body !== null) {
      body = JSON.stringify(res.body);
    }
    return JSON.stringify({ status: status, headers: headers, body: body });
  }
  return JSON.stringify({ status: 200, headers: [["Content-Type", "text/plain"]], body: "" });
}
globalThis.__softnBackendDispatch = __softnBackendDispatch;
`;

const PYTHON_BACKEND_PRELUDE = `
import json as _softn_json

class _SoftnSqlYield(BaseException):
    def __init__(self, op, a, b, c):
        self.op = op
        self.a = a
        self.b = b
        self.c = c

_softn_sql_cache = []
_softn_sql_idx = 0

def _softn_sql_call(op, a="", b="", c=""):
    global _softn_sql_idx
    idx = _softn_sql_idx
    if idx < len(_softn_sql_cache):
        _softn_sql_idx = idx + 1
        res = _softn_sql_cache[idx]
        if isinstance(res, dict) and "__sql_err" in res:
            raise RuntimeError(str(res["__sql_err"]))
        return res
    raise _SoftnSqlYield(op, str(a), str(b), str(c))

class _SoftnSqliteConn:
    def __init__(self, db_id):
        self.id = db_id
    def query(self, sql, params=None):
        p = _softn_json.dumps(params) if params is not None else ""
        res = _softn_sql_call("query", self.id, sql, p)
        if isinstance(res, dict) and res.get("error"):
            raise RuntimeError(str(res["error"]))
        cols = res.get("columns") or []
        raw_rows = res.get("rows") or []
        rows = []
        for arr in raw_rows:
            row = {}
            for i in range(len(cols)):
                row[cols[i]] = arr[i] if i < len(arr) else None
            rows.append(row)
        return {"columns": cols, "rows": rows, "rawRows": raw_rows}
    def all(self, sql, params=None):
        return self.query(sql, params)["rows"]
    def first(self, sql, params=None):
        rows = self.query(sql, params)["rows"]
        return rows[0] if len(rows) > 0 else None
    def get(self, sql, params=None):
        return self.first(sql, params)
    def execute(self, sql, params=None):
        p = _softn_json.dumps(params) if params is not None else ""
        res = _softn_sql_call("execute", self.id, sql, p)
        if isinstance(res, dict) and res.get("error"):
            raise RuntimeError(str(res["error"]))
        return res
    def run(self, sql, params=None):
        return self.execute(sql, params)
    def seed_json(self, seed):
        payload = seed if isinstance(seed, str) else _softn_json.dumps(seed)
        res = _softn_sql_call("seed_json", self.id, payload, "")
        if isinstance(res, dict) and res.get("error"):
            raise RuntimeError(str(res["error"]))
        return res
    def close(self):
        return _softn_sql_call("close", self.id, "", "")

class _SoftnSqliteModule:
    def open(self, url="app.db"):
        r = _softn_sql_call("open", url or "app.db", "1", "")
        if isinstance(r, dict) and r.get("error"):
            raise RuntimeError(str(r["error"]))
        return _SoftnSqliteConn(r["id"])

sqlite = _SoftnSqliteModule()

def __softn_backend_dispatch(req_json, sql_cache_json="[]"):
    global _softn_sql_cache, _softn_sql_idx
    _softn_sql_cache = _softn_json.loads(sql_cache_json) if sql_cache_json else []
    _softn_sql_idx = 0
    req = _softn_json.loads(req_json)
    fn = globals().get("handle_request") or globals().get("handleRequest")
    if fn is None or not callable(fn):
        return _softn_json.dumps({
            "status": 500,
            "headers": [["Content-Type", "text/plain; charset=utf-8"]],
            "body": "Python backend did not define handle_request(req)"
        })
    try:
        res = fn(req)
    except _SoftnSqlYield as y:
        return _softn_json.dumps({"__softn_sql_need": [y.op, y.a, y.b, y.c]})
    if isinstance(res, str):
        return _softn_json.dumps({"status": 200, "headers": [["Content-Type", "text/html; charset=utf-8"]], "body": res})
    if isinstance(res, dict):
        status = int(res.get("status", 200))
        raw_headers = res.get("headers", [])
        if isinstance(raw_headers, dict):
            headers = [[str(k), str(v)] for k, v in raw_headers.items()]
        else:
            headers = [[str(h[0]), str(h[1])] for h in raw_headers]
        if "json" in res and res["json"] is not None:
            body = _softn_json.dumps(res["json"])
            if not any(h[0].lower() == "content-type" for h in headers):
                headers.append(["Content-Type", "application/json; charset=utf-8"])
        else:
            body = res.get("body", "")
            if not isinstance(body, str):
                body = _softn_json.dumps(body)
        return _softn_json.dumps({"status": status, "headers": headers, "body": body})
    return _softn_json.dumps({"status": 200, "headers": [["Content-Type", "text/plain"]], "body": ""})
`;

export function isContainerBackendManifest(manifest) {
  return Boolean(
    manifest &&
      typeof manifest === 'object' &&
      !Array.isArray(manifest) &&
      manifest.backend &&
      typeof manifest.backend === 'object' &&
      !Array.isArray(manifest.backend) &&
      typeof manifest.backend.runtime === 'string' &&
      manifest.backend.runtime.trim() !== '' &&
      typeof manifest.backend.entry === 'string' &&
      manifest.backend.entry.trim() !== ''
  );
}

function normalizeVfsKey(raw) {
  const parts = [];
  for (const seg of String(raw ?? '').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function contained(parent, child) {
  const rel = relative(parent, child);
  return rel !== '' && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'));
}

function normalizeDbKey(rawUrl) {
  let clean = String(rawUrl ?? '').trim();
  const qIdx = clean.indexOf('?');
  if (qIdx >= 0) clean = clean.slice(0, qIdx);
  clean = clean.replace(/^sqlite:\/\//i, '').replace(/^sqlite:/i, '').replace(/^file:/i, '');
  if (!clean || clean === ':memory:' || clean.toLowerCase() === 'memory') {
    return {key: ':memory:', inMemory: true};
  }
  clean = clean.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
  const segs = clean.split('/').filter(s => s && s !== '.' && s !== '..');
  if (!segs.length) return {key: ':memory:', inMemory: true};
  return {key: segs.join('/'), inMemory: false};
}

/** What SQLite and this host keep beside a database: never a database of the app's own. */
const DB_SIDECAR_RE = /(?:-wal|-shm|-journal|\.softn_seeded|\.softn_new|\.softn_text)$/i;
const WINDOWS_RESERVED_DB_STEM_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

function safeDbFilename(key) {
  const raw = String(key ?? '');
  if (!raw || raw.startsWith('.') || /[\s.]$/.test(raw)) {
    throw new Error('Invalid database name');
  }
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..') || cleaned.startsWith('.') || cleaned.endsWith('.')) {
    throw new Error('Invalid database name');
  }
  const stem = cleaned.split('.')[0];
  if (WINDOWS_RESERVED_DB_STEM_RE.test(stem)) {
    throw new Error('Invalid database name');
  }
  return cleaned;
}

function classifySqlError(err) {
  const msg = String(err?.message ?? err ?? 'SQL error');
  const lower = msg.toLowerCase();
  const unique = lower.includes('unique constraint failed') || lower.includes('primary key constraint failed');
  const constraint =
    unique ||
    lower.includes('not null constraint failed') ||
    lower.includes('foreign key constraint failed') ||
    lower.includes('check constraint failed');
  const code = unique ? 2067 : constraint ? 19 : Number(err?.errcode) || 1;
  return {error: msg, code, unique};
}

function toSqlValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return v;
  if (typeof v === 'object' && typeof v.hex === 'string' && v.hex.length % 2 === 0 && /^[0-9a-fA-F]*$/.test(v.hex)) {
    return Buffer.from(v.hex, 'hex');
  }
  return JSON.stringify(v);
}

function fromSqlValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : v.toString();
  }
  if (v instanceof Uint8Array) {
    if (v.byteLength > Math.floor(MAX_SQL_RESULT_BYTES / 2)) {
      throw new Error(`SQL blob value exceeded result byte limit (${MAX_SQL_RESULT_BYTES})`);
    }
    return {hex: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex')};
  }
  return v;
}

function sanitizeIdent(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`Invalid SQL identifier in seedJson: ${String(name)}`);
  }
  return `"${name}"`;
}

const MAX_SEED_TABLES = 64;
const MAX_SEED_COLUMNS = 128;
const MAX_SEED_ROWS = 50_000;

function applySeedJson(db, payload) {
  if (typeof payload === 'string' && Buffer.byteLength(payload, 'utf8') > MAX_SQL_RESULT_BYTES * 2) {
    throw new Error('seedJson payload exceeds size limit');
  }
  const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const tables = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed.tables && typeof parsed.tables === 'object' && !Array.isArray(parsed.tables) ? parsed.tables : parsed)
    : null;
  if (!tables) return {tablesCreated: 0, tablesSeeded: 0, rowsInserted: 0, statementsExecuted: 0};
  let tablesCreated = 0;
  let tablesSeeded = 0;
  let rowsInserted = 0;
  let statementsExecuted = 0;
  // A savepoint, not BEGIN: a database is seeded inside a transaction of the host's (`seed`).
  db.exec('SAVEPOINT softn_seed_json');
  try {
    for (const [tableName, rows] of Object.entries(tables)) {
      if (!Array.isArray(rows) || rows.length === 0) continue;
      if (tablesCreated >= MAX_SEED_TABLES) {
        throw new Error(`seedJson exceeds maximum table limit (${MAX_SEED_TABLES})`);
      }
      if (tableName.startsWith('_')) {
        throw new Error(`seedJson cannot create host-reserved table: ${tableName}`);
      }
      const quotedTable = sanitizeIdent(tableName);
      const colSet = new Set();
      for (const row of rows) {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
          for (const k of Object.keys(row)) {
            if (!colSet.has(k)) {
              if (colSet.size >= MAX_SEED_COLUMNS) {
                throw new Error(`seedJson table "${tableName}" exceeds column limit (${MAX_SEED_COLUMNS})`);
              }
              colSet.add(k);
            }
          }
        }
      }
      const cols = [...colSet];
      if (!cols.length) continue;
      const defs = cols.map(c => `${sanitizeIdent(c)} TEXT`).join(', ');
      db.exec(`CREATE TABLE IF NOT EXISTS ${quotedTable} (${defs})`);
      tablesCreated++;
      statementsExecuted++;
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT OR IGNORE INTO ${quotedTable} (${cols.map(sanitizeIdent).join(', ')}) VALUES (${placeholders})`);
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        if (rowsInserted >= MAX_SEED_ROWS) {
          throw new Error(`seedJson exceeds maximum row limit (${MAX_SEED_ROWS})`);
        }
        stmt.run(...cols.map(c => toSqlValue(row[c])));
        rowsInserted++;
        statementsExecuted++;
      }
      tablesSeeded++;
    }
    db.exec('RELEASE softn_seed_json');
  } catch (err) {
    try { db.exec('ROLLBACK TO softn_seed_json; RELEASE softn_seed_json'); } catch {}
    throw err;
  }
  return {tablesCreated, tablesSeeded, rowsInserted, statementsExecuted};
}

function parseSqlParams(paramsJson) {
  if (!paramsJson || !String(paramsJson).trim()) return {kind: 'none'};
  const parsed = JSON.parse(String(paramsJson));
  if (Array.isArray(parsed)) {
    return {kind: 'array', values: parsed.map(toSqlValue)};
  }
  if (parsed && typeof parsed === 'object') {
    const out = Object.create(null);
    for (const [k, v] of Object.entries(parsed)) {
      const cleanKey = k.startsWith(':') || k.startsWith('$') || k.startsWith('@') ? k : ':' + k;
      out[cleanKey] = toSqlValue(v);
    }
    return {kind: 'object', values: out};
  }
  return {kind: 'none'};
}

/**
 * Whether anything follows the first statement of `sql`. SQLite says where that one ends: a trigger's
 * body has statements of its own, and a quote or a semicolon can stand where a scan of the text does
 * not look for one.
 */
function hasMoreStatements(db, sql) {
  const text = String(sql ?? '');
  if (!/;\s*\S/.test(text)) return false;
  let first;
  try {
    first = db.prepare(text).sourceSQL;
  } catch (err) {
    // Nothing before the first semicolon: `exec` goes past it.
    if (err?.code === 'ERR_INVALID_STATE') return true;
    throw err;
  }
  return /[^\s;]/.test(stripSqlCommentsPreservingQuotes(text.slice(first.length)));
}

/** Whether a statement of this batch opens or ends a transaction or savepoint. A trigger's `END` does not. */
function hasTransactionControl(uncommented) {
  const words = /\btrigger\b/i.test(uncommented) ? 'savepoint|release|commit|rollback|begin' : 'savepoint|release|commit|rollback|begin|end';
  return new RegExp(`(?:^|;)\\s*(?:${words})\\b`, 'i').test(uncommented);
}

/** What the last write of this connection changed, for PDO's rowCount() and lastInsertId(). */
function lastWrite(db) {
  return asHost(db, () => {
    const stmt = db.prepare('SELECT changes() AS changes, last_insert_rowid() AS id, total_changes() AS total');
    stmt.setReadBigInts(true);
    const row = stmt.get();
    return {changes: Number(row.changes), id: Number(row.id), total: Number(row.total)};
  });
}

const MAX_SQL_RESULT_ROWS = 10_000;
const MAX_SQL_RESULT_BYTES = 8 * 1024 * 1024;
const CONTAINER_SQL_LIMITS = Object.freeze({
  ...SQL_LIMITS,
  length: MAX_SQL_RESULT_BYTES,
  sqlLength: 512 * 1024,
  column: 256,
  exprDepth: 128,
  compoundSelect: 50,
});
const MAX_OVERLAY_BYTES = 16 * 1024 * 1024;
const MAX_OVERLAY_ENTRIES = 4096;
const MAX_CONTAINER_DATABASES = 8;
const MAX_OPEN_DB_HANDLES = 32;
const MAX_MEMORY_DB_HANDLES = 4;
const MAX_PYTHON_SQL_CACHE_BYTES = 8 * 1024 * 1024;
const SAFE_PRAGMA_NAMES = new Set([
  'table_info', 'table_xinfo', 'index_list', 'index_info', 'foreign_key_list',
  'foreign_keys', 'user_version', 'application_id', 'schema_version',
  'busy_timeout', 'encoding', 'integrity_check', 'quick_check',
  'page_count', 'page_size', 'freelist_count',
]);
const SCHEMA_INTROSPECTION_PRAGMAS = new Set([
  'table_info', 'table_xinfo', 'index_list', 'index_info', 'foreign_key_list',
]);
const WRITABLE_SAFE_PRAGMAS = new Set(['foreign_keys', 'user_version', 'application_id']);

function isHostReservedTable(name) {
  return typeof name === 'string' && name.startsWith('_');
}

function containerSqlAuthorizer(action, a, b, database, state) {
  const C = SQLITE_CONST;
  // The host's own statements (`asHost`), as on its migration ledger, which no app may touch.
  if (state && state.host) return C.SQLITE_OK;
  if (state && state.inHostSavepoint && (action === C.SQLITE_TRANSACTION || action === C.SQLITE_SAVEPOINT)) {
    return C.SQLITE_DENY;
  }
  if (action === C.SQLITE_ATTACH || action === C.SQLITE_DETACH) return C.SQLITE_DENY;
  if (action === C.SQLITE_CREATE_VTABLE || action === C.SQLITE_DROP_VTABLE) return C.SQLITE_DENY;
  if (action === C.SQLITE_ALTER_TABLE) {
    return (a === 'main' || a === 'temp') && !isHostReservedTable(b) ? C.SQLITE_OK : C.SQLITE_DENY;
  }
  if (database && database !== 'main' && database !== 'temp') return C.SQLITE_DENY;
  switch (action) {
    case C.SQLITE_SELECT:
    case C.SQLITE_RECURSIVE:
    case C.SQLITE_TRANSACTION:
    case C.SQLITE_SAVEPOINT:
    case C.SQLITE_REINDEX:
      return C.SQLITE_OK;
    case C.SQLITE_ANALYZE:
      return isHostReservedTable(a) ? C.SQLITE_DENY : C.SQLITE_OK;
    case C.SQLITE_PRAGMA: {
      const pName = typeof a === 'string' ? a.toLowerCase() : '';
      if (!SAFE_PRAGMA_NAMES.has(pName)) return C.SQLITE_DENY;
      if (b !== null && b !== undefined) {
        if (SCHEMA_INTROSPECTION_PRAGMAS.has(pName)) {
          const target = typeof b === 'string' ? b : '';
          if (isHostReservedTable(target) || target.toLowerCase().startsWith('sqlite_')) return C.SQLITE_DENY;
          return C.SQLITE_OK;
        }
        if (!WRITABLE_SAFE_PRAGMAS.has(pName)) return C.SQLITE_DENY;
      }
      return C.SQLITE_OK;
    }
    case C.SQLITE_FUNCTION: {
      const fnName = typeof b === 'string' ? b.toLowerCase() : '';
      if (fnName === 'load_extension' || fnName === 'fts3_tokenizer') return C.SQLITE_DENY;
      return C.SQLITE_OK;
    }
    case C.SQLITE_READ:
    case C.SQLITE_INSERT:
    case C.SQLITE_UPDATE:
    case C.SQLITE_DELETE:
    case C.SQLITE_CREATE_TABLE:
    case C.SQLITE_DROP_TABLE:
    case C.SQLITE_CREATE_TEMP_TABLE:
    case C.SQLITE_DROP_TEMP_TABLE:
    case C.SQLITE_CREATE_VIEW:
    case C.SQLITE_DROP_VIEW:
    case C.SQLITE_CREATE_TEMP_VIEW:
    case C.SQLITE_DROP_TEMP_VIEW:
      return !isHostReservedTable(a) ? C.SQLITE_OK : C.SQLITE_DENY;
    case C.SQLITE_CREATE_INDEX:
    case C.SQLITE_DROP_INDEX:
    case C.SQLITE_CREATE_TEMP_INDEX:
    case C.SQLITE_DROP_TEMP_INDEX:
    case C.SQLITE_CREATE_TRIGGER:
    case C.SQLITE_DROP_TRIGGER:
    case C.SQLITE_CREATE_TEMP_TRIGGER:
    case C.SQLITE_DROP_TEMP_TRIGGER:
      return !isHostReservedTable(a) && !isHostReservedTable(b) ? C.SQLITE_OK : C.SQLITE_DENY;
    default:
      return C.SQLITE_DENY;
  }
}

function isProtectedRustSourcePath(key, relEntry) {
  const norm = normalizeVfsKey(key).toLowerCase();
  if (!norm) return true;
  if (relEntry && norm === normalizeVfsKey(relEntry).toLowerCase()) return true;
  const base = norm.includes('/') ? norm.slice(norm.lastIndexOf('/') + 1) : norm;
  if (
    base === 'cargo.toml' ||
    base === 'cargo.lock' ||
    base === 'manifest.json' ||
    base === 'permission.json' ||
    base === '.htaccess' ||
    base === '.htpasswd' ||
    base === '.env' ||
    base.startsWith('.env.') ||
    base === 'seed.json'
  ) {
    return true;
  }
  return /\.(?:rs|ini|sql|db|db-wal|db-shm|db-journal|sqlite|sqlite-wal|sqlite-shm|sqlite-journal|sqlite3|sqlite3-wal|sqlite3-shm|sqlite3-journal|sh|bak)$/i.test(base);
}

function isProtectedPhpOverlayPath(key, backendEntry) {
  const norm = normalizeVfsKey(key).toLowerCase();
  if (!norm) return true;
  if (backendEntry && norm === normalizeVfsKey(backendEntry).toLowerCase()) return true;
  const base = norm.includes('/') ? norm.slice(norm.lastIndexOf('/') + 1) : norm;
  if (
    base === '.htaccess' ||
    base === '.htpasswd' ||
    base === '.env' ||
    base.startsWith('.env.') ||
    base === 'manifest.json' ||
    base === 'permission.json' ||
    base === 'seed.json'
  ) {
    return true;
  }
  return /\.(?:php|phtml|php5|php7|php8|pht|phps|inc|phar|tpl|sql|ini|db|db-wal|db-shm|db-journal|sqlite|sqlite-wal|sqlite-shm|sqlite-journal|sqlite3|sqlite3-wal|sqlite3-shm|sqlite3-journal)$/i.test(base);
}

function sanitizeOverlayObj(rawJson, isProtected) {
  const empty = {writes: Object.create(null), deleted: [], dirs: []};
  if (!rawJson || typeof rawJson !== 'string') return empty;
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const writes = Object.create(null);
    if (parsed.writes && typeof parsed.writes === 'object' && !Array.isArray(parsed.writes)) {
      for (const [k, v] of Object.entries(parsed.writes)) {
        if (typeof v !== 'string') continue;
        const norm = normalizeVfsKey(k);
        if (!norm || isProtected(norm)) continue;
        writes[norm] = v;
      }
    }
    const deletedSet = new Set();
    if (Array.isArray(parsed.deleted)) {
      for (const d of parsed.deleted) {
        if (typeof d !== 'string') continue;
        const norm = normalizeVfsKey(d);
        if (norm && !isProtected(norm)) deletedSet.add(norm);
      }
    }
    const dirsSet = new Set();
    if (Array.isArray(parsed.dirs)) {
      for (const d of parsed.dirs) {
        if (typeof d !== 'string') continue;
        const norm = normalizeVfsKey(d);
        if (norm && !isProtected(norm)) dirsSet.add(norm);
      }
    }
    return {writes, deleted: [...deletedSet], dirs: [...dirsSet]};
  } catch {
    return empty;
  }
}

function sanitizePhpOverlayJson(rawJson, backendEntry) {
  const obj = sanitizeOverlayObj(rawJson, k => isProtectedPhpOverlayPath(k, backendEntry));
  if (Object.keys(obj.writes).length === 0 && obj.deleted.length === 0 && obj.dirs.length === 0) return '';
  return JSON.stringify(obj);
}

function sanitizeRustOverlayJson(rawJson, relEntry) {
  const obj = sanitizeOverlayObj(rawJson, k => isProtectedRustSourcePath(k, relEntry));
  if (Object.keys(obj.writes).length === 0 && obj.deleted.length === 0 && obj.dirs.length === 0) return '';
  return JSON.stringify(obj);
}

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function isLockOwnerDead(lockPath) {
  try {
    const raw = readFileSync(lockPath, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
    try {
      process.kill(pid, 0);
      return false;
    } catch (err) {
      return err && err.code === 'ESRCH';
    }
  } catch {
    return false;
  }
}

function withOverlayLock(lockPath, fn) {
  const deadline = Date.now() + 5000;
  let fd = -1;
  while (fd < 0) {
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      try { writeFileSync(fd, String(process.pid)); } catch {}
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = statSync(lockPath);
        if (Date.now() - st.mtimeMs > 25_000 || (Date.now() - st.mtimeMs > 250 && isLockOwnerDead(lockPath))) {
          // Atomically rename stale/orphaned lock before removing so concurrent waiters cannot unlink a newly acquired lock.
          const stalePath = `${lockPath}.stale.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
          try {
            renameSync(lockPath, stalePath);
            rmSync(stalePath, {force: true});
          } catch {}
          continue;
        }
      } catch {}
      if (Date.now() >= deadline) {
        throw new Error('Timed out acquiring overlay lock');
      }
      Atomics.wait(SLEEP_ARRAY, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch {}
    try { rmSync(lockPath, {force: true}); } catch {}
  }
}

/**
 * What a store of written files comes to: its files and empty folders, and the bytes they take. The
 * engine also lists the folder a file was written in, which is there because the file is.
 */
function overlaySize({writes, dirs}, inBundle) {
  const implied = dirs.length > 0 ? pathsOf(Object.keys(writes)) : inBundle;
  let entries = 0;
  let bytes = 0;
  for (const key in writes) {
    entries += 1;
    bytes += Buffer.byteLength(key, 'utf8') + writes[key].length + 6;
  }
  for (const dir of dirs) {
    if (implied.has(dir) || inBundle.has(dir)) continue;
    entries += 1;
    bytes += Buffer.byteLength(dir, 'utf8') + 3;
  }
  return {entries, bytes};
}

/** These files and every folder they are in. */
function pathsOf(files) {
  const paths = new Set();
  for (const name of files) {
    for (let path = normalizeVfsKey(name); path && !paths.has(path); path = path.slice(0, Math.max(0, path.lastIndexOf('/')))) paths.add(path);
  }
  return paths;
}

/**
 * Save what a request changed in the app's files onto the stored ones, which other requests may have
 * changed since. `initialJson` is what the engine's export is measured from: the overlay it was given,
 * or '' when the export holds only what the request itself changed.
 *
 * Throws, with the store as it was, when the changes cannot be kept: past a limit, or no disk to write.
 * A stored file is never dropped to make room. A store already at or past a limit can still be written
 * over and deleted from: only a request that makes it grow past one is refused.
 */
function mergeAndPersistOverlay(overlayPath, initialJson, exportedJson, isProtected, bundleFiles) {
  const nextSanitized = sanitizeOverlayObj(exportedJson, isProtected);
  const nextStr =
    Object.keys(nextSanitized.writes).length === 0 &&
    nextSanitized.deleted.length === 0 &&
    nextSanitized.dirs.length === 0
      ? ''
      : JSON.stringify(nextSanitized);
  if (nextStr === initialJson) return;
  const initObj = sanitizeOverlayObj(initialJson, isProtected);
  withOverlayLock(`${overlayPath}.lock`, () => {
    const rawCurrent =
      existsSync(overlayPath) && !lstatSync(overlayPath).isSymbolicLink()
        ? readFileSync(overlayPath, 'utf8')
        : '';
    const merged = sanitizeOverlayObj(rawCurrent, isProtected);
    const inBundle = pathsOf(bundleFiles);
    const before = overlaySize(merged, inBundle);
    const delSet = new Set(merged.deleted);
    const dirSet = new Set(merged.dirs);
    const initDel = new Set(initObj.deleted);
    const initDirs = new Set(initObj.dirs);
    const nextDel = new Set(nextSanitized.deleted);
    const nextDirs = new Set(nextSanitized.dirs);

    for (const [k, v] of Object.entries(nextSanitized.writes)) {
      if (initObj.writes[k] !== v) {
        merged.writes[k] = v;
        delSet.delete(k);
      }
    }
    for (const k of Object.keys(initObj.writes)) {
      if (!(k in nextSanitized.writes)) {
        delete merged.writes[k];
      }
    }
    for (const d of nextDel) {
      if (!initDel.has(d)) {
        delSet.add(d);
        dirSet.delete(d);
        delete merged.writes[d];
      }
    }
    for (const d of initDel) {
      if (!nextDel.has(d) && !(d in nextSanitized.writes)) {
        delSet.delete(d);
      }
    }
    for (const d of nextDirs) {
      if (!initDirs.has(d)) dirSet.add(d);
    }
    for (const d of initDirs) {
      if (!nextDirs.has(d)) dirSet.delete(d);
    }

    // Only a file of the bundle has to be remembered as deleted. The engine also lists files the app
    // made itself, and an app that writes and deletes temporary files would have filled the store.
    const finalObj = {writes: merged.writes, deleted: [...delSet].filter(d => inBundle.has(d)), dirs: [...dirSet]};
    if (Object.keys(finalObj.writes).length === 0 && finalObj.deleted.length === 0 && finalObj.dirs.length === 0) {
      rmSync(overlayPath, {force: true});
      return;
    }
    const after = overlaySize(finalObj, inBundle);
    if (after.entries > MAX_OVERLAY_ENTRIES && after.entries > before.entries) {
      throw new Error(`the app's files would be ${after.entries}, more than the ${MAX_OVERLAY_ENTRIES} kept`);
    }
    if (after.bytes > MAX_OVERLAY_BYTES && after.bytes > before.bytes) {
      throw new Error(`the app's files would take ${after.bytes} bytes, more than the ${MAX_OVERLAY_BYTES} kept`);
    }
    atomicWriteJson(overlayPath, JSON.stringify(finalObj));
  });
}

/**
 * The answer to a request whose files could not be kept, in place of the app's own: the app was told
 * they were written, and what it answers would say so.
 */
function filesNotKept(err, method) {
  const reason = String(err?.code ?? err?.message ?? err).replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 300);
  try { process.stderr.write(`softn: container files not saved: ${reason}\n`); } catch {}
  return {
    status: 500,
    headers: [['Content-Type', 'application/json; charset=utf-8']],
    bodyBase64: method === 'HEAD' ? '' : Buffer.from(JSON.stringify({error: 'The files this request wrote could not be saved.', code: 'files_not_saved'}), 'utf8').toString('base64'),
  };
}

function clampContainerStatus(raw) {
  return Number.isInteger(raw) && raw >= 200 && raw <= 599 ? raw : 500;
}

/**
 * Strip SQL comments (`-- ...` and `/* ... *\/`) outside quoted strings/identifiers,
 * and blank single-quoted string literal contents (`'...'` -> `''`) so strings cannot
 * mask comment tokens or trigger false positives while quoted identifiers stay intact.
 */
function stripSqlCommentsPreservingQuotes(sql) {
  const src = String(sql ?? '');
  let out = '';
  let i = 0;
  const len = src.length;
  const isIdentChar = c => c !== undefined && (/[A-Za-z0-9_$]/.test(c) || c.charCodeAt(0) >= 0x80);
  while (i < len) {
    const ch = src[i];
    if (ch === "'" ) {
      out += "''";
      i++;
      while (i < len) {
        if (src[i] === "'") {
          if (i + 1 < len && src[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    // Consume full unquoted identifiers (including embedded `$` like `c$a`) BEFORE checking
    // variable sigils so `c$a("x)'")` never desyncs as a SQLite Tcl variable token.
    if (/[A-Za-z_]/.test(ch) || ch.charCodeAt(0) >= 0x80) {
      const start = i;
      i++;
      while (i < len && isIdentChar(src[i])) i++;
      out += src.slice(start, i);
      continue;
    }
    // SQLite variable tokens (`$name`, `:name`, `@name`, `#name`, and Tcl `$name(...)` suffix):
    // matches SQLite's sqlite3GetToken (stops Tcl `(...)` scanning on whitespace/control chars).
    if (ch === '$' || ch === ':' || ch === '@' || ch === '#') {
      let j = i + 1;
      let chars = 0;
      while (j < len) {
        if (isIdentChar(src[j])) {
          j++;
          chars++;
        } else if (src.startsWith('::', j)) {
          j += 2;
        } else if (src[j] === '(' && chars > 0) {
          j++;
          while (j < len && src[j] !== ')' && src.charCodeAt(j) > 0x20) j++;
          if (j < len && src[j] === ')') j++;
          break;
        } else {
          break;
        }
      }
      if (chars > 0) {
        out += ' ? ';
        i = j;
        continue;
      }
    }
    if (ch === '"' || ch === '`') {
      const q = ch;
      out += q;
      i++;
      while (i < len) {
        const c = src[i];
        out += c;
        i++;
        if (c === q) {
          if (i < len && src[i] === q) {
            out += q;
            i++;
            continue;
          }
          break;
        }
      }
      continue;
    }
    if (ch === '[') {
      out += '[';
      i++;
      while (i < len) {
        const c = src[i];
        out += c;
        i++;
        if (c === ']') break;
      }
      continue;
    }
    if (ch === '-' && i + 1 < len && src[i + 1] === '-') {
      out += ' ';
      i += 2;
      // SQLite terminates `--` line comments ONLY at LF (`\n`) or EOF — never bare CR (`\r`).
      while (i < len && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && i + 1 < len && src[i + 1] === '*') {
      out += ' ';
      i += 2;
      while (i + 1 < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i = i + 1 < len ? i + 2 : len;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function assertSafeSqlStatement(sql) {
  const stripped = stripSqlCommentsPreservingQuotes(sql);
  if (/\b(?:ATTACH|DETACH)\b/i.test(stripped)) {
    throw new Error('SQLite ATTACH/DETACH is not permitted in sandboxed container');
  }
  if (/\bload_extension\s*\(/i.test(stripped) || /\bfts3_tokenizer\s*\(/i.test(stripped)) {
    throw new Error('SQLite extension loading is not permitted in sandboxed container');
  }
  if (/\bRENAME\s+TO(?:\s+|(?=["'`[]))["'`[]?\s*_/i.test(stripped)
    || /\bRENAME\s+TO\s*'\s*_/i.test(String(sql ?? ''))) {
    throw new Error('SQLite RENAME TO host-reserved namespace is not permitted in sandboxed container');
  }
  const pragmaRe = /\bPRAGMA\s+(?:["'`[]?[A-Za-z0-9_]+["'`\]]?\s*\.\s*)?["'`[]?([A-Za-z0-9_]+)["'`\]]?/gi;
  let m;
  while ((m = pragmaRe.exec(stripped)) !== null) {
    if (!SAFE_PRAGMA_NAMES.has(m[1].toLowerCase())) {
      throw new Error(`SQLite PRAGMA ${m[1]} is not permitted in sandboxed container`);
    }
  }
}

function assertNoSymlinkWithSidecars(filePath) {
  for (const target of [filePath, `${filePath}-wal`, `${filePath}-shm`, `${filePath}-journal`]) {
    try {
      const st = lstatSync(target);
      if (st.isSymbolicLink()) throw new Error('Database symlink refused');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
}

/**
 * Put a connection in WAL mode. On a new file SQLite answers "database is locked" at once when
 * another process is doing the same, whatever `busy_timeout` says, so requests that arrived together
 * at a new app were refused. Nothing but the first change of a file ever waits here.
 */
function switchToWal(db) {
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode=WAL');
      return;
    } catch (err) {
      if ((err?.errcode & 255) !== 5 || Date.now() >= deadline) throw err;
      Atomics.wait(SLEEP_ARRAY, 0, 0, 10);
    }
  }
}

/** How long a request waits for another process to make, seed or migrate a database. */
const SETUP_LOCK_WAIT_MS = 5000;

/**
 * Run `fn` as the only process that makes, seeds or migrates the database at `dbFile`. The lock is
 * SQLite's own write lock on an empty side database, which the system lets go of when its holder
 * ends, however it ends, and keeps for as long as the holder runs. So a killed process shuts nobody
 * out, and a long migration is never taken for a dead one, as judging a lock file by its age would.
 * A wait that runs out is SQLite's "database is locked", which is answered as the retryable busy.
 */
function withSetupLock(lockDir, dbFile, waitMs, fn) {
  mkdirSync(lockDir, {recursive: true, mode: 0o700});
  const lockFile = join(lockDir, `${basename(dbFile)}.lock`);
  assertNoSymlinkWithSidecars(lockFile);
  const lock = new DatabaseSync(lockFile, {allowExtension: false});
  try {
    try { chmodSync(lockFile, 0o600); } catch {}
    lock.exec(`PRAGMA busy_timeout=${waitMs}; BEGIN IMMEDIATE;`);
    return fn();
  } finally {
    lock.close();
  }
}

const schemaNumber = db => Number(db.prepare('PRAGMA schema_version').get().schema_version);
/** Another number once any other connection, of this process or not, has changed the database. */
const othersNumber = db => asHost(db, () => Number(db.prepare('PRAGMA data_version').get().data_version));

function removeDatabaseFiles(file) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(file + suffix, {force: true});
}

/** Rename a finished database into place. Windows refuses while a scanner still holds the new file. */
function renameIntoPlace(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      Atomics.wait(SLEEP_ARRAY, 0, 0, 25);
    }
  }
}

/**
 * Copy a database as it is committed, whatever other processes are doing to it. The file alone is
 * without what is still in its log, and is no database at all while the log is being written into it.
 * A read of ours holds the log where it is: all that reaches the file meanwhile is in there too.
 */
function copyCommitted(from, to) {
  const db = new DatabaseSync(from, {allowExtension: false});
  try {
    db.exec('PRAGMA busy_timeout=3000; BEGIN; SELECT count(*) FROM sqlite_master;');
    copyFileSync(from, to);
    if (existsSync(`${from}-wal`)) copyFileSync(`${from}-wal`, `${to}-wal`);
  } finally {
    db.close();
  }
}

function asHost(db, fn) {
  db.__softnAuthState.host = true;
  try {
    return fn();
  } finally {
    db.__softnAuthState.host = false;
  }
}

// By the names' first characters: `_` is LIKE's wildcard for one character, so
// `NOT LIKE '_%'` named no table at all and the seeds ran over the records again.
function holdsAppTables(db) {
  const row = db.prepare("SELECT count(*) AS cnt FROM sqlite_master WHERE type='table' AND substr(name, 1, 7) <> 'sqlite_' AND substr(name, 1, 1) <> '_'").get();
  return Number(row?.cnt || 0) > 0;
}

/**
 * The migrations a `databases` entry declares, oldest first, read as the browser's container reads
 * them (archive.ts `parseExplicitDatabases`): an entry without a whole version of 1 or more, or
 * with neither a file nor SQL, is not one.
 */
function declaredMigrations(cfg) {
  const out = [];
  for (const entry of Array.isArray(cfg?.migrations) ? cfg.migrations : []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (!Number.isInteger(entry.version) || entry.version < 1) continue;
    const file = typeof entry.file === 'string' && entry.file.trim()
      ? entry.file.replace(/\\/g, '/').replace(/^\/+/, '')
      : '';
    const sql = typeof entry.sql === 'string' ? entry.sql : '';
    if (file || sql) out.push({version: entry.version, file, sql});
  }
  return out.sort((a, b) => a.version - b.version);
}

const MAX_USER_VERSION = 0x7fffffff;

class NodeSqlManager {
  /** `phpStrings`: the app's statements come from ZIPP's PHP, whose strings are bytes (`php-text.mjs`). */
  constructor({dbDir, databases, vfs, bundleDir = null, primaryDbFile = null, migrationWatch = null, lockWaitMs = SETUP_LOCK_WAIT_MS, phpStrings = false}) {
    this.phpStrings = phpStrings;
    this.dbDir = dbDir;
    this.lockDir = join(dirname(dbDir), 'container-locks');
    this.lockWaitMs = lockWaitMs;
    this.migrationWatch = migrationWatch;
    this.bundleDir = bundleDir;
    this.copies = new Set();
    this.databases = Array.isArray(databases) ? databases : [];
    this.vfs = vfs;
    this.primaryDbFile = primaryDbFile;
    this.primaryKey = this.databases.length > 0
      ? normalizeDbKey(this.databases[0].file || `${this.databases[0].name}.db`).key
      : null;
    if (this.primaryKey === ':memory:') this.primaryKey = null;
    this.byKey = new Map();
    this.handles = new Map();
    this.memoryHandles = 0;
    this.nextId = 1;
    mkdirSync(dbDir, {recursive: true, mode: 0o700});
  }

  findConfigForKey(key) {
    const lower = key.toLowerCase();
    const base = lower.replace(/\.db$|\.sqlite3?$/i, '');
    return (
      this.databases.find(cfg => {
        const cfgFile = normalizeDbKey(cfg.file || '').key.toLowerCase();
        const cfgName = String(cfg.name || '').toLowerCase();
        const cfgFileBase = cfgFile.replace(/\.db$|\.sqlite3?$/i, '');
        return lower === cfgFile || lower === cfgName || base === cfgName || base === cfgFileBase;
      }) || (this.databases.length === 1 && !this.isSeparateDatabase(key) ? this.databases[0] : undefined)
    );
  }

  /** A database file the bundle carries, by its exact path. */
  bundledDatabase(key) {
    const bytes = this.vfs.get(key) ?? (this.bundleDir ? loadSelectedBundleVfs(this.bundleDir, [key]).get(key) : undefined);
    return bytes && (bytes.byteLength === 0 || bytes.subarray(0, 16).toString('latin1') === 'SQLite format 3\0') ? bytes : null;
  }

  /**
   * Whether a name the manifest does not declare is a database of its own. An app with one declared
   * database reaches it by any other name (a PHP app's `DB_NAME`), as in the browser's container,
   * unless the bundle carries a database by that name or the app made one: a copy it took, in this
   * request or an earlier one. An empty file is not one: opening an unknown name used to leave it.
   */
  isSeparateDatabase(key) {
    if (this.copies.has(key) || this.bundledDatabase(key)) return true;
    let file;
    try {
      file = this.dbPathFor(key);
      if (!existsSync(file)) return false;
    } catch {
      return false;
    }
    let db;
    try {
      db = new DatabaseSync(file, {allowExtension: false});
      db.exec('PRAGMA busy_timeout=3000');
      return holdsAppTables(db);
    } catch {
      return true;
    } finally {
      db?.close();
    }
  }

  resolveCanonicalKey(rawKey) {
    const {key, inMemory} = normalizeDbKey(rawKey);
    if (inMemory) return ':memory:';
    if (this.byKey.has(key)) return key;
    const cfg = this.findConfigForKey(key);
    if (cfg) {
      const cfgTarget = normalizeDbKey(cfg.file || `${cfg.name}.db`).key;
      if (cfgTarget !== ':memory:') return cfgTarget;
    }
    return key;
  }

  dbPathFor(key) {
    if (this.primaryDbFile && (!this.primaryKey || key === this.primaryKey)) {
      if (!this.primaryKey) this.primaryKey = key;
      assertNoSymlinkWithSidecars(this.primaryDbFile);
      return this.primaryDbFile;
    }
    const file = join(this.dbDir, safeDbFilename(key));
    if (!contained(realpathSync(this.dbDir), resolve(file))) {
      throw new Error('Database path escaped');
    }
    assertNoSymlinkWithSidecars(file);
    return file;
  }

  openConfigured(filePath) {
    const db = new DatabaseSync(filePath, {allowExtension: false, limits: CONTAINER_SQL_LIMITS});
    try {
      if (filePath === ':memory:') {
        db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA max_page_count=8192;');
      } else {
        try { chmodSync(filePath, 0o600); } catch {}
        db.exec('PRAGMA busy_timeout=3000');
        switchToWal(db);
        db.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; PRAGMA max_page_count=131072;');
      }
    } catch (err) {
      // Not a database, or no disk to write: an open handle would keep Windows from removing the file.
      try { db.close(); } catch {}
      throw err;
    }
    if (typeof db.setAuthorizer !== 'function') {
      try { db.close(); } catch {}
      throw new Error('Node sqlite setAuthorizer is required for sandboxed container SQL');
    }
    const authState = {inHostSavepoint: false, host: false};
    db.setAuthorizer((action, a, b, database) => containerSqlAuthorizer(action, a, b, database, authState));
    db.__softnAuthState = authState;
    return db;
  }

  countDbFiles() {
    let count = 0;
    try {
      for (const entry of readdirSync(this.dbDir, {withFileTypes: true})) {
        if (!entry.isFile()) continue;
        if (DB_SIDECAR_RE.test(entry.name)) continue;
        count++;
      }
    } catch {}
    return count;
  }

  isProtectedDbKey(key, filePath) {
    const safeName = (() => { try { return safeDbFilename(key); } catch { return ''; } })();
    const safeLower = safeName.toLowerCase();
    if (DB_SIDECAR_RE.test(key) || DB_SIDECAR_RE.test(safeName)) {
      return true;
    }
    const lower = key.toLowerCase();
    const resolvedTarget = filePath ? resolve(filePath).toLowerCase() : null;
    if (this.primaryKey) {
      if (lower === this.primaryKey.toLowerCase()) return true;
      try {
        if (safeLower && safeLower === safeDbFilename(this.primaryKey).toLowerCase()) return true;
      } catch {}
    }
    if (this.primaryDbFile && resolvedTarget && resolvedTarget === resolve(this.primaryDbFile).toLowerCase()) return true;
    for (const cfg of this.databases) {
      const cfgKey = normalizeDbKey(cfg.file || `${cfg.name}.db`).key;
      if (!cfgKey || cfgKey === ':memory:') continue;
      if (lower === cfgKey.toLowerCase()) return true;
      try {
        if (safeLower && safeLower === safeDbFilename(cfgKey).toLowerCase()) return true;
      } catch {}
      if (resolvedTarget) {
        try {
          if (resolvedTarget === resolve(this.dbPathFor(cfgKey)).toLowerCase()) return true;
        } catch {}
      }
    }
    return false;
  }

  /** Make, seed and migrate every declared database that is not yet as this version of the app declares it. */
  preseedAll() {
    for (const cfg of this.databases) {
      const {key, inMemory} = normalizeDbKey(cfg.file || `${cfg.name}.db`);
      if (inMemory) continue;
      const schemaVersion = Number.isInteger(cfg.schemaVersion) && cfg.schemaVersion >= 1 ? cfg.schemaVersion : 0;
      const setup = {cfg, key, path: this.dbPathFor(key), migrations: declaredMigrations(cfg), schemaVersion};
      if (this.isPrepared(setup)) continue;
      withSetupLock(this.lockDir, setup.path, this.lockWaitMs, () => {
        // Another process may have done it all while this one waited.
        if (!this.isPrepared(setup)) this.prepareDatabase(setup);
      });
    }
  }

  /**
   * Seeded, and no migration left to run. Asked on every request, before any lock: two looks at the
   * disk and, for an app that declares migrations, a read of the ledger on the connection the
   * request then uses. The ledger is the database's own, so one restored from an older backup is
   * migrated again, whatever its mark says.
   */
  isPrepared(setup) {
    if (!existsSync(`${setup.path}.softn_seeded`) || !existsSync(setup.path)) return false;
    if (!setup.migrations.length) return true;
    const db = this.openConfigured(setup.path);
    let prepared = false;
    try {
      prepared = this.migrationPlan(db, setup, true).pending.length === 0;
      if (prepared) this.byKey.set(setup.key, {key: setup.key, db, ephemeral: false});
      return prepared;
    } finally {
      if (!prepared) db.close();
    }
  }

  /**
   * Have PHP's text in this database be text (`convertPackedText`), once: what its handle then goes by
   * is whether it is, or was left `packed`, and for which version of the schema that was written down.
   */
  settleText(path, db, locked = false) {
    const settled = schema => {
      const mark = readTextMark(path, schema);
      return mark && {packed: mark.packed, schema};
    };
    const settle = () => {
      const done = settled(schemaNumber(db));
      if (done) return done;
      let packed = false;
      try {
        convertPackedText(path);
      } catch (err) {
        if ((err?.errcode & 255) === 5) throw err;
        packed = true;
        console.error(`softn: the accented letters PHP saved in "${basename(path)}" stay as an older version wrote them: ${err.message}`);
        // No room, or a disk that fails, may be over by the next request.
        if (!isLasting(err)) return {packed};
      }
      const schema = schemaNumber(db);
      writeTextMark(path, schema, packed);
      return {packed, schema};
    };
    return settled(schemaNumber(db)) ?? (locked ? settle() : withSetupLock(this.lockDir, path, this.lockWaitMs, settle));
  }

  /** Under the database's setup lock, and only there. */
  prepareDatabase(setup) {
    const {cfg, path} = setup;
    const marker = `${path}.softn_seeded`;
    if (!existsSync(path)) {
      const bundled = typeof cfg.file === 'string' ? this.vfs.get(normalizeVfsKey(cfg.file)) : undefined;
      let schema;
      this.publishDatabase(path, bundled, db => {
        this.seed(db, cfg);
        this.migrate(db, setup, false);
        schema = schemaNumber(db);
      });
      // No PHP has written in it yet. One the bundle carries may be from an older SoftN's.
      if (this.phpStrings && !bundled) writeTextMark(path, schema, false);
    } else {
      const db = this.openConfigured(path);
      try {
        // A database file that already existed (for example from a FormLogic backup restore)
        // and holds the app's tables is not seeded again: its records are the app's now.
        const persisted = existsSync(marker) || holdsAppTables(db);
        if (!persisted) this.seed(db, cfg);
        // Before the migrations, which name and compare what is stored by its text.
        else if (this.phpStrings) this.settleText(path, db, true);
        this.migrate(db, setup, persisted);
      } finally {
        db.close();
      }
    }
    writeFileSync(marker, '1', {mode: 0o600});
  }

  /**
   * Make a database beside its place, from its bytes or by a function that writes it, and rename it
   * there once it is whole. Nothing is ever deleted from its place: a seed that failed, or a process
   * that was killed, leaves only the unfinished file, which the next process to hold the lock clears
   * away and starts again.
   */
  publishDatabase(path, bytes, fill) {
    const unfinished = `${path}.softn_new`;
    assertNoSymlinkWithSidecars(unfinished);
    removeDatabaseFiles(unfinished);
    try {
      if (typeof bytes === 'function') bytes(unfinished);
      else if (bytes) writeFileSync(unfinished, bytes, {mode: 0o600});
      const db = this.openConfigured(unfinished);
      try {
        fill(db);
      } finally {
        db.close();
      }
      // The last connection to close writes the log into the database. One left would hold commits.
      if (existsSync(`${unfinished}-wal`)) throw new Error('The new database was not written out whole');
      // With no database beside them these are nobody's, and SQLite would replay them into this one.
      for (const suffix of ['-wal', '-shm', '-journal']) rmSync(path + suffix, {force: true});
      renameIntoPlace(unfinished, path);
    } catch (err) {
      try { removeDatabaseFiles(unfinished); } catch {}
      throw err;
    }
  }

  /** The app's declared seeds, all or nothing. */
  seed(db, cfg) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (typeof cfg.seedSql === 'string' && cfg.seedSql.trim()) {
        const bundledSql = this.vfs.get(normalizeVfsKey(cfg.seedSql));
        const sqlText = bundledSql ? bundledSql.toString('utf8') : cfg.seedSql;
        if (sqlText.trim()) {
          const words = stripSqlCommentsPreservingQuotes(sqlText).toLowerCase();
          if (/\brename\b/.test(words) && /\b(?:begin|commit|rollback|savepoint|release|end)\b/.test(words)) {
            throw new Error('Seed SQL cannot mix transaction/savepoint control with RENAME');
          }
          this.runAppSql(db, sqlText, 'Seed SQL');
        }
      }
      if (cfg.seedJson !== undefined && cfg.seedJson !== null) {
        let payload = cfg.seedJson;
        if (typeof payload === 'string') {
          const bundledJson = this.vfs.get(normalizeVfsKey(payload));
          if (bundledJson) payload = bundledJson.toString('utf8');
        }
        if (typeof payload !== 'string' || payload.trim()) applySeedJson(db, payload);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { if (db.isTransaction) db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  /**
   * Run SQL the bundle carries, a seed or a migration, inside a transaction of the host's. It is the
   * app's SQL and is held to what the app's own requests are: the authorizer's rules, no transaction
   * of its own (so nothing can be committed before the check that follows it), and no object in the
   * host's `_` namespace, by any name it is given.
   */
  runAppSql(db, sqlText, what) {
    assertSafeSqlStatement(sqlText);
    const reservedBefore = this.reservedObjects(db);
    // One INSERT of many thousand rows compiles to more than a request's statement may
    // (migrations.mjs `applyMigration` lifts the same limit, for the same reason).
    const limits = db.limits;
    const held = limits?.vdbeOp;
    if (held !== undefined) limits.vdbeOp = 250_000_000;
    db.exec('SAVEPOINT softn_app_sql');
    try {
      db.__softnAuthState.inHostSavepoint = true;
      try {
        db.exec(sqlText);
      } finally {
        db.__softnAuthState.inHostSavepoint = false;
        if (held !== undefined) limits.vdbeOp = held;
      }
      for (const name of this.reservedObjects(db)) {
        if (!reservedBefore.has(name)) {
          throw new Error(`${what} cannot create or rename objects in host-reserved _ namespace`);
        }
      }
      db.exec('RELEASE softn_app_sql');
    } catch (err) {
      try { db.exec('ROLLBACK TO softn_app_sql; RELEASE softn_app_sql'); } catch {}
      throw err;
    }
  }

  /** A migration's SQL, as the browser's container decodes it, or null when the bundle has no such file. */
  migrationSql(migration) {
    if (!migration.file) return migration.sql;
    const bytes = this.vfs.get(migration.file);
    return bytes ? new TextDecoder().decode(bytes) : null;
  }

  /**
   * Which declared migrations this database still needs. The rules, the ledger and its columns are
   * the browser container's (xdb-sql-bridge.ts `applyDeclaredMigrations`), so a database can move
   * between the two. A migration that was applied and has changed since is refused.
   */
  migrationPlan(db, {key, migrations, schemaVersion}, persisted) {
    const applied = new Map();
    const hasLedger = asHost(db, () => {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_softn_migrations'").get()) return false;
      for (const row of db.prepare('SELECT version, checksum FROM _softn_migrations').all()) {
        const version = Number(row.version);
        if (Number.isInteger(version) && version > 0) applied.set(version, String(row.checksum ?? ''));
      }
      return true;
    });
    let current = Math.max(0, Number(db.prepare('PRAGMA user_version').get()?.user_version) || 0, ...applied.keys());
    // A database from before the app declared any migration is its first version.
    if (!hasLedger && current === 0 && persisted && migrations[0].version > 1) current = 1;
    for (const migration of migrations) {
      const recorded = applied.get(migration.version);
      const sqlText = recorded ? this.migrationSql(migration) : null;
      if (sqlText === null) continue;
      const checksum = createHash('sha256').update(sqlText, 'utf8').digest('hex');
      if (recorded !== checksum) {
        throw Object.assign(
          new Error(`Migration v${migration.version} checksum mismatch for database "${key}" (already applied with ${recorded.slice(0, 12)}, manifest provides ${checksum.slice(0, 12)})`),
          {startupStage: 'database_migrations'}
        );
      }
    }
    return {
      current,
      target: Math.max(schemaVersion, migrations.at(-1).version),
      pending: migrations.filter(m => m.version > current && !applied.has(m.version)),
    };
  }

  /**
   * Bring a database to the version the manifest declares: every pending migration, or none of them.
   * Each is recorded with the SHA-256 of its text in the ledger, which only the host may touch.
   */
  migrate(db, setup, persisted) {
    if (!setup.migrations.length) return;
    // Off, as the browser's container has them, and only outside a transaction does it take: a table
    // is changed by filling a new one and dropping the old, and with foreign keys on that DROP
    // deletes every row that refers to it.
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;');
    let running = null;
    try {
      const {pending, current, target} = this.migrationPlan(db, setup, persisted);
      if (pending.length) {
        asHost(db, () => db.exec(
          'CREATE TABLE IF NOT EXISTS _softn_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL, file TEXT, applied_at TEXT NOT NULL)'
        ));
        let reached = current;
        for (const migration of pending) {
          running = migration;
          if (migration.version > MAX_USER_VERSION) throw new Error('its version is not one SQLite can record');
          const sqlText = this.migrationSql(migration);
          if (sqlText === null || !sqlText.trim()) throw new Error('its SQL is missing or empty');
          const checksum = createHash('sha256').update(sqlText, 'utf8').digest('hex');
          this.migrationWatch?.starting({
            name: `${setup.key} v${migration.version}`,
            file: migration.file ? basename(migration.file) : `v${migration.version} of ${setup.key}`,
            sha256: checksum,
          });
          this.runAppSql(db, sqlText, `Migration v${migration.version}`);
          asHost(db, () => db
            .prepare('INSERT INTO _softn_migrations (version, checksum, file, applied_at) VALUES (?, ?, ?, ?)')
            .run(migration.version, checksum, migration.file || null, new Date().toISOString()));
          db.exec(`PRAGMA user_version=${migration.version}`);
          this.migrationWatch?.finished();
          reached = migration.version;
        }
        running = null;
        if (target > reached) {
          if (target > MAX_USER_VERSION) throw new Error(`Invalid target schema version (${target}) for database "${setup.key}"`);
          db.exec(`PRAGMA user_version=${target}`);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try { if (db.isTransaction) db.exec('ROLLBACK'); } catch {}
      const named = running && !err.startupStage
        // Its name without its folders: the log takes a path for one of the server's and leaves it out.
        ? new Error(`Migration v${running.version}${running.file ? ` (${basename(running.file)})` : ''} for database "${setup.key}" failed: ${err.message}`, {cause: err})
        : err;
      throw Object.assign(named, {startupStage: err.startupStage || 'database_migrations'});
    } finally {
      try { db.exec('PRAGMA foreign_keys=ON'); } catch {}
    }
    this.migrationWatch?.applied();
  }

  /** Put a database the bundle carries where it is kept, the first time it is asked for. */
  placeBundled(key, filePath) {
    if (existsSync(filePath)) return;
    const bundled = this.bundledDatabase(key);
    if (!bundled?.byteLength) return;
    withSetupLock(this.lockDir, filePath, this.lockWaitMs, () => {
      if (!existsSync(filePath)) this.publishDatabase(filePath, bundled, () => {});
    });
  }

  open(rawUrl) {
    try {
      if (this.handles.size >= MAX_OPEN_DB_HANDLES) {
        return {error: `open SQLite handle limit exceeded (max ${MAX_OPEN_DB_HANDLES})`, code: 18, unique: false};
      }
      const canonical = this.resolveCanonicalKey(rawUrl);
      if (canonical === ':memory:') {
        if (this.memoryHandles >= MAX_MEMORY_DB_HANDLES) {
          return {error: `in-memory SQLite handle limit exceeded (max ${MAX_MEMORY_DB_HANDLES})`, code: 18, unique: false};
        }
        const db = this.openConfigured(':memory:');
        const id = this.nextId++;
        this.handles.set(id, {key: ':memory:', db, ephemeral: true});
        this.memoryHandles++;
        return {id};
      }
      const safeName = safeDbFilename(canonical);
      if (DB_SIDECAR_RE.test(canonical) || DB_SIDECAR_RE.test(safeName)) {
        return {error: 'cannot open SQLite sidecar file directly', code: 1, unique: false};
      }
      let shared = this.byKey.get(canonical);
      if (!shared) {
        const filePath = this.dbPathFor(canonical);
        if (this.byKey.size >= MAX_CONTAINER_DATABASES || (!existsSync(filePath) && this.countDbFiles() >= MAX_CONTAINER_DATABASES)) {
          return {error: `database file limit exceeded (max ${MAX_CONTAINER_DATABASES})`, code: 18, unique: false};
        }
        this.placeBundled(canonical, filePath);
        shared = {key: canonical, db: this.openConfigured(filePath), ephemeral: false};
        this.byKey.set(canonical, shared);
      }
      if (this.phpStrings && !shared.text) {
        shared.text = this.settleText(this.dbPathFor(canonical), shared.db);
        const others = othersNumber(shared.db);
        if (schemaNumber(shared.db) === shared.text.schema) shared.others = others;
      }
      const id = this.nextId++;
      this.handles.set(id, shared);
      return {id};
    } catch (err) {
      return classifySqlError(err);
    }
  }

  reservedObjects(db) {
    const names = new Set();
    try {
      for (const row of db.prepare('SELECT name, tbl_name FROM sqlite_master').all()) {
        const n = String(row.name ?? '');
        const t = String(row.tbl_name ?? '');
        if (n.trim().startsWith('_') || t.trim().startsWith('_')) {
          names.add(`main:${n}`);
        }
      }
    } catch {}
    try {
      for (const row of db.prepare('SELECT name, tbl_name FROM sqlite_temp_master').all()) {
        const n = String(row.name ?? '');
        const t = String(row.tbl_name ?? '');
        if (n.trim().startsWith('_') || t.trim().startsWith('_')) {
          names.add(`temp:${n}`);
        }
      }
    } catch {}
    return names;
  }

  /**
   * Run a guest's statement: with `savepoint` inside one of the host's, in which it cannot end the
   * transaction, and with `check` refused (and put back) when an object in the host's `_` namespace
   * is there after it that was not before, by whatever name it was given.
   */
  guarded(db, {savepoint, check}, run) {
    const reservedBefore = check ? this.reservedObjects(db) : null;
    const spName = savepoint ? `softn_ddl_${Math.random().toString(16).slice(2, 10)}` : null;
    if (spName) db.exec(`SAVEPOINT ${spName}`);
    try {
      let out;
      try {
        if (spName && db.__softnAuthState) db.__softnAuthState.inHostSavepoint = true;
        out = run();
      } finally {
        if (db.__softnAuthState) db.__softnAuthState.inHostSavepoint = false;
      }
      if (reservedBefore) {
        for (const name of this.reservedObjects(db)) {
          if (!reservedBefore.has(name)) {
            throw new Error('Creating or renaming a table into the host-reserved _ namespace is not permitted');
          }
        }
      }
      if (spName) db.exec(`RELEASE ${spName}`);
      return out;
    } catch (err) {
      if (spName) {
        try { db.exec(`ROLLBACK TO ${spName}; RELEASE ${spName}`); } catch {}
      }
      throw err;
    }
  }

  execute(handleId, sql, paramsJson) {
    const managed = this.handles.get(handleId);
    if (!managed) return {error: `invalid sqlite connection handle ${handleId}`, code: 21, unique: false};
    try {
      assertSafeSqlStatement(sql);
      const uncommented = stripSqlCommentsPreservingQuotes(String(sql ?? ''));
      const lower = uncommented.toLowerCase();
      const params = parseSqlParams(paramsJson);
      // PDO sends an empty list for a statement with no parameters.
      const bare = params.kind === 'none'
        || (params.kind === 'array' ? params.values.length === 0 : Object.keys(params.values).length === 0);
      const multi = bare && hasMoreStatements(managed.db, sql);
      const mayMutateSchema = lower.includes('alter') || lower.includes('create') || lower.includes('rename');
      const hasTxControl = hasTransactionControl(uncommented);
      if (mayMutateSchema && multi && hasTxControl) {
        return {error: 'Cannot mix transaction/savepoint control with multi-statement DDL', code: 23, unique: false};
      }
      // Guard both detected DDL and all non-tx multi-statement batches with a host savepoint
      // (failing closed if SAVEPOINT cannot open), and check reserved objects on every multi-statement batch.
      const guardReserved = mayMutateSchema || (multi && !hasTxControl);
      return this.guarded(managed.db, {savepoint: guardReserved, check: guardReserved || multi}, () => {
        if (multi) {
          managed.db.exec(sql);
          const last = lastWrite(managed.db);
          return {rows_affected: last.changes, last_insert_rowid: last.id};
        }
        const stmt = managed.db.prepare(sql);
        if (typeof stmt.setAllowBareNamedParameters === 'function') stmt.setAllowBareNamedParameters(true);
        const info =
          params.kind === 'array'
            ? stmt.run(...params.values)
            : params.kind === 'object'
              ? stmt.run(params.values)
              : stmt.run();
        return {
          rows_affected: Number(info?.changes ?? 0),
          last_insert_rowid: Number(info?.lastInsertRowid ?? 0),
        };
      });
    } catch (err) {
      return classifySqlError(err);
    }
  }

  query(handleId, sql, paramsJson) {
    const managed = this.handles.get(handleId);
    if (!managed) return {error: `invalid sqlite connection handle ${handleId}`, code: 21, unique: false};
    try {
      assertSafeSqlStatement(sql);
      const uncommented = stripSqlCommentsPreservingQuotes(String(sql ?? ''));
      // A write is let through as the browser's container lets it (`INSERT ... RETURNING` through
      // PDO's query() or a prepared statement), under the rules execute() holds it to.
      const schema = /^[\s;]*(?:alter|create)\b/i.test(uncommented);
      const writes = /\b(?:insert|update|delete|replace)\b/i.test(uncommented);
      return this.guarded(managed.db, {savepoint: schema || writes, check: schema}, () => {
        const answer = this.readRows(managed.db, sql, writes, parseSqlParams(paramsJson));
        // SQLite has written everything before the first row: an answer too large to give undoes it.
        if (answer.error) throw Object.assign(new Error(answer.error), {answer});
        return answer;
      });
    } catch (err) {
      return err?.answer ?? classifySqlError(err);
    }
  }

  /** The columns and rows a statement answers and, when it wrote, what PDO reads of a write. */
  readRows(db, sql, writes, params) {
    const totalBefore = writes ? lastWrite(db).total : 0;
    const stmt = db.prepare(sql);
    if (typeof stmt.setAllowBareNamedParameters === 'function') stmt.setAllowBareNamedParameters(true);
    if (typeof stmt.setReturnArrays === 'function') stmt.setReturnArrays(true);
    const colMeta = typeof stmt.columns === 'function' ? stmt.columns() : [];
    const columns = colMeta.map(c => String(c.name ?? c.column ?? ''));
    const iter =
      typeof stmt.iterate === 'function'
        ? (params.kind === 'array'
            ? stmt.iterate(...params.values)
            : params.kind === 'object'
              ? stmt.iterate(params.values)
              : stmt.iterate())
        : (params.kind === 'array'
            ? stmt.all(...params.values)
            : params.kind === 'object'
              ? stmt.all(params.values)
              : stmt.all());
    const rows = [];
    let approxBytes = 0;
    for (const row of iter) {
      if (rows.length >= MAX_SQL_RESULT_ROWS) {
        return {error: `SQL query exceeded row limit (${MAX_SQL_RESULT_ROWS})`, code: 18, unique: false};
      }
      const mapped = Array.isArray(row) ? row.map(fromSqlValue) : columns.map(col => fromSqlValue(row[col]));
      for (const v of mapped) {
        if (typeof v === 'string') approxBytes += v.length * 2;
        else if (v && typeof v === 'object' && typeof v.hex === 'string') approxBytes += v.hex.length + 16;
        else if (v && typeof v === 'object') approxBytes += 64;
        else approxBytes += 8;
      }
      if (approxBytes > MAX_SQL_RESULT_BYTES) {
        return {error: `SQL query exceeded result byte limit (${MAX_SQL_RESULT_BYTES})`, code: 18, unique: false};
      }
      rows.push(mapped);
    }
    const last = writes ? lastWrite(db) : null;
    if (last === null || last.total === totalBefore) return {columns, rows};
    return {columns, rows, rows_affected: last.changes, last_insert_rowid: last.id};
  }

  seedJson(handleId, payload) {
    const managed = this.handles.get(handleId);
    if (!managed) return {error: `invalid sqlite connection handle ${handleId}`, code: 21, unique: false};
    try {
      return applySeedJson(managed.db, payload);
    } catch (err) {
      return classifySqlError(err);
    }
  }

  copy(fromUrl, toUrl) {
    try {
      const fromKey = this.resolveCanonicalKey(fromUrl);
      const toNorm = normalizeDbKey(toUrl);
      if (fromKey === ':memory:' || toNorm.inMemory) return {error: 'cannot copy :memory: database', code: 1, unique: false};
      const srcPath = this.dbPathFor(fromKey);
      const dstPath = this.dbPathFor(toNorm.key);
      if (this.isProtectedDbKey(toNorm.key, dstPath)) {
        return {error: 'cannot overwrite primary or configured database', code: 1, unique: false};
      }
      if (
        (!this.byKey.has(toNorm.key) && this.byKey.size >= MAX_CONTAINER_DATABASES) ||
        (!existsSync(dstPath) && this.countDbFiles() >= MAX_CONTAINER_DATABASES)
      ) {
        return {error: `database file limit exceeded (max ${MAX_CONTAINER_DATABASES})`, code: 18, unique: false};
      }
      this.placeBundled(fromKey, srcPath);
      if (!existsSync(srcPath)) {
        return {error: 'source database does not exist', code: 14, unique: false};
      }
      if (srcPath === dstPath) return {bytes: lstatSync(srcPath).size};
      const existing = this.byKey.get(toNorm.key);
      if (existing) {
        try { existing.db.close(); } catch {}
        this.byKey.delete(toNorm.key);
        for (const [hid, m] of this.handles.entries()) {
          if (m === existing) this.handles.delete(hid);
        }
      }
      withSetupLock(this.lockDir, dstPath, this.lockWaitMs, () => {
        this.publishDatabase(dstPath, file => copyCommitted(srcPath, file), () => {});
      });
      this.copies.add(toNorm.key);
      return {bytes: lstatSync(dstPath).size};
    } catch (err) {
      return classifySqlError(err);
    }
  }

  remove(rawUrl) {
    const {key, inMemory} = normalizeDbKey(rawUrl);
    if (inMemory) return {ok: true, removed: false};
    // Reject sidecar files BEFORE dbPathFor(key) so `this.primaryKey` is never bound to a sidecar name.
    if (DB_SIDECAR_RE.test(key) || DB_SIDECAR_RE.test(safeDbFilename(key))) {
      return {ok: false, removed: false};
    }
    let file;
    try {
      file = this.dbPathFor(key);
    } catch (err) {
      return classifySqlError(err);
    }
    // Never delete the container's configured primary or declared database files (by key or canonical path).
    if (this.isProtectedDbKey(key, file)) {
      return {error: 'cannot remove primary or configured database', code: 1, unique: false};
    }
    const existing = this.byKey.get(key);
    if (existing) {
      try { existing.db.close(); } catch {}
      this.byKey.delete(key);
      for (const [hid, m] of this.handles.entries()) {
        if (m === existing) this.handles.delete(hid);
      }
    }
    this.copies.delete(key);
    let removed = false;
    try {
      if (existsSync(file)) {
        rmSync(file, {force: true});
        removed = true;
      }
    } catch {}
    for (const suffix of ['-wal', '-shm', '-journal', '.softn_text']) {
      try { rmSync(file + suffix, {force: true}); } catch {}
    }
    return {ok: true, removed};
  }

  close(handleId) {
    const managed = this.handles.get(handleId);
    if (!managed) return {ok: true};
    this.handles.delete(handleId);
    if (managed.ephemeral) {
      this.memoryHandles = Math.max(0, this.memoryHandles - 1);
      try { managed.db.close(); } catch {}
    }
    return {ok: true};
  }

  /**
   * The app changed its tables: what was said of the text of this database goes for the new version
   * too. Not when somebody else has written in it meanwhile: that may be a backup put back, which the
   * next request is to look through.
   */
  keepTextMark({key, db, text, others}) {
    if (others === undefined) return;
    try {
      if (db.isTransaction) db.exec('ROLLBACK');
      const schema = schemaNumber(db);
      if (schema !== text.schema && othersNumber(db) === others) writeTextMark(this.dbPathFor(key), schema, text.packed);
    } catch {}
  }

  createZippBridge() {
    const bridge = this.createTextBridge();
    if (!this.phpStrings) return bridge;
    return {
      call: (kindRaw, argsRaw) => {
        const kind = String(kindRaw ?? '');
        const args = Array.isArray(argsRaw) ? argsRaw : [];
        if (!/^sql\.(?:execute|query|seed_json)$/.test(kind)) return bridge.call(kind, args);
        const packed = this.handles.get(Number(args[0]))?.text?.packed === true;
        if (packed) return answerForPhp(bridge.call(kind, args), true);
        const [handle, text, params] = args;
        try {
          return answerForPhp(bridge.call(kind, [handle, kind === 'sql.seed_json' ? paramsFromPhp(text) : sqlFromPhp(String(text ?? '')), paramsFromPhp(params)]));
        } catch (err) {
          return answerForPhp(classifySqlError(err));
        }
      },
    };
  }

  /** The bridge for a language whose strings are characters, as SQLite's are. */
  createTextBridge() {
    return {
      call: (kindRaw, argsRaw) => {
        const kind = String(kindRaw ?? '');
        const args = Array.isArray(argsRaw) ? argsRaw : [];
        switch (kind) {
          case 'sql.open':
            return this.open(args[0] ?? ':memory:');
          case 'sql.execute':
            return this.execute(Number(args[0]), args[1] ?? '', args[2]);
          case 'sql.query':
            return this.query(Number(args[0]), args[1] ?? '', args[2]);
          case 'sql.seed_json':
            return this.seedJson(Number(args[0]), args[1] ?? '{}');
          case 'sql.copy':
            return this.copy(args[0] ?? '', args[1] ?? '');
          case 'sql.remove':
            return this.remove(args[0] ?? '');
          case 'sql.close':
            return this.close(Number(args[0]));
          default:
            return {error: `unknown sql operation: ${kind}`, code: 1, unique: false};
        }
      },
    };
  }

  dispose() {
    const closed = new Set();
    for (const m of this.byKey.values()) {
      if (!closed.has(m.db)) {
        closed.add(m.db);
        this.keepTextMark(m);
        try { m.db.close(); } catch {}
      }
    }
    for (const m of this.handles.values()) {
      if (!closed.has(m.db)) {
        closed.add(m.db);
        try { m.db.close(); } catch {}
      }
    }
    this.byKey.clear();
    this.handles.clear();
    this.memoryHandles = 0;
  }
}

function loadBundleVfs(bundleDir) {
  const canonical = realpathSync(bundleDir);
  const vfs = new Map();
  let totalBytes = 0;

  function walk(dir) {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const full = join(dir, entry.name);
      const meta = lstatSync(full);
      if (meta.isSymbolicLink()) continue;
      if (meta.isDirectory()) {
        walk(full);
      } else if (meta.isFile()) {
        if (vfs.size >= MAX_VFS_FILES) throw new Error('Bundle exceeds max file limit');
        const key = normalizeVfsKey(relative(canonical, full));
        if (!key) continue;
        const bytes = readFileSync(full);
        totalBytes += bytes.byteLength;
        if (totalBytes > MAX_VFS_TOTAL_BYTES) throw new Error('Bundle exceeds max byte limit');
        vfs.set(key, bytes);
      }
    }
  }

  walk(canonical);
  return vfs;
}

/**
 * Load only specific normalized keys (entry + declared database seed files) from `bundleDir`
 * without walking up to 64 MiB of frontend assets for JS/TS/Python or `/api/meta` requests.
 */
function loadSelectedBundleVfs(bundleDir, rawKeys) {
  const canonical = realpathSync(bundleDir);
  const vfs = new Map();
  let totalBytes = 0;
  for (const raw of rawKeys) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const key = normalizeVfsKey(raw);
    if (!key || vfs.has(key)) continue;
    const full = resolve(canonical, key);
    if (!contained(canonical, full)) continue;
    try {
      // Reject any symlink along path segments inside the bundle.
      let cur = canonical;
      let symlinked = false;
      for (const seg of key.split('/')) {
        cur = join(cur, seg);
        if (lstatSync(cur).isSymbolicLink()) {
          symlinked = true;
          break;
        }
      }
      if (symlinked) continue;
      const meta = lstatSync(full);
      if (!meta.isFile()) continue;
      const bytes = readFileSync(full);
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_VFS_TOTAL_BYTES) throw new Error('Bundle exceeds max byte limit');
      vfs.set(key, bytes);
    } catch (e) {
      // A seed may be SQL or JSON written in the manifest itself, which is no file's name, and a long one is
      // longer than a name can be: Linux allows 255 bytes between two slashes.
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'ENAMETOOLONG') continue;
      throw e;
    }
  }
  return vfs;
}

function collectSeedKeys(backend, databases) {
  const keys = [];
  if (typeof backend?.entry === 'string') keys.push(backend.entry);
  for (const cfg of Array.isArray(databases) ? databases : []) {
    if (!cfg || typeof cfg !== 'object') continue;
    if (typeof cfg.file === 'string') keys.push(cfg.file);
    if (typeof cfg.seedSql === 'string') keys.push(cfg.seedSql);
    if (typeof cfg.seedJson === 'string') keys.push(cfg.seedJson);
    for (const {file} of declaredMigrations(cfg)) if (file) keys.push(file);
  }
  return keys;
}

function vfsToZippObject(vfs, stripPrefix = '') {
  const out = Object.create(null);
  const prefix = stripPrefix ? normalizeVfsKey(stripPrefix) + '/' : '';
  for (const [k, bytes] of vfs.entries()) {
    if (/\.(?:db|sqlite3?)(?:-wal|-shm|-journal)?$/i.test(k)) continue;
    const targetKey = prefix && k.startsWith(prefix) ? k.slice(prefix.length) : k;
    // Detect binary vs UTF-8 text cleanly
    let isBinary = false;
    const sample = Math.min(bytes.byteLength, 512);
    for (let i = 0; i < sample; i++) {
      if (bytes[i] === 0) {
        isBinary = true;
        break;
      }
    }
    out[targetKey] = isBinary ? {base64: bytes.toString('base64')} : bytes.toString('utf8');
  }
  return out;
}

function resolveContainerEngineDir(root, engineBase) {
  const candidates = [
    // Shared runtime install (FormLogic's resources/softn-native/wasm/container/) first
    fileURLToPath(new URL('./wasm/container', import.meta.url)),
    root ? join(root, 'wasm/container') : '',
    process.env.SOFTN_CONTAINER_ENGINES_DIR || '',
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/@softn/container/dist/runtime/engines'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (!existsSync(dir)) continue;
    if (!engineBase || (existsSync(join(dir, `${engineBase}.wasm`)) && existsSync(join(dir, `${engineBase}.glue.js`)))) {
      return dir;
    }
  }
  return null;
}

const loadedEngines = new Map();

async function loadZippSandboxEngine(runtime, root) {
  const rt = runtime.toLowerCase();
  if (rt === 'javascript' || rt === 'js' || rt === 'python' || rt === 'py') {
    if (!loadedEngines.has('core')) {
      const localGlue = fileURLToPath(new URL('./wasm/zipp_wasm.mjs', import.meta.url));
      const localWasm = fileURLToPath(new URL('./wasm/zipp_wasm_bg.wasm', import.meta.url));
      let glueFile = localGlue;
      let wasmFile = localWasm;
      if (!existsSync(glueFile) || !existsSync(wasmFile)) {
        const candidates = [
          root ? join(root, 'wasm') : '',
          process.env.SOFTN_CORE_WASM_DIR || '',
          resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/@softn/core/wasm-zipp'),
        ].filter(Boolean);
        for (const dir of candidates) {
          const g = existsSync(join(dir, 'zipp_wasm.mjs')) ? join(dir, 'zipp_wasm.mjs') : join(dir, 'zipp_wasm.js');
          const w = join(dir, 'zipp_wasm_bg.wasm');
          if (existsSync(g) && existsSync(w)) {
            glueFile = g;
            wasmFile = w;
            break;
          }
        }
      }
      if (!existsSync(glueFile) || !existsSync(wasmFile)) {
        throw new Error('Missing core ZIPP WASM engine files (zipp_wasm.mjs / zipp_wasm_bg.wasm)');
      }
      const coreZipp = await import(pathToFileURL(glueFile).href);
      coreZipp.initSync({module: readFileSync(wasmFile)});
      const profile = JSON.parse(coreZipp.zippProfile());
      if (!Array.isArray(profile.features) || !profile.features.includes('safe-sandbox')) {
        throw new Error('ZIPP sandbox profile missing');
      }
      loadedEngines.set('core', coreZipp);
    }
    return loadedEngines.get('core');
  }

  const engineBase =
    rt === 'php' ? 'zipp-php' : rt === 'typescript' || rt === 'ts' ? 'zipp-typescript' : rt === 'rust' ? 'zipp-rust' : null;
  if (!engineBase) throw new Error(`Unsupported container backend runtime: ${runtime}`);
  if (loadedEngines.has(engineBase)) return loadedEngines.get(engineBase);

  const dir = resolveContainerEngineDir(root, engineBase);
  if (!dir) throw new Error(`ZIPP WASM engine directory for ${engineBase} is not installed`);
  const wasmFile = join(dir, `${engineBase}.wasm`);
  const glueFile = join(dir, `${engineBase}.glue.js`);
  if (!existsSync(wasmFile) || !existsSync(glueFile)) {
    throw new Error(`Missing ZIPP WASM engine files for ${engineBase}`);
  }
  const mod = await import(pathToFileURL(glueFile).href);
  mod.initSync({module: readFileSync(wasmFile)});
  const profile = JSON.parse(mod.zippProfile());
  if (!Array.isArray(profile.features) || !profile.features.includes('safe-sandbox')) {
    throw new Error(`ZIPP ${engineBase} engine does not report safe-sandbox profile`);
  }
  loadedEngines.set(engineBase, mod);
  return mod;
}

function parseCookieHeader(cookieStr) {
  const out = Object.create(null);
  if (!cookieStr) return out;
  for (const part of String(cookieStr).split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') out[k] = v;
  }
  return out;
}

function atomicWriteJson(filePath, content) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, content, {mode: 0o600});
    renameIntoPlace(tmp, filePath);
  } catch (err) {
    try { rmSync(tmp, {force: true}); } catch {}
    throw err;
  }
}

function checkContainerRateLimit({data, manifest, request, markLimited}) {
  const declaredLimit = manifest.config?.server?.requestsPerMinute;
  const perMinute = Number.isInteger(declaredLimit) && declaredLimit >= 0 ? declaredLimit : 120;
  if (perMinute === 0) return false;
  const rateFile = join(data, 'container-rate.sqlite');
  assertNoSymlinkWithSidecars(rateFile);
  const db = new DatabaseSync(rateFile, {allowExtension: false, limits: SQL_LIMITS});
  try {
    try { chmodSync(rateFile, 0o600); } catch {}
    db.exec('PRAGMA busy_timeout=3000');
    switchToWal(db);
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA max_page_count=4096;');
    db.exec('CREATE TABLE IF NOT EXISTS _request_limits(ip TEXT PRIMARY KEY, minute INTEGER NOT NULL, count INTEGER NOT NULL) STRICT');
    const rateKey = typeof request.rate_key === 'string' && request.rate_key ? request.rate_key : request.client_ip || '0.0.0.0';
    const minute = Math.floor(Date.now() / 60000);
    const ip = createHash('sha256').update(rateKey).digest('hex');
    db.exec('BEGIN IMMEDIATE');
    let row;
    try {
      db.prepare('DELETE FROM _request_limits WHERE minute < ?').run(minute - 1);
      db.prepare(
        'INSERT INTO _request_limits VALUES(?,?,1) ON CONFLICT(ip) DO UPDATE SET count=CASE WHEN minute=excluded.minute THEN count+1 ELSE 1 END,minute=excluded.minute'
      ).run(ip, minute);
      row = db.prepare('SELECT count FROM _request_limits WHERE ip=?').get(ip);
      db.exec('COMMIT');
    } catch (txErr) {
      try { db.exec('ROLLBACK'); } catch {}
      throw txErr;
    }
    if (row && Number(row.count) > perMinute) {
      markLimited?.(minute, ip);
      return true;
    }
    return false;
  } finally {
    db.close();
  }
}

const PUBLIC_PHP_ROOTS = new Set(['public', 'www', 'web', 'static', 'dist', 'build', 'assets']);

function isPrivatePhpDir(rel, backend, frontendRoot = '') {
  const lower = rel.toLowerCase();
  const entry = typeof backend?.entry === 'string' ? normalizeVfsKey(backend.entry).toLowerCase() : '';
  if (entry && lower === entry) return false;
  if (
    /^(?:server|backend|private|db|database|migrations)\//.test(lower) ||
    /(?:^|\/)\./.test(lower)
  ) {
    return true;
  }
  const root = typeof backend?.root === 'string' ? normalizeVfsKey(backend.root).toLowerCase() : '';
  if (root && (lower === root || lower.startsWith(`${root}/`))) return true;
  const feRoot = typeof frontendRoot === 'string' ? normalizeVfsKey(frontendRoot).toLowerCase() : '';
  if (feRoot && !lower.startsWith(`${feRoot}/`)) return true;
  // Mirror Rust host: if `backend.entry` lives in a non-public directory (e.g. `api/router.php`),
  // prevent direct HTTP execution of sibling helper PHP scripts in that directory.
  const entrySlash = entry.lastIndexOf('/');
  if (entrySlash > 0) {
    const entryDir = entry.slice(0, entrySlash);
    if (entryDir !== feRoot && !PUBLIC_PHP_ROOTS.has(entryDir) && lower.startsWith(`${entryDir}/`)) {
      return true;
    }
  }
  return false;
}

// A `<Files name>` wildcard (`*` any run, `?` any one character), by any case, as a matcher with
// the `test(name)` a RegExp has. It was a RegExp of `.*` runs, which JavaScript's engine runs by
// backtracking: `<Files "*a*a*a*a*b">` took over a minute against one 400-character segment of a
// request's path, a path anybody may send. This matches in time bounded by the pattern's length
// times the name's (each `*` is tried again only from the last one met), as the Rust host's
// engine runs it without backtracking.
function htaccessGlobToRegExp(glob) {
  const pattern = Array.from(String(glob).toLowerCase());
  return {
    test(text) {
      const name = Array.from(String(text).toLowerCase());
      let p = 0;
      let n = 0;
      let star = -1;
      let resume = 0;
      while (n < name.length) {
        if (p < pattern.length && (pattern[p] === '?' || pattern[p] === name[n])) {
          p++;
          n++;
        } else if (p < pattern.length && pattern[p] === '*') {
          star = p++;
          resume = n;
        } else if (star >= 0) {
          p = star + 1;
          n = ++resume;
        } else {
          return false;
        }
      }
      while (p < pattern.length && pattern[p] === '*') p++;
      return p === pattern.length;
    },
  };
}

// Sections whose condition the host does not evaluate.
const UNEVALUATED_HTACCESS_SECTIONS = new Set(['if', 'elseif', 'else']);
// The largest .htaccess that is read, and the most denies kept from one (the directory's own
// and its blocks' together). Past either, nobody has anything under the directory: see
// HTACCESS_CLOSED. The Rust host has the same two limits (MAX_HTACCESS_BYTES, MAX_HTACCESS_DENY).
const MAX_HTACCESS_BYTES = 64 * 1024;
const MAX_HTACCESS_DENY = 64;
// The most RewriteRule and RedirectMatch lines read from one .htaccess and the most RewriteCond
// lines read before one RewriteRule (past either, the directory is closed too), and how many
// times the rewrite rules are run over one request: the Rust host's MAX_HTACCESS_RULES,
// MAX_HTACCESS_CONDS and MAX_HTACCESS_PASSES.
const MAX_HTACCESS_RULES = 256;
const MAX_HTACCESS_CONDS = 64;
const MAX_HTACCESS_PASSES = 4;
// The longest <Files>, <Files ~> or <FilesMatch> pattern read, in bytes, as the Rust host
// (MAX_HTACCESS_FILES_PATTERN_BYTES) and the browser's reader count it. A longer one closes the
// directory too.
const MAX_HTACCESS_FILES_PATTERN_BYTES = 512;

// What Rust's `char::is_whitespace` is true of, which is where the Rust host cuts a line
// into words: JavaScript's `\s` without the byte-order mark and with U+0085.
const isApacheSpace = ch => ch.codePointAt(0) !== 0xfeff && /[\s\u0085]/.test(ch);
// Lower and upper case as Apache (and Rust's `to_ascii_lowercase`) takes them: of A to Z only.
const asciiLower = text => text.replace(/[A-Z]/g, c => c.toLowerCase());
const asciiUpper = text => text.replace(/[a-z]/g, c => c.toUpperCase());

// A line's words as Apache takes them: apart at spaces, with quotes holding one together
// and, inside double quotes, a backslash taking the next character as it is. The Rust
// host's `tokenize_apache_line`.
function tokenizeApacheLine(line) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let hasToken = false;
  const chars = Array.from(String(line));
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        if (i + 1 < chars.length) cur += chars[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      hasToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
    } else if (isApacheSpace(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
    } else {
      cur += ch;
      hasToken = true;
    }
  }
  if (hasToken) tokens.push(cur);
  return tokens;
}

// Whether a line is `Deny from all` or `Require all denied`: by its words, in any case and
// with any run of spaces and tabs between them, as Apache reads a directive. (It was matched
// with `\b` after the last word, which took `Deny from all.example.com` for a deny.)
function isApacheDenyAll(line) {
  const words = line.split(/[ \t]+/).filter(Boolean).slice(0, 3).map(asciiLower);
  const said = words.join(' ');
  return words.length === 3 && (said === 'deny from all' || said === 'require all denied');
}

// The methods a deny is for: every one (`null`), or the ones the <Limit> or <LimitExcept> it
// sits in says. Names are kept as Apache knows them: as written (it matches them by case),
// and HEAD as GET (to Apache they are one method). A <Limit> that names no method is one
// Apache refuses to load; it is read as naming them all.
const apacheMethod = name => (name === 'HEAD' ? 'GET' : name);
function denyMethodsOfSection(except, args) {
  const methods = tokenizeApacheLine(args).map(apacheMethod);
  if (!except && methods.length === 0) return null;
  return {except, methods};
}
const denyMethodsKey = scope => (scope ? JSON.stringify([scope.except, scope.methods]) : 'all');

// Whether a deny is for a request made with `method`, taken in upper case, which is how the
// host goes on to serve it. A caller that does not say how the request was made is refused
// what any method is refused.
function denyApplies(scope, method) {
  if (!scope || typeof method !== 'string') return true;
  const listed = scope.methods.includes(apacheMethod(asciiUpper(method)));
  return scope.except ? !listed : listed;
}

// A rules file that cannot be read in full, holds more denies, rewrite rules, RedirectMatch
// lines or conditions than are kept, or a <Files> pattern longer than is read, or whose sections
// do not match up or have a tag Apache does not read, says who may not have what and cannot be
// asked: nobody has anything under it. It used to be passed over, or read
// as far as it went, which let through what the rest refused. The Rust host reads such a file
// the same way (`ParsedHtaccess::closed`).
const HTACCESS_CLOSED = Object.freeze({
  dirPrefix: '',
  rewriteEngine: false,
  rewriteBase: null,
  denyAll: Object.freeze([null]),
  denyFiles: Object.freeze([]),
  redirectMatches: Object.freeze([]),
  rules: Object.freeze([]),
});

// The section tag a line of an .htaccess is, if it starts as one does (with `<` and a letter, or
// with `</`): `{closing, name, args}` for `<Name args>`, `<Name>` or `</Name>`, with the
// lower-cased name and what sits between it and the `>`. 'malformed' for a line that starts as
// a tag does and is not one Apache reads, which it answers with 500 for everything under the
// directory: an opening tag whose name runs into its arguments or that does not end with its
// `>` (`<Files "secret.txt"`), or a closing tag that is not `</Name>` alone (`</Files >`,
// `</Files`). Apache passes over words after a tag's `>` after some tags and not others; here a
// tag is its whole line, and they are malformed too. The Rust host's `parse_apache_section_tag`.
function parseHtaccessSectionTag(line) {
  if (line.startsWith('</')) {
    const close = /^<\/([A-Za-z]+)>$/.exec(line);
    return close ? {closing: true, name: close[1].toLowerCase(), args: ''} : 'malformed';
  }
  const open = /^<([A-Za-z]+)([\s\S]*)$/.exec(line);
  if (!open) return null;
  // The name, then its `>`, or a space and the arguments and then the `>` that ends the line.
  const afterName = open[2];
  if (afterName !== '>' && !(isApacheSpace(afterName[0] ?? '') && afterName.endsWith('>'))) return 'malformed';
  return {closing: false, name: open[1].toLowerCase(), args: afterName.slice(0, -1).trim()};
}

// The pattern of a <Files>/<FilesMatch> header, unquoted, and whether it is a regular expression:
// `<FilesMatch regex>` and `<Files ~ regex>` hold one, `<Files name>` a wildcard name. The Rust
// host's `files_block_pattern`.
function filesBlockPattern(name, args) {
  const unquote = s => s.trim().replace(/^["']+|["']+$/g, '');
  const tilde = name === 'files' && /^~\s/.test(args);
  return {pattern: unquote(tilde ? args.slice(1) : args), isRegex: name === 'filesmatch' || tilde};
}

// The matcher for a <Files>/<FilesMatch> pattern, by any case. Null when it does not compile.
function compileFilesBlockMatcher({pattern, isRegex}) {
  if (!isRegex) return htaccessGlobToRegExp(pattern);
  if (hasCatastrophicQuantifierShape(pattern)) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

// Detect shapes that can trigger catastrophic backtracking in JS RegExp (nested quantifiers
// even with escaped character classes like `(\w+)+` or nested groups `((a+))+`, or repeated
// alternations like `(a|aa)+` / `(.*|.)+`).
function hasCatastrophicQuantifierShape(pattern) {
  let depth = 0;
  let inClass = false;
  const groupHasQuant = [];
  const groupHasAlt = [];
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === '(') {
      depth++;
      groupHasQuant.push(false);
      groupHasAlt.push(false);
      continue;
    }
    if (ch === '|' && depth > 0) {
      groupHasAlt[depth - 1] = true;
      continue;
    }
    if (ch === ')') {
      if (depth > 0) {
        const innerQuant = groupHasQuant.pop();
        const innerAlt = groupHasAlt.pop();
        depth--;
        const next = pattern[i + 1];
        const isQuantified = next === '*' || next === '+' || next === '{';
        if (isQuantified && (innerQuant || innerAlt)) return true;
        if (depth > 0 && (innerQuant || isQuantified)) {
          groupHasQuant[depth - 1] = true;
        }
      }
      continue;
    }
    if ((ch === '*' || ch === '+' || ch === '{') && depth > 0) {
      groupHasQuant[depth - 1] = true;
    }
  }
  // Reject adjacent unbounded wildcard quantifiers (e.g. `.*.*`, `.+.+`, `.*.+`) that cause polynomial backtracking.
  if (/\.[*+]\??\.[*+]/.test(pattern)) return true;
  return false;
}

// A RewriteRule, RewriteCond or RedirectMatch pattern as the Rust host's `compile_apache_regex`
// takes one: up to 1024 bytes, matched by case unless `nocase`. Null for one that does not
// compile here or has the shape above; its line is then not read, as one the Rust host cannot
// compile is not. (The two engines differ at the edges: a look-around compiles only here.)
function compileApacheRegex(pattern, nocase) {
  if (Buffer.byteLength(pattern) > 1024 || hasCatastrophicQuantifierShape(pattern)) return null;
  try {
    return new RegExp(pattern, nocase ? 'i' : '');
  } catch {
    return null;
  }
}

// What a RedirectMatch's first word says, as the Rust host reads it: the status it gives, and
// where its pattern is. A keyword, or a status from 300 to 599, comes before the pattern; any
// other word is the pattern itself, with 302.
const REDIRECT_KEYWORDS = new Map([['permanent', 301], ['temp', 302], ['seeother', 303], ['gone', 410]]);
function redirectMatchStatus(word) {
  const keyword = REDIRECT_KEYWORDS.get(asciiLower(word));
  if (keyword) return {status: keyword, patternAt: 2};
  const code = /^\+?[0-9]+$/.test(word) ? Number(word) : NaN;
  return code >= 300 && code <= 599 ? {status: code, patternAt: 2} : {status: 302, patternAt: 1};
}

// The status of a RewriteRule's `[R=…]` (given in upper case): PERMANENT, TEMP, or one from
// 300 to 399; 302 for anything else.
function redirectFlagStatus(value) {
  if (value === 'PERMANENT') return 301;
  if (value === 'TEMP') return 302;
  const code = /^\+?[0-9]+$/.test(value) ? Number(value) : NaN;
  return code >= 300 && code < 400 ? code : 302;
}

// The flags of a RewriteRule or RewriteCond (`[L,QSA]`), each as written.
const htaccessFlags = token => (token ?? '').replace(/^\[+/, '').replace(/\]+$/, '').split(',').map(flag => flag.trim());

// One .htaccess, the one in `dirPrefix`: the directory's own denies (`denyAll`, each the
// methods it is for), its <Files>/<FilesMatch> blocks' (`denyFiles`, each a matcher and its
// methods), its RedirectMatch lines and its rewrite rules. The Rust host's
// `parse_htaccess_file` reads the same file to the same rules, and
// tests/container-backend.test.mjs holds the two to the same cases.
function parseHtaccessFile(rawBuf, dirPrefix = '') {
  // By the file's own size: read as text, bytes that are not UTF-8 are longer than they were.
  if (rawBuf.length > MAX_HTACCESS_BYTES) return HTACCESS_CLOSED;
  const out = {
    dirPrefix: normalizeVfsKey(dirPrefix),
    rewriteEngine: false,
    rewriteBase: null,
    denyAll: [],
    denyFiles: [],
    redirectMatches: [],
    rules: [],
  };
  // The RewriteCond lines read since the last RewriteRule, which are that rule's conditions.
  let pendingConds = [];
  // The <Files>/<FilesMatch> block being read: its matcher and the methods its denies are
  // for. Being inside the block is kept apart from having a matcher, because a pattern that
  // does not compile here (shaped like one that backtracks without end, or not a pattern)
  // still opens a block. Its lines must not be read as the directory's own: `Require all denied`
  // under Drupal's stock <FilesMatch> would then refuse every request, the entry script
  // included. Such a block denies nothing instead. What it would have named cannot be
  // worked out, and the paths the host keeps private do not depend on .htaccess.
  let block = null;
  // How deep the line sits in <If>, <ElseIf> and <Else>, whose condition is not evaluated
  // here. Their lines are skipped: a deny for some requests is not a deny for all.
  let unevaluatedDepth = 0;
  // The <Limit>/<LimitExcept> sections the line sits in. A deny inside one is for the methods
  // it names (it used to be dropped, and then it was for nobody). Apache does not let them
  // nest; where they do, the deny is read as one for every method.
  const limits = [];
  const tooMany = pending => out.denyAll.length + out.denyFiles.length + pending > MAX_HTACCESS_DENY;
  // So do more RewriteRule or RedirectMatch lines than are kept, or more RewriteCond lines
  // before one rule: any of them could refuse a request (`[F]`, `RedirectMatch 403`) or keep one
  // from a rule that would. They are counted as they are read, compiled or not, so that the
  // Rust host, whose pattern engine compiles some patterns this one does not and the other way
  // round, closes the directory at the same line.
  let rewriteRulesRead = 0;
  let redirectMatchesRead = 0;
  // The sections the line sits in, by name, the innermost last. Apache will not load a file
  // whose sections do not match up (one closed that is not the innermost open, or one left open
  // at the end) and answers 500 for everything under the directory. Read as far as it went, a
  // block left open denied nothing, and what followed a stray closing tag was read as though it
  // were outside its section: such a file refuses everything here instead. So does one with a
  // tag Apache does not read (`</Files >`, `<Files "secret.txt"`), which was taken for the tag it
  // looks like.
  const sections = [];
  for (const rawLine of rawBuf.toString('utf8').split(/\r?\n/)) {
    // What Rust's `trim` takes off is taken off here too (U+0085, with the byte-order mark
    // that only JavaScript's does), so that a line is the same line to both hosts.
    const line = rawLine.replace(/^[\s\u0085]+|[\s\u0085]+$/g, '');
    if (!line || line.startsWith('#')) continue;
    const tag = parseHtaccessSectionTag(line);
    if (tag === 'malformed') return HTACCESS_CLOSED;
    if (tag) {
      if (!tag.closing) sections.push(tag.name);
      else if (sections.pop() !== tag.name) return HTACCESS_CLOSED;
      if (UNEVALUATED_HTACCESS_SECTIONS.has(tag.name)) {
        unevaluatedDepth = tag.closing ? Math.max(0, unevaluatedDepth - 1) : unevaluatedDepth + 1;
      } else if (unevaluatedDepth > 0) {
        // Skipped with the rest of the section.
      } else if (tag.name === 'limit' || tag.name === 'limitexcept') {
        if (tag.closing) limits.pop();
        else limits.push(denyMethodsOfSection(tag.name === 'limitexcept', tag.args));
      } else if (tag.name === 'files' || tag.name === 'filesmatch') {
        if (!tag.closing) {
          // A pattern over the limit is not read, and what it would have named cannot be worked
          // out: nobody has anything under the directory. It used to be read as one that does
          // not compile, which denies nothing.
          const files = filesBlockPattern(tag.name, tag.args);
          if (Buffer.byteLength(files.pattern) > MAX_HTACCESS_FILES_PATTERN_BYTES) return HTACCESS_CLOSED;
          block = {matcher: compileFilesBlockMatcher(files), methods: []};
        } else {
          if (block && block.matcher) {
            for (const methods of block.methods) out.denyFiles.push({matcher: block.matcher, methods});
            if (tooMany(0)) return HTACCESS_CLOSED;
          }
          block = null;
        }
      }
      // <IfModule> and the like: the body applies as written.
      continue;
    }
    if (unevaluatedDepth > 0) continue;
    if (isApacheDenyAll(line)) {
      const methods = limits.length === 1 ? limits[0] : null;
      // Said twice (`Require all denied` and, for an older Apache, `Deny from all`) is said once.
      const kept = block ? block.methods : out.denyAll;
      if (!kept.some(other => denyMethodsKey(other) === denyMethodsKey(methods))) kept.push(methods);
      if (tooMany(block ? block.methods.length : 0)) return HTACCESS_CLOSED;
      continue;
    }
    // Nothing else is read inside a block or a method section.
    if (block || limits.length > 0) continue;

    const tokens = tokenizeApacheLine(line);
    if (tokens.length === 0) continue;
    const directive = asciiLower(tokens[0]);
    if (directive === 'rewriteengine' && tokens.length >= 2) {
      out.rewriteEngine = asciiLower(tokens[1]) === 'on';
    } else if (directive === 'rewritebase' && tokens.length >= 2) {
      out.rewriteBase = tokens[1];
    } else if (directive === 'redirectmatch' && tokens.length >= 2) {
      if (++redirectMatchesRead > MAX_HTACCESS_RULES) return HTACCESS_CLOSED;
      const {status, patternAt} = redirectMatchStatus(tokens[1]);
      const regex = patternAt < tokens.length ? compileApacheRegex(tokens[patternAt], false) : null;
      if (regex) out.redirectMatches.push({status, regex, target: tokens[patternAt + 1] ?? null});
    } else if (directive === 'rewritecond' && tokens.length >= 3) {
      if (pendingConds.length >= MAX_HTACCESS_CONDS) return HTACCESS_CLOSED;
      const negated = tokens[2].startsWith('!');
      const pattern = negated ? tokens[2].slice(1) : tokens[2];
      const flags = htaccessFlags(tokens[3]).map(asciiLower);
      const nocase = flags.includes('nc') || flags.includes('nocase');
      const orNext = flags.includes('or') || flags.includes('ornext');
      // A file test (`-f`, `-d` …) or a comparison (`=text`) is not a pattern.
      const test = ['-f', '-F', '-s', '-d', '-l', '-L'].includes(pattern) || pattern.startsWith('=');
      pendingConds.push({testString: tokens[1], pattern, regex: test ? null : compileApacheRegex(pattern, nocase), negated, nocase, orNext});
    } else if (directive === 'rewriterule' && tokens.length >= 3) {
      if (++rewriteRulesRead > MAX_HTACCESS_RULES) return HTACCESS_CLOSED;
      // A leading `!` negates the pattern (it is not a part of it): the rule is for a path the
      // pattern does not match, and its `$1`…`$9` are empty, as Apache reads it.
      const negated = tokens[1].startsWith('!');
      const rule = {regex: null, negated, substitution: tokens[2], conds: pendingConds, last: false, qsa: false, forbidden: false, gone: false, redirectStatus: null};
      let nocase = false;
      for (const flag of htaccessFlags(tokens[3]).map(asciiUpper)) {
        if (flag === 'L' || flag === 'LAST' || flag === 'END') rule.last = true;
        else if (flag === 'QSA' || flag === 'QSAPPEND') rule.qsa = true;
        else if (flag === 'NC' || flag === 'NOCASE') nocase = true;
        else if (flag === 'F' || flag === 'FORBIDDEN') rule.forbidden = rule.last = true;
        else if (flag === 'G' || flag === 'GONE') rule.gone = rule.last = true;
        else if (flag === 'R') rule.redirectStatus = 302;
        else if (flag.startsWith('R=')) rule.redirectStatus = redirectFlagStatus(flag.slice(2));
      }
      // A rule whose pattern does not compile is not read, and its conditions go with it.
      pendingConds = [];
      rule.regex = compileApacheRegex(negated ? tokens[1].slice(1) : tokens[1], nocase);
      if (rule.regex) out.rules.push(rule);
    }
  }
  if (sections.length > 0) return HTACCESS_CLOSED;
  return out;
}

// A condition's test string or a rule's substitution with the server variables in it put in,
// as the Rust host's `expand_apache_vars` puts them: the path, relative (REQUEST_FILENAME) and
// as asked (REQUEST_URI), the query, method, host and scheme, and a header (`%{HTTP:Name}`),
// but never the Cookie or an authorization. Any other variable is empty.
const UNREAD_HEADERS = new Set(['cookie', 'authorization', 'proxy-authorization']);
function expandApacheVars(text, {relPath, fullPath, query, method, host, https, headers}) {
  return text.replace(/%\{([^}]*)\}/g, (_, name) => {
    const upper = asciiUpper(name);
    if (upper === 'REQUEST_FILENAME') return relPath;
    if (upper === 'REQUEST_URI') return fullPath;
    if (upper === 'QUERY_STRING') return query;
    if (upper === 'REQUEST_METHOD') return method;
    if (upper === 'HTTP_HOST') return host;
    if (upper === 'HTTPS') return https ? 'on' : 'off';
    if (!upper.startsWith('HTTP:')) return '';
    const header = asciiLower(name.slice(5));
    return !UNREAD_HEADERS.has(header) && Object.hasOwn(headers, header) ? String(headers[header]) : '';
  });
}

// `$1`…`$9` (the rule's groups) and `%1`…`%9` (the last condition's) put into a substitution,
// as the Rust host's `apply_backrefs` puts them.
function applyBackrefs(text, ruleGroups, condGroups) {
  return text.replace(/([$%])([0-9])/g, (_, sigil, digit) => {
    const index = Number(digit);
    return index > 0 ? ((sigil === '$' ? ruleGroups : condGroups)[index - 1] ?? '') : '';
  });
}

const matchGroups = match => match.slice(1).map(group => group ?? '');

// What a bundle's .htaccess files make of a request for `pathname`, worked out as the Rust
// host's `evaluate_htaccess_chain` works it out: refused (`{refused: status}`), sent elsewhere
// (`{redirected: status, location}`), or rewritten, perhaps to itself (`{pathname, query}`).
// `request` holds what the rules' conditions read: the query, method, host, scheme and headers.
// A request is refused by a deny (403), a RedirectMatch to a status of 400 or more, or a
// RewriteRule `[F]` (403) or `[G]` (410): for the path asked for, and for each path the rules
// rewrite it to on the way.
function evaluateHtaccessChain(vfs, pathname, {query = '', method, host = 'localhost', https = false, headers = {}} = {}) {
  // Case-insensitive lookup index for `.htaccess` files so `.HTACCESS` / mixed-case directory names match reliably.
  const htaccessByLowerDir = new Map();
  for (const [k, buf] of vfs.entries()) {
    const lk = asciiLower(k);
    if (lk === '.htaccess') htaccessByLowerDir.set('', buf);
    else if (lk.endsWith('/.htaccess')) htaccessByLowerDir.set(lk.slice(0, -'/.htaccess'.length), buf);
  }
  // Each directory's rules, read once.
  const read = new Map();
  const rulesOf = dir => {
    const key = asciiLower(dir);
    if (!read.has(key)) {
      const rawBuf = htaccessByLowerDir.get(key);
      read.set(key, rawBuf ? parseHtaccessFile(rawBuf, dir) : null);
    }
    return read.get(key);
  };
  // The root's .htaccess and that of every directory on the path, the path itself among them:
  // a request for a directory is under that directory's rules.
  const dirsOn = path => {
    const dirs = [''];
    let acc = '';
    for (const seg of path.split('/').filter(Boolean)) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (rulesOf(acc)) dirs.push(acc);
    }
    return dirs;
  };
  let bundleDirs = null;
  const isBundleDir = rel => {
    const clean = normalizeVfsKey(rel);
    if (!clean) return true;
    if (!bundleDirs) {
      bundleDirs = new Set();
      for (const key of vfs.keys()) {
        for (let at = key.indexOf('/'); at >= 0; at = key.indexOf('/', at + 1)) if (at > 0) bundleDirs.add(key.slice(0, at));
      }
    }
    return bundleDirs.has(clean);
  };
  const methodName = typeof method === 'string' ? method : '';

  // The denies and RedirectMatch lines of every .htaccess a path is under.
  const checkAccess = path => {
    const segs = path.split('/').filter(Boolean);
    for (const dir of dirsOn(path)) {
      const ht = rulesOf(dir);
      if (!ht) continue;
      if (ht.denyAll.some(methods => denyApplies(methods, method))) return {refused: 403};
      if (ht.denyFiles.length > 0) {
        // A <Files> block names the file a request is mapped to. That is the last segment,
        // and it is also any segment before it that is a file: Apache stops there and hands
        // the rest to it as PATH_INFO, so `/db.inc/x` is `db.inc`.
        const denied = name => ht.denyFiles.some(({matcher, methods}) => denyApplies(methods, method) && matcher.test(name));
        if (segs.length > 0 && denied(segs[segs.length - 1])) return {refused: 403};
        let probe = '';
        for (const seg of segs.slice(0, -1)) {
          probe = probe ? `${probe}/${seg}` : seg;
          if (vfs.has(probe) && denied(seg)) return {refused: 403};
        }
      }
      for (const {status, regex, target} of ht.redirectMatches) {
        const match = regex.exec(path);
        if (!match) continue;
        if (status >= 400) return {refused: status};
        if (target !== null) return {redirected: status, location: applyBackrefs(target, matchGroups(match), [])};
      }
    }
    return null;
  };

  const trailingSlash = pathname.length > 1 && pathname.endsWith('/');
  const rel = normalizeVfsKey(pathname);
  let curPath = !rel ? '/' : trailingSlash ? `/${rel}/` : `/${rel}`;
  let curQuery = query;
  const blocked = checkAccess(curPath);
  if (blocked) return blocked;

  for (let pass = 0; pass < MAX_HTACCESS_PASSES; pass++) {
    const pathBeforePass = curPath;
    let rewroteAny = false;
    for (const dir of dirsOn(curPath)) {
      const ht = rulesOf(dir);
      if (!ht || !ht.rewriteEngine || ht.rules.length === 0) continue;
      // A directory's rules match the path below it, with no leading slash (ASCII case-insensitive dir match).
      const dirSlashes = ht.dirPrefix ? `/${ht.dirPrefix}/` : '/';
      const dirLowerSlashes = asciiLower(dirSlashes);
      const curLower = asciiLower(curPath);
      let localPath;
      if (!ht.dirPrefix) localPath = curPath.replace(/^\/+/, '');
      else if (curLower === `/${asciiLower(ht.dirPrefix)}`) localPath = '';
      else if (curLower.startsWith(dirLowerSlashes)) localPath = curPath.slice(dirSlashes.length);
      else continue;

      for (const rule of ht.rules) {
        // A rule is for a path its pattern matches, or for one it does not when it is negated,
        // which then has no groups: its `$1`…`$9` are empty.
        const match = rule.regex.exec(localPath);
        if (rule.negated ? match !== null : match === null) continue;
        const ruleGroups = match ? matchGroups(match) : [];
        const relPath =!ht.dirPrefix ? localPath : localPath ? `${ht.dirPrefix}/${localPath}` : ht.dirPrefix;
        const vars = {relPath, fullPath: curPath, query: curQuery, method: methodName, host, https, headers};

        // The conditions: each must hold, or one of a run joined by [OR].
        let condsHold = true;
        let condGroups = [];
        let inOr = false;
        let orHeld = false;
        for (const cond of rule.conds) {
          const tested = expandApacheVars(cond.testString, vars);
          let groups = [];
          let holds;
          if (cond.pattern === '-f' || cond.pattern === '-F' || cond.pattern === '-s') holds = vfs.has(normalizeVfsKey(tested));
          else if (cond.pattern === '-d') holds = isBundleDir(tested);
          else if (cond.pattern === '-l' || cond.pattern === '-L') holds = false;
          else if (cond.pattern.startsWith('=')) {
            const other = cond.pattern.slice(1);
            holds = cond.nocase ? asciiLower(tested) === asciiLower(other) : tested === other;
          } else {
            const condMatch = cond.regex ? cond.regex.exec(tested) : null;
            holds = condMatch !== null;
            if (condMatch) groups = matchGroups(condMatch);
          }
          const matched = cond.negated ? !holds : holds;
          if (matched && groups.length > 0) condGroups = groups;
          if (cond.orNext) {
            orHeld = inOr ? orHeld || matched : matched;
            inOr = true;
          } else {
            const term = inOr ? orHeld || matched : matched;
            inOr = false;
            orHeld = false;
            if (!term) {
              condsHold = false;
              break;
            }
          }
        }
        if (inOr && !orHeld) condsHold = false;
        if (!condsHold) continue;

        if (rule.forbidden) return {refused: 403};
        if (rule.gone) return {refused: 410};
        if (rule.substitution === '-') {
          if (rule.last) break;
          continue;
        }
        // The variables go in before the groups, so that a group holding `%{HTTP:…}` stays text.
        const expanded = applyBackrefs(expandApacheVars(rule.substitution, vars), ruleGroups, condGroups);
        const queryAt = expanded.indexOf('?');
        const subPath = queryAt >= 0 ? expanded.slice(0, queryAt) : expanded;
        const subQuery = queryAt >= 0 ? expanded.slice(queryAt + 1) : null;
        const nextQuery = subQuery === null ? curQuery : rule.qsa && curQuery ? (subQuery ? `${subQuery}&${curQuery}` : curQuery) : subQuery;
        if (rule.redirectStatus !== null) {
          return {redirected: rule.redirectStatus, location: nextQuery ? `${subPath}?${nextQuery}` : subPath};
        }
        const rawNext = subPath.startsWith('/')
          ? subPath
          : ht.rewriteBase !== null
            ? `${ht.rewriteBase.replace(/\/+$/, '')}/${subPath}`
            : `${dirSlashes}${subPath}`;
        const nextRel = normalizeVfsKey(rawNext);
        const nextPath = !nextRel ? '/' : rawNext.length > 1 && rawNext.endsWith('/') ? `/${nextRel}/` : `/${nextRel}`;
        const blockedNext = checkAccess(nextPath);
        if (blockedNext) return blockedNext;
        curPath = nextPath;
        curQuery = nextQuery;
        rewroteAny = true;
        if (ht.dirPrefix && !asciiLower(nextPath).startsWith(dirLowerSlashes)) {
          // Rewrote outside this subdirectory's scope; let the outer pass evaluate the destination chain.
          break;
        }
        localPath = ht.dirPrefix ? nextPath.slice(dirSlashes.length) : nextPath.replace(/^\/+/, '');
        if (rule.last) break;
      }
    }
    if (!rewroteAny || curPath === pathBeforePass) break;
  }
  return {pathname: curPath, query: curQuery};
}

// The status a bundle's .htaccess files refuse a request for `targetPath` with, or 0 when they
// do not refuse it. A request they rewrite or send elsewhere is not refused: this host routes
// it by the path it asks for (resolvePhpScript), where the Rust host follows the rewrite or
// answers the redirect.
function htaccessRefusal(vfs, targetPath, request) {
  return evaluateHtaccessChain(vfs, targetPath, request).refused ?? 0;
}

// Whether a bundle's .htaccess files refuse a request for `targetPath` made with `method`.
// A caller that does not say how the request was made is refused what any method is.
function isDeniedByHtaccess(vfs, targetPath, method) {
  return htaccessRefusal(vfs, targetPath, {method}) !== 0;
}

// The answer to a request the bundle's .htaccess refuses, with the status it refuses it with.
const HTACCESS_REFUSALS = new Map([
  [403, ['Forbidden.', 'forbidden']],
  [404, ['Endpoint not found.', 'not_found']],
  [410, ['Gone.', 'gone']],
]);
function htaccessRefusalResponse(status) {
  const [error, code] = HTACCESS_REFUSALS.get(status) ?? ['Refused.', 'refused'];
  return {
    status,
    headers: [['Content-Type', 'application/json; charset=utf-8']],
    bodyBase64: Buffer.from(JSON.stringify({error, code})).toString('base64'),
  };
}

function parseServerHostName(host) {
  const h = String(host || 'localhost').trim();
  if (!h) return 'localhost';
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(0, end + 1) : 'localhost';
  }
  const idx = h.indexOf(':');
  return (idx >= 0 ? h.slice(0, idx) : h) || 'localhost';
}

function resolvePhpScript(vfs, backend, targetPath, frontendRoot = '') {
  const rawRel = normalizeVfsKey(targetPath);
  const entry = normalizeVfsKey(backend.entry);
  const rawFeRoot = typeof frontendRoot === 'string' ? normalizeVfsKey(frontendRoot) : '';
  // Confine direct PHP execution inside frontendRoot when backend.entry lives in a subdirectory
  // (e.g. `public/index.php` or `backend/index.php`). When `backend.entry` is at archive root
  // (`index.php`) alongside a static `frontendRoot` (`public`), PHP scripts reside at root.
  const feRoot = rawFeRoot && (!entry || entry.includes('/')) ? rawFeRoot : '';
  const feRootLower = asciiLower(feRoot);
  const rawRelLower = asciiLower(rawRel);
  const rel = !feRoot || !rawRel
    ? rawRel
    : rawRelLower === feRootLower
      ? feRoot
      : rawRelLower.startsWith(`${feRootLower}/`)
        ? `${feRoot}${rawRel.slice(feRoot.length)}`
        : `${feRoot}/${rawRel}`;
  if (rel && vfs.has(rel)) {
    if (/\.(?:php|phtml)$/i.test(rel) && !isPrivatePhpDir(rel, backend, feRoot)) {
      return {script: rel, isEntryFallback: false};
    }
  }
  if (rel && vfs.has(`${rel}.php`) && !isPrivatePhpDir(`${rel}.php`, backend, feRoot)) {
    return {script: `${rel}.php`, isEntryFallback: false};
  }
  if (vfs.has(entry)) return {script: entry, isEntryFallback: true};
  return null;
}

/**
 * `migrationWatch` hears of each declared migration before it starts, when it finished and when a
 * database's are all applied (request-worker.mjs, for the runner's deadline). `lockWaitMs` is how
 * long to wait for another process that is preparing a database.
 */
export async function handleContainerRequest({root, bundle, data, manifest, config, request, hostContext = null, markLimited, migrationWatch = null, lockWaitMs}) {
  const backend = manifest.backend;
  const runtime = String(backend.runtime).toLowerCase();

  // When hosted inside FormLogic (`containerPrimaryDatabase: 'application.sqlite'`),
  // store the container's primary SQLite database at `private/data/application.sqlite`
  // so FormLogic's Data manager and backup/restore work natively on the app's tables.
  const primaryDbFile =
    config.containerPrimaryDatabase === 'application.sqlite'
      ? join(data, 'application.sqlite')
      : null;

  if (checkContainerRateLimit({data, manifest, request, markLimited})) {
    return {
      status: 429,
      headers: [['Content-Type', 'application/json; charset=utf-8']],
      bodyBase64: Buffer.from(JSON.stringify({error: 'Too many requests.', code: 'rate_limited'})).toString('base64'),
    };
  }

  // /api/meta answers host diagnostics directly for setup.php and health checks,
  // validating the container backend entry and seeding declared SQLite databases.
  if (request.path === '/api/meta' && request.method === 'GET') {
    const vfs = loadSelectedBundleVfs(bundle, collectSeedKeys(backend, manifest.databases));
    const entryKey = normalizeVfsKey(backend.entry);
    if (!vfs.has(entryKey)) {
      throw new Error(`Container backend entry not found: ${backend.entry}`);
    }
    const sqlManager = new NodeSqlManager({
      dbDir: join(data, 'databases'),
      databases: manifest.databases || [],
      vfs,
      bundleDir: bundle,
      primaryDbFile,
      migrationWatch,
      lockWaitMs,
      phpStrings: runtime === 'php',
    });
    try {
      sqlManager.preseedAll();
      // What setup and an update ask for first, before any visitor: the time to have old text put right.
      if (runtime === 'php') for (const cfg of sqlManager.databases) sqlManager.open(cfg.file || `${cfg.name}.db`);
    } finally {
      sqlManager.dispose();
    }
    return {
      isMeta: true,
      status: 200,
      body: {
        development: config.development === true,
        version: String(manifest.version || '0.0.0'),
        runtime: 'zipp-wasm-container',
        backendRuntime: runtime,
        appId: manifest.id || config.appId || 'softn-app',
      },
    };
  }

  const needsFullVfs = runtime === 'php' || runtime === 'rust';
  const vfs = needsFullVfs
    ? loadBundleVfs(bundle)
    : loadSelectedBundleVfs(bundle, collectSeedKeys(backend, manifest.databases));
  const entryKey = normalizeVfsKey(backend.entry);
  if (!vfs.has(entryKey)) {
    throw new Error(`Container backend entry not found: ${backend.entry}`);
  }

  const sqlManager = new NodeSqlManager({
    dbDir: join(data, 'databases'),
    databases: manifest.databases || [],
    vfs,
    bundleDir: bundle,
    primaryDbFile,
    migrationWatch,
    lockWaitMs,
    phpStrings: runtime === 'php',
  });

  try {
    sqlManager.preseedAll();
    const sqlBridge = sqlManager.createZippBridge();
    const engineMod = await loadZippSandboxEngine(runtime, root);

    const method = String(request.method || 'GET').toUpperCase();
    const path = String(request.path || '/');
    const queryString =
      typeof request.queryString === 'string'
        ? request.queryString
        : typeof request.query === 'string'
          ? request.query.replace(/^\?/, '')
          : request.query && typeof request.query === 'object'
            ? new URLSearchParams(Object.entries(request.query).map(([k, v]) => [k, String(v ?? '')])).toString()
            : '';
    const rawHeaders = request.headers;
    const headers = Object.create(null);
    const headerEntries = Array.isArray(rawHeaders)
      ? rawHeaders.filter(pair => Array.isArray(pair) && pair.length >= 2)
      : rawHeaders && typeof rawHeaders === 'object'
        ? Object.entries(rawHeaders)
        : [];
    for (const [k, v] of headerEntries) {
      const lower = String(k).toLowerCase();
      // Reject non-token header names (including underscores, which CGI/PHP collapse to `_`
      // just like hyphens, allowing `x_formlogic_user_id` to spoof `HTTP_X_FORMLOGIC_USER_ID`).
      if (!/^[a-z0-9-]+$/.test(lower)) continue;
      if (lower.startsWith('x-formlogic-') || lower === 'x-formlogic') continue;
      if (typeof v === 'string') headers[lower] = v;
    }
    const verifiedContext = hostContext && typeof hostContext === 'object' && !Array.isArray(hostContext) ? hostContext : null;
    const hostEnv = {};
    if (Array.isArray(manifest.databases) && manifest.databases.length > 0 && manifest.databases[0]?.file) {
      hostEnv.SOFTN_DB_PATH = String(manifest.databases[0].file);
    }
    if (verifiedContext) {
      const serialized = JSON.stringify(verifiedContext);
      headers['x-formlogic-context'] = serialized;
      hostEnv.FORMLOGIC_CONTEXT = serialized;
      hostEnv.SOFTN_HOST_CONTEXT = serialized;
      if (verifiedContext.userId !== undefined && verifiedContext.userId !== null) {
        headers['x-formlogic-user-id'] = String(verifiedContext.userId);
        hostEnv.FORMLOGIC_USER_ID = String(verifiedContext.userId);
      }
      if (verifiedContext.roleId !== undefined && verifiedContext.roleId !== null) {
        headers['x-formlogic-role-id'] = String(verifiedContext.roleId);
        hostEnv.FORMLOGIC_ROLE_ID = String(verifiedContext.roleId);
      }
      if (verifiedContext.userRole !== undefined && verifiedContext.userRole !== null) {
        headers['x-formlogic-user-role'] = String(verifiedContext.userRole);
        hostEnv.FORMLOGIC_USER_ROLE = String(verifiedContext.userRole);
      }
      if (typeof verifiedContext.authenticated === 'boolean') {
        headers['x-formlogic-authenticated'] = verifiedContext.authenticated ? '1' : '0';
        hostEnv.FORMLOGIC_AUTHENTICATED = verifiedContext.authenticated ? '1' : '0';
      } else {
        hostEnv.FORMLOGIC_AUTHENTICATED = '0';
      }
      if (typeof verifiedContext.appId === 'string' && verifiedContext.appId) {
        headers['x-formlogic-app-id'] = verifiedContext.appId;
        hostEnv.FORMLOGIC_APP_ID = verifiedContext.appId;
      }
    } else {
      hostEnv.FORMLOGIC_AUTHENTICATED = '0';
    }
    // Never let manifest.backend.env spoof host-verified FORMLOGIC_* or SOFTN_* variables.
    const safeBackendEnv = {};
    if (backend.env && typeof backend.env === 'object' && !Array.isArray(backend.env)) {
      for (const [k, v] of Object.entries(backend.env)) {
        if (/^(?:FORMLOGIC_|SOFTN_)/i.test(k)) continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          safeBackendEnv[k] = String(v);
        }
      }
    }
    const bodyBytes =
      typeof request.bodyBase64 === 'string' && request.bodyBase64 !== ''
        ? Buffer.from(request.bodyBase64, 'base64')
        : request.body && typeof request.body === 'object' && Object.keys(request.body).length > 0
          ? Buffer.from(JSON.stringify(request.body), 'utf8')
          : Buffer.alloc(0);
    const bodyText = bodyBytes.toString('utf8');

    if (runtime === 'php') {
      const host = String(request.host || headers['host'] || 'localhost');
      const https = request.https === true;
      // What the bundle's .htaccess files refuse: the path asked for, and then the script that
      // path runs (`/config` runs config.php, which a <Files> block may name).
      const htaccessRequest = {query: queryString, method, host, https, headers};
      const sanitizeRedirect = loc => {
        const clean = String(loc || '').replace(/[\x00-\x1f\x7f]/g, '').trim();
        const low = clean.toLowerCase();
        if (!clean || low.startsWith('javascript:') || low.startsWith('data:') || low.startsWith('vbscript:')) return '/';
        if (clean.startsWith('//') || clean.startsWith('/\\') || clean.startsWith('\\')) return '/' + clean.replace(/^[/\\]+/, '');
        return clean;
      };
      const evalPath = evaluateHtaccessChain(vfs, path, htaccessRequest);
      if (evalPath.refused) return htaccessRefusalResponse(evalPath.refused);
      if (evalPath.redirected) {
        return {
          status: evalPath.redirected,
          headers: [['Location', sanitizeRedirect(evalPath.location)], ['Content-Type', 'text/plain; charset=utf-8']],
          bodyBase64: '',
        };
      }
      let effectivePath = evalPath.pathname || path;
      let effectiveQuery = evalPath.query ?? queryString;
      const frontendRoot = typeof manifest?.frontendRoot === 'string' ? manifest.frontendRoot : '';
      const feRootNorm = frontendRoot ? normalizeVfsKey(frontendRoot) : '';
      const phpFeRoot = feRootNorm && (!entryKey || entryKey.includes('/')) ? feRootNorm : '';
      // If PHP webroot lives inside `frontendRoot` (e.g. `public/`), also evaluate `public/.htaccess`
      // on the incoming path before front-controller fallback so rules inside `public/.htaccess` cannot be bypassed.
      if (phpFeRoot && !asciiLower(effectivePath).startsWith(`/${asciiLower(phpFeRoot)}/`) && asciiLower(effectivePath) !== `/${asciiLower(phpFeRoot)}`) {
        const scopedPath = `/${phpFeRoot}${effectivePath.startsWith('/') ? effectivePath : '/' + effectivePath}`;
        const evalScoped = evaluateHtaccessChain(vfs, scopedPath, {...htaccessRequest, query: effectiveQuery});
        if (evalScoped.refused) return htaccessRefusalResponse(evalScoped.refused);
        if (evalScoped.redirected) {
          return {
            status: evalScoped.redirected,
            headers: [['Location', sanitizeRedirect(evalScoped.location)], ['Content-Type', 'text/plain; charset=utf-8']],
            bodyBase64: '',
          };
        }
        if (evalScoped.pathname && evalScoped.pathname !== scopedPath) {
          effectivePath = evalScoped.pathname;
        }
        if (evalScoped.query !== undefined) {
          effectiveQuery = evalScoped.query;
        }
      }
      let resolvedScript = resolvePhpScript(vfs, backend, effectivePath, frontendRoot);
      if (!resolvedScript) {
        return {
          status: 404,
          headers: [['Content-Type', 'application/json; charset=utf-8']],
          bodyBase64: Buffer.from(JSON.stringify({error: 'Endpoint not found.', code: 'not_found'})).toString('base64'),
        };
      }
      let scriptToRun = resolvedScript.script;
      // Re-evaluate .htaccess on direct / extensionless PHP matches (e.g. `/config` -> `/config.php`)
      // in a bounded loop so chained rewrites cannot bypass `<Files>` deny rules, without running
      // on manifest `backend.entry` front-controller fallback.
      for (let pass = 0; pass < 8; pass += 1) {
        if (resolvedScript.isEntryFallback || '/' + scriptToRun === effectivePath) break;
        const evalScript = evaluateHtaccessChain(vfs, '/' + scriptToRun, {...htaccessRequest, query: effectiveQuery});
        if (evalScript.refused) return htaccessRefusalResponse(evalScript.refused);
        if (evalScript.redirected) {
          return {
            status: evalScript.redirected,
            headers: [['Location', sanitizeRedirect(evalScript.location)], ['Content-Type', 'text/plain; charset=utf-8']],
            bodyBase64: '',
          };
        }
        if (!evalScript.pathname || evalScript.pathname === '/' + scriptToRun) break;
        effectivePath = evalScript.pathname;
        effectiveQuery = evalScript.query ?? effectiveQuery;
        const nextResolved = resolvePhpScript(vfs, backend, effectivePath, frontendRoot);
        if (!nextResolved || nextResolved.script === scriptToRun) break;
        resolvedScript = nextResolved;
        scriptToRun = resolvedScript.script;
      }
      const vfsObj = vfsToZippObject(vfs);
      const overlayPath = join(data, 'php-overlay.json');
      const rawInitialOverlay = existsSync(overlayPath) && !lstatSync(overlayPath).isSymbolicLink() ? readFileSync(overlayPath, 'utf8') : '';
      const initialOverlay = sanitizePhpOverlayJson(rawInitialOverlay, entryKey);

      const contentType = headers['content-type'] || '';
      const originalUri = queryString ? `${path}?${queryString}` : path;
      // Every string the script is handed goes as its bytes (`phpBytes`, `phpText`): the body as
      // the bytes it is, and text as its UTF-8, as the Rust host and the browser's container hand
      // them. A form body is read by the engine itself, as PHP reads one (`a[]=1&a[]=2` an
      // array); the map of it this host also sent (with `a[]` as a key, and its values as text
      // the engine cut down to a byte a character) took the place of the engine's.
      const server = {
        REQUEST_METHOD: method,
        REQUEST_URI: phpText(originalUri),
        QUERY_STRING: phpText(effectiveQuery),
        SCRIPT_NAME: phpText(`/${scriptToRun}`),
        PHP_SELF: phpText(`/${scriptToRun}`),
        SCRIPT_FILENAME: phpText(`/${scriptToRun}`),
        DOCUMENT_ROOT: '/',
        SERVER_PROTOCOL: 'HTTP/1.1',
        SERVER_NAME: phpText(parseServerHostName(host)),
        HTTP_HOST: phpText(host),
        SERVER_PORT: https ? '443' : '80',
        HTTPS: https ? 'on' : '',
        REQUEST_SCHEME: https ? 'https' : 'http',
        REMOTE_ADDR: phpText(String(request.client_ip || '127.0.0.1')),
        CONTENT_TYPE: phpText(contentType),
        CONTENT_LENGTH: String(bodyBytes.byteLength),
      };
      for (const [k, v] of Object.entries(headers)) {
        if (k === 'host') continue;
        server[`HTTP_${k.toUpperCase().replace(/-/g, '_')}`] = phpText(v);
      }
      const cookies = Object.create(null);
      for (const [k, v] of Object.entries(parseCookieHeader(headers['cookie'] || ''))) cookies[phpText(k)] = phpText(v);
      const sapiReqJson = JSON.stringify({
        sapi: 'zipp-server',
        server,
        query: phpText(effectiveQuery),
        cookies,
        contentType: phpText(contentType),
        body: phpBytes(bodyBytes),
      });

      if (!engineMod.PhpApp) throw new Error('Loaded ZIPP PHP engine does not export PhpApp');
      const app = new engineMod.PhpApp();
      try {
        app.setInstructionBudget(INSTRUCTION_BUDGET);
        app.setSyncHostCapabilities([...ZIPP_SQL_CAPABILITIES]);
        app.addAppBridge('sql', sqlBridge);
        const mergedPhpEnv = {...safeBackendEnv, ...hostEnv};
        // As its bytes, like all the rest: a member's name in FORMLOGIC_CONTEXT came without its accents.
        if (Object.keys(mergedPhpEnv).length > 0) app.setEnv(Object.fromEntries(Object.entries(mergedPhpEnv).map(([k, v]) => [phpText(k), phpText(v)])));
        app.mountFiles(vfsObj);
        let startOverlay = initialOverlay;
        if (initialOverlay) {
          try {
            app.importOverlayJson(initialOverlay);
          } catch {
            // Not given to the app, so what it lacks was not deleted by it: only what it writes is saved.
            startOverlay = '';
          }
        }
        const raw = app.handleRequest(scriptToRun, sapiReqJson);
        const meta = JSON.parse(raw.metaJson || '{}');
        // A header the script set comes back a byte a character: sent as those characters,
        // `Zoë` went out as `ZoÃ«` and a download named café.txt was saved as cafÃ©.txt.
        const outHeaders = Array.isArray(meta.headers)
          ? meta.headers.map(pair => (Array.isArray(pair) ? pair.map(part => (typeof part === 'string' ? phpStringText(part) : part)) : pair))
          : [['Content-Type', 'text/html; charset=UTF-8']];
        const status = clampContainerStatus(meta.status);
        const bodyBase64 =
          method === 'HEAD' || status === 204 || status === 304
            ? ''
            : raw.bodyBase64 || Buffer.from(String(meta.body ?? ''), 'utf8').toString('base64');
        if (status < 500) {
          try {
            mergeAndPersistOverlay(overlayPath, startOverlay, app.exportOverlayJson(), k => isProtectedPhpOverlayPath(k, entryKey), Object.keys(vfsObj));
          } catch (err) {
            return filesNotKept(err, method);
          }
        }
        return {
          status,
          headers: outHeaders,
          bodyBase64,
        };
      } finally {
        try { app.free?.(); } catch {}
      }
    }

    if (runtime === 'javascript' || runtime === 'js' || runtime === 'typescript' || runtime === 'ts') {
      const lang = runtime === 'typescript' || runtime === 'ts' ? 'typescript' : 'javascript';
      const source = vfs.get(entryKey).toString('utf8');
      const engine = new engineMod.Engine();
      try {
        engine.setInstructionBudget(INSTRUCTION_BUDGET);
        engine.setSyncHostCapabilities([...ZIPP_SQL_CAPABILITIES]);
        if (typeof engine.addAppBridge === 'function') engine.addAppBridge('sql', sqlBridge);
        else engine.setAppBridge(sqlBridge);
        engine.initSource(`${JS_BACKEND_PRELUDE}\n${source}`, lang);
        const rawResp = engine.callFunction('__softnBackendDispatch', [
          JSON.stringify({method, path, query: queryString, headers, body: bodyText, ...(verifiedContext ? {context: verifiedContext} : {})}),
        ]);
        const parsed = JSON.parse(String(rawResp || '{}'));
        const status = clampContainerStatus(parsed.status);
        return {
          status,
          headers: Array.isArray(parsed.headers) ? parsed.headers : [['Content-Type', 'application/json; charset=utf-8']],
          bodyBase64: method === 'HEAD' || status === 204 || status === 304 ? '' : Buffer.from(String(parsed.body ?? ''), 'utf8').toString('base64'),
        };
      } finally {
        try { engine.free?.(); } catch {}
      }
    }

    if (runtime === 'python' || runtime === 'py') {
      const source = vfs.get(entryKey).toString('utf8');
      const engine = new engineMod.Engine();
      try {
        engine.setInstructionBudget(INSTRUCTION_BUDGET);
        engine.setSyncHostCapabilities([...ZIPP_SQL_CAPABILITIES]);
        if (typeof engine.addAppBridge === 'function') engine.addAppBridge('sql', sqlBridge);
        else engine.setAppBridge(sqlBridge);
        engine.initSource(`${PYTHON_BACKEND_PRELUDE}\n${source}`, 'python');
        const dispatch = engine.pythonCall || engine.callFunction;
        const reqPayload = JSON.stringify({method, path, query: queryString, headers, body: bodyText, ...(verifiedContext ? {context: verifiedContext} : {})});
        const sqlCacheParts = [];
        let sqlCacheBytes = 2;
        let parsed = {};
        for (let step = 0; step <= 512; step++) {
          const cacheJson = `[${sqlCacheParts.join(',')}]`;
          if (sqlCacheBytes > MAX_PYTHON_SQL_CACHE_BYTES) {
            throw new Error('Python backend exceeded SQL cache memory limit');
          }
          const rawResp = dispatch.call(engine, '__softn_backend_dispatch', [
            reqPayload,
            cacheJson,
          ]);
          parsed = JSON.parse(String(rawResp || '{}'));
          if (Array.isArray(parsed.__softn_sql_need)) {
            if (step >= 512) throw new Error('Python backend exceeded maximum SQL operations per request');
            const [op, a, b, c] = parsed.__softn_sql_need;
            try {
              const rawSql = sqlBridge.call(`sql.${op}`, [a ?? '', b ?? '', c ?? '']);
              const val = typeof rawSql === 'string' ? (rawSql ? JSON.parse(rawSql) : null) : (rawSql ?? null);
              const serializedEntry = JSON.stringify(val, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)) || 'null';
              const entrySize = Buffer.byteLength(serializedEntry, 'utf8');
              sqlCacheBytes += entrySize + (sqlCacheParts.length > 0 ? 1 : 0);
              if (sqlCacheBytes > MAX_PYTHON_SQL_CACHE_BYTES) {
                throw new Error('Python backend exceeded SQL cache memory limit');
              }
              sqlCacheParts.push(serializedEntry);
            } catch (sqlErr) {
              if (sqlErr instanceof Error && sqlErr.message.includes('SQL cache memory limit')) throw sqlErr;
              const errEntry = JSON.stringify({__sql_err: sqlErr instanceof Error ? sqlErr.message : String(sqlErr)});
              sqlCacheBytes += Buffer.byteLength(errEntry, 'utf8') + (sqlCacheParts.length > 0 ? 1 : 0);
              if (sqlCacheBytes > MAX_PYTHON_SQL_CACHE_BYTES) {
                throw new Error('Python backend exceeded SQL cache memory limit');
              }
              sqlCacheParts.push(errEntry);
            }
            continue;
          }
          break;
        }
        const status = clampContainerStatus(parsed.status);
        return {
          status,
          headers: Array.isArray(parsed.headers) ? parsed.headers : [['Content-Type', 'application/json; charset=utf-8']],
          bodyBase64: method === 'HEAD' || status === 204 || status === 304 ? '' : Buffer.from(String(parsed.body ?? ''), 'utf8').toString('base64'),
        };
      } finally {
        try { engine.free?.(); } catch {}
      }
    }

    if (runtime === 'rust') {
      const rootPrefix = typeof backend.root === 'string' ? normalizeVfsKey(backend.root) : '';
      const vfsObj = vfsToZippObject(vfs, rootPrefix);
      const relEntry = rootPrefix && entryKey.startsWith(`${rootPrefix}/`) ? entryKey.slice(rootPrefix.length + 1) : entryKey;
      const overlayPath = join(data, 'rust-overlay.json');
      const rawInitialOverlay = existsSync(overlayPath) && !lstatSync(overlayPath).isSymbolicLink() ? readFileSync(overlayPath, 'utf8') : '';
      const initialOverlay = sanitizeRustOverlayJson(rawInitialOverlay, relEntry);
      const bundleFiles = Object.keys(vfsObj);
      if (initialOverlay) {
        try {
          const ov = JSON.parse(initialOverlay);
          if (Array.isArray(ov.deleted)) {
            for (const d of ov.deleted) {
              if (typeof d === 'string' && !isProtectedRustSourcePath(d, relEntry)) delete vfsObj[d];
            }
          }
          if (ov.writes && typeof ov.writes === 'object') {
            for (const [k, b64] of Object.entries(ov.writes)) {
              if (typeof b64 === 'string' && !isProtectedRustSourcePath(k, relEntry)) vfsObj[k] = {base64: b64};
            }
          }
        } catch {}
      }
      const engine = new engineMod.Engine();
      try {
        engine.setInstructionBudget(BOOT_INSTRUCTION_BUDGET);
        engine.setSyncHostCapabilities([...ZIPP_SQL_CAPABILITIES]);
        if (typeof engine.addAppBridge === 'function') engine.addAppBridge('sql', sqlBridge);
        else engine.setAppBridge(sqlBridge);
        engine.initRustProject(vfsObj, relEntry, {
          mode: 'worker_boot',
          writableVfs: true,
          env: {...safeBackendEnv, ...hostEnv},
        });
        engine.setInstructionBudget(INSTRUCTION_BUDGET);
        const uri = queryString ? `${path}?${queryString}` : path;
        const rawResp = engine.rustDispatchRequest(JSON.stringify({method, uri, headers, body: bodyText}));
        const parsed = JSON.parse(String(rawResp || '{}'));
        const status = clampContainerStatus(parsed.status);
        if (status < 500) {
          try {
            if (typeof engine.exportRustOverlayJson === 'function') {
              // What changed since the program started, on top of the files put back above, and not the
              // whole of them: read as all there is, every request but the writer's own emptied the store.
              mergeAndPersistOverlay(overlayPath, '', engine.exportRustOverlayJson(), k => isProtectedRustSourcePath(k, relEntry), bundleFiles);
            }
          } catch (err) {
            return filesNotKept(err, method);
          }
        }
        return {
          status,
          headers: Array.isArray(parsed.headers) ? parsed.headers : [['Content-Type', 'application/json; charset=utf-8']],
          bodyBase64: method === 'HEAD' || status === 204 || status === 304 ? '' : Buffer.from(String(parsed.body ?? ''), 'utf8').toString('base64'),
        };
      } finally {
        try { engine.free?.(); } catch {}
      }
    }

    throw new Error(`Unsupported container backend runtime: ${runtime}`);
  } finally {
    sqlManager.dispose();
  }
}

export {PRIVATE_STATIC_BLOCK, isDeniedByHtaccess, htaccessRefusal};
