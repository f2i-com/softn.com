/**
 * Text between ZIPP's PHP and everything that keeps text as characters, as the browser's container
 * has it (packages/@softn/container/src/php-text.ts) and the Rust host (src/php_text.rs).
 *
 * A PHP string is bytes, and ZIPP hands each byte over as one character (0x00 to 0xFF) and takes a
 * string the same way: of any other character it keeps the low byte. This host gave SQLite PHP's
 * strings as they came, so "José" was saved as "JosÃ©", which PHP alone read back rightly; and it
 * gave PHP what others had saved (a seed, a column's default, FormLogic) as the characters it is, so
 * é came as a byte that is no UTF-8 and made `json_encode()` of the whole answer false, and of ’ or
 * 日 only a wrong byte was left.
 */
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, statSync, writeFileSync} from 'node:fs';

const UTF8_STRICT = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
const NOT_ASCII = /[^\x00-\x7f]/;
/** Characters text does not have and a picture, a key or a packed number does. */
const NOT_WRITTEN = /[\x00-\x08\x0e-\x1f\x7f-\x9f]/;

/** `bytes` as ZIPP's PHP takes a string: a character for each. */
export function phpBytes(bytes) {
  return Buffer.from(bytes).toString('latin1');
}

/** Text for ZIPP's PHP as its UTF-8 bytes (`phpBytes`); ASCII is the same either way. */
export function phpText(text) {
  const value = String(text);
  return NOT_ASCII.test(value) ? Buffer.from(value, 'utf8').toString('latin1') : value;
}

/** The text a string of ZIPP's PHP is; its bytes, when they are not text. */
function fromPhp(packed) {
  if (!NOT_ASCII.test(packed) || /[^\x00-\xff]/.test(packed)) return packed;
  const bytes = Buffer.from(packed, 'latin1');
  try {
    return UTF8_STRICT.decode(bytes);
  } catch {
    return bytes;
  }
}

/** A header PHP set, as the text of its bytes. One whose bytes are not UTF-8 is left as it came. */
export function phpStringText(text) {
  const value = fromPhp(text);
  return typeof value === 'string' ? value : text;
}

const SQL_PARTS = /'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|--[^\n]*|\/\*[\s\S]*?\*\/|[^'"\-/]+|[\s\S]/g;

/** A statement of PHP's as text. A value written into it that is no text is written as a blob. */
export function sqlFromPhp(sql) {
  const whole = fromPhp(sql);
  if (typeof whole === 'string') return whole;
  return sql.replace(SQL_PARTS, part => {
    const text = fromPhp(part);
    if (typeof text === 'string') return text;
    return part[0] === "'" ? `x'${fromPhp(part.slice(1, -1).replaceAll("''", "'")).toString('hex')}'` : part;
  });
}

function valueFromPhp(value) {
  if (typeof value === 'string') {
    const text = fromPhp(value);
    return typeof text === 'string' ? text : {hex: text.toString('hex')};
  }
  if (Array.isArray(value)) return value.map(valueFromPhp);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [phpStringText(name), valueFromPhp(item)]));
}

/** The values of a statement (or the rows of a `seedJson`), as the JSON PHP sends. */
export function paramsFromPhp(json) {
  if (typeof json !== 'string' || (!NOT_ASCII.test(json) && !/\\u00[89a-f]/i.test(json))) return json;
  return JSON.stringify(valueFromPhp(JSON.parse(json)));
}

/** A stored text as PHP meant it. A seed's "é" alone is no UTF-8 as bytes, and stays. */
function unpacked(stored, blob) {
  const value = fromPhp(stored);
  return typeof value === 'string' || blob || NOT_WRITTEN.test(stored) ? value : stored;
}

/**
 * A stored text for PHP. In a database that could not be converted (`packed`) what PHP wrote is its
 * bytes already, and what anybody else wrote is still text: the two are told apart as `unpacked` does.
 */
function storedForPhp(stored, packed) {
  return packed && unpacked(stored, false) !== stored ? stored : phpText(stored);
}

/** What a statement answered, for PHP: names, values and messages as their bytes. */
export function answerForPhp(answer, packed = false) {
  if (!answer || typeof answer !== 'object') return answer;
  const forPhp = value => (typeof value === 'string' ? storedForPhp(value, packed) : value);
  if (typeof answer.error === 'string') return {...answer, error: forPhp(answer.error)};
  if (!Array.isArray(answer.rows)) return answer;
  return {...answer, columns: answer.columns.map(forPhp), rows: answer.rows.map(row => row.map(forPhp))};
}

const quoted = name => `"${name.replaceAll('"', '""')}"`;
const isPacked = text => unpacked(text, false) !== text;

/** Why a database is left as it is: nothing another try would change. */
class NotConvertible extends Error {}

/** A conversion is part of a request, which has twenty seconds. */
const CONVERSION_MS = 10_000;

/** What is read of a table, and changed in it: its keys, its columns and the rows that may hold such text. */
function readerOf(db, {name: table, sql, rootpage}) {
  const about = db.prepare(`PRAGMA table_xinfo(${quoted(table)})`).all();
  const columns = about.filter(({hidden}) => hidden === 0).map(({name, type}) => ({name: quoted(name), blob: /blob/i.test(type)}));
  const names = new Set(about.map(({name}) => name.toLowerCase()));
  const rowid = /\bwithout\s+rowid\b/i.test(sql) ? undefined : ['_rowid_', 'rowid', 'oid'].find(name => !names.has(name));
  const keys = rowid ? [rowid] : about.filter(({pk}) => pk > 0).map(({name}) => quoted(name));
  if (!keys.length || !columns.length) return null;
  // `length()` counts characters, and only as far as a NUL: a cheap way past rows that are all ASCII.
  const other = columns.map(({name}) => `(typeof(${name}) = 'text' AND length(${name}) <> length(CAST(${name} AS BLOB)))`);
  const read = `SELECT ${[...keys, ...columns.map(({name}) => name)].join(', ')} FROM ${quoted(table)} WHERE ${balancedOr(other)}${rowid ? ` ORDER BY ${rowid}` : ''}`;
  return {
    table: quoted(table),
    keys,
    columns,
    rows() {
      const stmt = db.prepare(read);
      stmt.setReadBigInts(true);
      stmt.setReturnArrays(true);
      // Row by row where a row keeps its place when it is changed; a key that is text moves it.
      return rowid && rootpage ? stmt.iterate() : stmt.all();
    },
  };
}

/**
 * Write what an older SoftN's PHP saved in a database as the text it is: all of it, in one
 * transaction, or none. Throws when that cannot be (two rows that must differ would no longer, or
 * the tables themselves were made with a name or a default that was written that way).
 *
 * What PHP wrote and what a seed or another program stored rightly can be told apart: the characters
 * of a text's bytes are all below 0x100 and make valid UTF-8, which other text all but never does.
 * A few letters in a column of bytes may be either, so they are bytes only in a database that holds
 * something that is surely PHP's: one that was converted before has nothing of the kind, and is left
 * as it is however often it is looked through.
 */
export function convertPackedText(file, {busyMs = 5000, limitMs = CONVERSION_MS} = {}) {
  const deadline = Date.now() + limitMs;
  const inTime = () => {
    if (Date.now() > deadline) throw new NotConvertible(`it is too large to convert in ${limitMs / 1000} seconds`);
  };
  // One of its own, without the limits and the authorizer an app's statements are held to.
  const db = new DatabaseSync(file, {allowExtension: false});
  try {
    db.exec(`PRAGMA busy_timeout=${busyMs}; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE;`);
    const schema = db.prepare('SELECT type, name, sql, rootpage FROM sqlite_master WHERE sql IS NOT NULL').all();
    // The host's own tables are not PHP's to have written in.
    const tables = schema.filter(({type, name}) => type === 'table' && !/^(?:sqlite_|_)/i.test(name)).map(table => readerOf(db, table)).filter(Boolean);
    const surelyPhps = ({keys, rows}) => {
      for (const row of rows()) {
        inTime();
        if (row.slice(keys.length).some(value => typeof value === 'string' && isPacked(value))) return true;
      }
      return false;
    };
    if (!tables.some(surelyPhps)) return 0;
    for (const {name, sql} of schema) {
      const written = sql.replace(SQL_PARTS, part => (/^(?:--|\/\*)/.test(part) ? '' : part));
      if (isPacked(name) || isPacked(written)) throw new NotConvertible(`"${name}" was made with names or values that are not text`);
    }
    // What is changed here is how the text is written, which nothing in the app is to act on.
    const triggers = schema.filter(({type}) => type === 'trigger');
    for (const {name} of triggers) db.exec(`DROP TRIGGER ${quoted(name)}`);
    let changed = 0;
    for (const {table, keys, columns, rows} of tables) {
      const updates = new Map();
      for (const row of rows()) {
        inTime();
        const set = [];
        const values = [];
        columns.forEach(({name, blob}, at) => {
          const value = row[keys.length + at];
          const text = typeof value === 'string' ? unpacked(value, blob) : value;
          if (text === value) return;
          set.push(`${name} = ?`);
          values.push(text);
        });
        if (!set.length) continue;
        changed += 1;
        const update = `UPDATE ${table} SET ${set.join(', ')} WHERE ${keys.map(key => `${key} IS ?`).join(' AND ')}`;
        if (!updates.has(update)) updates.set(update, db.prepare(update));
        updates.get(update).run(...values, ...row.slice(0, keys.length));
      }
    }
    for (const {sql} of triggers) db.exec(sql);
    db.exec('COMMIT');
    return changed;
  } finally {
    // An open transaction ends with its connection.
    db.close();
  }
}

/** `a OR b OR …` no deeper than its logarithm: SQLite takes an expression of a thousand levels, not more. */
function balancedOr(terms) {
  if (terms.length === 1) return terms[0];
  const half = terms.length >> 1;
  return `(${balancedOr(terms.slice(0, half))} OR ${balancedOr(terms.slice(half))})`;
}

/** Whether a failed conversion is one that would fail again: by this code's own judgement or a constraint. */
export function isLasting(err) {
  return err instanceof NotConvertible || (err?.errcode & 255) === 19;
}

/**
 * Beside each database PHP uses: whether its text is text or was left `packed`, and of which file and
 * which version of its schema that was said. A database put back from a backup is another file, or has
 * had its schema version raised by SQLite, so one from before the conversion is converted again.
 */
const markFile = file => `${file}.softn_text`;
const fileId = file => String(statSync(file, {bigint: true}).ino);

export function readTextMark(file, schema) {
  try {
    const mark = JSON.parse(readFileSync(markFile(file), 'utf8'));
    return mark.file === fileId(file) && mark.schema === schema ? {packed: mark.text === 'packed'} : null;
  } catch {
    return null;
  }
}

export function writeTextMark(file, schema, packed) {
  // Without it the next request looks through the database again, and finds it as this one left it.
  try { writeFileSync(markFile(file), JSON.stringify({file: fileId(file), schema, text: packed ? 'packed' : 'utf-8'}), {mode: 0o600}); } catch {}
}
