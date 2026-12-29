/**
 * Text between ZIPP's PHP and a SQLite database.
 *
 * A PHP string is bytes, and zipp-php hands each byte over as one character (0x00 to 0xFF) and
 * takes a string the same way. SQLite's text is characters. Stored as it came, "é" went into the
 * file as the two characters of its two bytes: PHP read back what it had written, but a download
 * of the file, `length()`, `LIKE` and an app's page saw "Ã©", and text that a seed or a migration
 * had stored rightly came to PHP as bytes that are no UTF-8 (`json_encode()` answered false).
 */

import { encodeSqlParams, parseXdbResultJson } from './sqlite-codec';

const ENCODER = new TextEncoder();
const STRICT_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// eslint-disable-next-line no-control-regex
const NOT_ASCII = /[^\u0000-\u007f]/;
/** Characters text does not have and a picture, a key or a packed number does. */
// eslint-disable-next-line no-control-regex
const NOT_WRITTEN = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/;

/** Bytes as zipp-php takes a string: one character for each. */
export function latin1Packed(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return parts.join('');
}

/** Text for zipp-php as its UTF-8 bytes (ASCII as it is). */
export function phpText(text: string): string {
  return NOT_ASCII.test(text) ? latin1Packed(ENCODER.encode(text)) : text;
}

/** The bytes of a string zipp-php handed over; null for one that has characters in it already. */
function phpBytes(packed: string): Uint8Array | null {
  const bytes = new Uint8Array(packed.length);
  for (let i = 0; i < packed.length; i++) {
    const code = packed.charCodeAt(i);
    if (code > 0xff) return null;
    bytes[i] = code;
  }
  return bytes;
}

/** The text a string of zipp-php's is; its bytes, when they are not text. */
function fromPhp(packed: string): string | Uint8Array {
  if (!NOT_ASCII.test(packed)) return packed;
  const bytes = phpBytes(packed);
  if (!bytes) return packed;
  try {
    return STRICT_DECODER.decode(bytes);
  } catch {
    return bytes;
  }
}

const SQL_PARTS = /'[^']*(?:''[^']*)*'|"[^"]*(?:""[^"]*)*"|--[^\n]*|\/\*[\s\S]*?\*\/|[^'"\-/]+|[\s\S]/g;

/** A statement of zipp-php's as text. A value written into it that is no text is written as a blob. */
export function sqlFromPhp(sql: string): string {
  const whole = fromPhp(sql);
  if (typeof whole === 'string') return whole;
  return sql.replace(SQL_PARTS, (part) => {
    const text = fromPhp(part);
    if (typeof text === 'string') return text;
    if (part[0] !== "'") return part;
    const bytes = fromPhp(part.slice(1, -1).replace(/''/g, "'")) as Uint8Array;
    return `x'${hexOf(bytes)}'`;
  });
}

function hexOf(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** The values of a statement, as the JSON zipp-php sends. Its numbers are left as they are written. */
export function paramsFromPhp(json: string): string {
  if (!NOT_ASCII.test(json) && !/\\u00[89a-f]/i.test(json)) return json;
  return json.replace(/"(?:[^"\\]|\\.)*"(\s*:)?/g, (token, colon: string | undefined) => {
    const packed = JSON.parse(colon === undefined ? token : token.slice(0, -colon.length)) as string;
    const value = fromPhp(packed);
    if (colon !== undefined) return JSON.stringify(typeof value === 'string' ? value : packed) + colon;
    return JSON.stringify(typeof value === 'string' ? value : { hex: hexOf(value) });
  });
}

/** What a statement answered, for zipp-php: names, values and messages as their bytes. */
export function answerForPhp<T>(answer: T): T {
  if (!answer || typeof answer !== 'object') return answer;
  const { columns, rows, error } = answer as { columns?: unknown; rows?: unknown; error?: unknown };
  if (typeof error === 'string') return { ...answer, error: phpText(error) };
  if (!Array.isArray(rows)) return answer;
  for (const row of rows as unknown[][]) {
    for (let i = 0; i < row.length; i++) {
      const value = row[i];
      if (typeof value === 'string') row[i] = phpText(value);
    }
  }
  return { ...answer, columns: (columns as unknown[]).map((name) => phpText(String(name))) };
}

/** What `unpackedImage` needs of a connection. */
interface Connection {
  execute_json(sql: string, params: string | null): string;
  export_bytes(): Uint8Array;
}

const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
const PAGE = 2000;

/**
 * A database an older SoftN's PHP wrote, with its text as text: the image to go on with, null
 * when there is nothing to change in it. Throws when it cannot be changed (two rows that must
 * differ would no longer, a name or a default in its tables was written that way): it is to be
 * left, and read, as it is.
 *
 * What was written by PHP and what a seed stored rightly can be told apart: the characters of a
 * text's bytes are all below 0x100 and make valid UTF-8, which other text all but never does.
 */
export function unpackedImage(conn: Connection): Uint8Array | null {
  const ask = (sql: string, params: unknown[] | null = null) =>
    parseXdbResultJson(conn.execute_json(sql, params && encodeSqlParams(params)), 'lossless').rows as unknown[][];
  const schema = ask('SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL') as [string, string, string][];

  let begun = false;
  const triggers = schema.filter(([type]) => type === 'trigger');
  const begin = () => {
    if (begun) return;
    begun = true;
    for (const [, name, sql] of schema) {
      const written = sql.replace(SQL_PARTS, (part) => (/^(?:--|\/\*)/.test(part) ? '' : part));
      if (isPacked(name) || isPacked(written)) throw new Error(`"${name}" was made with names or values that are not text`);
    }
    conn.execute_json('PRAGMA foreign_keys = OFF', null);
    conn.execute_json('BEGIN', null);
    // What is changed here is how the text is written, which nothing in the app is to act on.
    for (const [, name] of triggers) conn.execute_json(`DROP TRIGGER ${quoted(name)}`, null);
  };

  for (const [type, table, sql] of schema) {
    if (type !== 'table' || /^(?:sqlite_|_softn_)/i.test(table)) continue;
    const about = ask(`PRAGMA table_xinfo(${quoted(table)})`)
      .map((row) => ({ name: String(row[1]), blob: /blob/i.test(String(row[2] ?? '')), pk: Number(row[5]), hidden: Number(row[6]) }));
    const columns = about.filter(({ hidden }) => hidden === 0);
    const names = new Set(about.map(({ name }) => name.toLowerCase()));
    const rowid = /\bwithout\s+rowid\b/i.test(sql) ? undefined : ['_rowid_', 'rowid', 'oid'].find((name) => !names.has(name));
    const keys = rowid ? [rowid] : about.filter(({ pk }) => pk > 0).map(({ name }) => quoted(name));
    if (keys.length === 0 || columns.length === 0) continue;
    // `length()` counts characters, and only as far as a NUL: a cheap way past rows that are all ASCII.
    const other = columns.map(({ name }) => `(typeof(${quoted(name)}) = 'text' AND length(${quoted(name)}) <> length(CAST(${quoted(name)} AS BLOB)))`).join(' OR ');
    const read = `SELECT ${[...keys, ...columns.map(({ name }) => quoted(name))].join(', ')} FROM ${quoted(table)} WHERE (${other})`;
    const change = (row: unknown[]) => {
      const set: string[] = [];
      const values: unknown[] = [];
      columns.forEach(({ name, blob }, at) => {
        const value = row[keys.length + at];
        const text = typeof value === 'string' ? unpacked(value, blob) : value;
        if (text === value) return;
        set.push(`${quoted(name)} = ?`);
        values.push(text);
      });
      if (set.length === 0) return;
      begin();
      conn.execute_json(
        `UPDATE ${quoted(table)} SET ${set.join(', ')} WHERE ${keys.map((key) => `${key} IS ?`).join(' AND ')}`,
        encodeSqlParams([...values, ...row.slice(0, keys.length)])
      );
    };
    if (!rowid) {
      ask(read).forEach(change);
      continue;
    }
    let rows = ask(`${read} ORDER BY ${rowid} LIMIT ${PAGE}`);
    while (rows.length > 0) {
      rows.forEach(change);
      rows = rows.length < PAGE ? [] : ask(`${read} AND ${rowid} > ? ORDER BY ${rowid} LIMIT ${PAGE}`, [rows[rows.length - 1][0]]);
    }
  }
  if (!begun) return null;
  for (const [, , sql] of triggers) conn.execute_json(sql, null);
  conn.execute_json('COMMIT', null);
  const found = ask('PRAGMA integrity_check');
  if (found.length !== 1 || found[0][0] !== 'ok') throw new Error(`it did not pass SQLite's check afterwards: ${String(found[0]?.[0])}`);
  return conn.export_bytes();
}

function isPacked(text: string): boolean {
  return NOT_ASCII.test(text) && unpacked(text, false) !== text;
}

/** A stored text as PHP meant it. A seed's "é" alone is no UTF-8 as bytes, and stays. */
function unpacked(stored: string, blob: boolean): string | Uint8Array {
  const value = fromPhp(stored);
  return typeof value === 'string' || blob || NOT_WRITTEN.test(stored) ? value : stored;
}
