/**
 * Which database a name means. A manifest declares each database once, and an app opens it by
 * its name, by its file or by a path a PHP or Rust program was written with. All of them are
 * one database, kept under one key. The worker that runs the databases and the page that keeps
 * them ask here, with the same declarations and the same kept images, and get the same answer.
 */
import type { DatabaseConfig } from './types';

/** Normalize a SQLite URL/path (from SQLx, PDO, SQLite3, mysqli) to a sandbox-safe `dbKey`. */
export function normalizeDbKey(rawUrl: string): { key: string; inMemory: boolean } {
  let s = String(rawUrl ?? '').trim();
  if (!s || s === ':memory:' || s === 'sqlite::memory:' || s === 'sqlite://:memory:') {
    return { key: ':memory:', inMemory: true };
  }
  // Strip sqlite:// / sqlite: / file: prefixes and query params
  if (/^sqlite:\/\//i.test(s)) s = s.slice('sqlite://'.length);
  else if (/^sqlite:/i.test(s)) s = s.slice('sqlite:'.length);
  else if (/^file:/i.test(s)) s = s.slice('file:'.length);

  const qIdx = s.indexOf('?');
  const query = qIdx >= 0 ? s.slice(qIdx + 1) : '';
  if (qIdx >= 0) s = s.slice(0, qIdx);

  if (s === ':memory:' || /(?:^|&)mode=memory(?:&|$)/i.test(query)) {
    const shared = /(?:^|&)cache=shared(?:&|$)/i.test(query);
    if (!shared || !s || s === ':memory:') {
      return { key: ':memory:', inMemory: true };
    }
  }

  // Normalize slashes and prevent traversal outside sandbox root
  const parts: string[] = [];
  for (const seg of s.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const clean = parts.join('/') || 'default.db';
  return { key: clean, inMemory: false };
}

/** What is known of a kept database beside its bytes. */
export interface KeptDatabaseMeta {
  revision?: number;
  schemaVersion?: number;
  checksum?: string;
  updatedAt?: number;
  tabId?: string;
  /** Copies under other keys that have nothing this one lacks, each with the digest it had when that was known. */
  supersedes?: Record<string, string>;
  /** The app's PHP writes its text as text (`php-text.ts`). An older SoftN's did not, and said nothing. */
  phpText?: 'utf-8';
}

/** The databases kept in the browser's storage, by key. */
export interface KeptDatabases {
  dbs: Readonly<Record<string, Uint8Array>>;
  meta: Readonly<Record<string, KeptDatabaseMeta>>;
  digest: (bytes: Uint8Array) => string;
}

export interface DeclaredDatabase {
  config: DatabaseConfig;
  /** Its name, and that of each other declaration of the same file. */
  names: string[];
  /** The file it declares, or its name as one. */
  file: string;
  /**
   * The one key it is kept under: where its data is already, whatever an older SoftN or an older
   * version of the app called it, and its file when there is none. It is not moved. A copy under
   * another key would need as much room again, and go out of date.
   */
  key: string;
  /**
   * Declared to be in memory only. It is not opened before the app asks for it, and each name the
   * app opens is a database of its own, as it has been: only what it begins with is the declared one's.
   */
  inMemory: boolean;
  /**
   * Kept under this key too, with something else in it: an older SoftN opened a database that had
   * no file by `name.db` at the start, and by its name when the app asked. Which of the two is
   * the person's work cannot be told, so neither is touched. This one is opened by its exact name
   * alone and `key` by every other, as they were when they were saved, until the person chooses.
   */
  apart?: string;
  /** Other copies, which no name opens. They are listed for the person, and left as they are. */
  older: string[];
  /** Those of them that have nothing `key` lacks. */
  superseded: string[];
}

const DATABASE_FILE = /\.(?:db3?|sqlite3?|s3db)$/i;

/** The file of a declared database: what it says, or its name as one. */
export function declaredDbKey(config: Pick<DatabaseConfig, 'name' | 'file'>): string {
  if (config.file) {
    const { key, inMemory } = normalizeDbKey(config.file);
    if (!inMemory) return key;
    return normalizeDbKey(config.name).key;
  }
  const { key, inMemory } = normalizeDbKey(config.name);
  return inMemory || DATABASE_FILE.test(key) ? key : `${key}.db`;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class DatabaseNames {
  readonly declared: readonly DeclaredDatabase[];
  /** Kept databases that several of the declared ones could go on from, with the files of those. None of them does. */
  readonly contested: Array<{ key: string; files: string[] }> = [];
  private readonly hasFile: (path: string) => boolean;
  private readonly single: boolean;
  private readonly kept?: KeptDatabases;
  private readonly digests = new Map<string, string>();

  /** `hasFile`: whether the app's archive has a file at that path. */
  constructor(databases: readonly DatabaseConfig[], hasFile: (path: string) => boolean, kept?: KeptDatabases) {
    this.hasFile = hasFile;
    this.single = databases.length === 1;
    this.kept = kept;
    const declared: DeclaredDatabase[] = [];
    const files = new Set(databases.filter((config) => config.file).map(declaredDbKey));
    for (const config of databases) {
      let file = declaredDbKey(config);
      if (file === ':memory:') continue;
      const name = normalizeDbKey(config.name).key;
      // Another one says that `name.db` is its file: this one is under its name alone, as it was.
      if (!config.file && files.has(file)) file = name;
      const same = declared.find((other) => other.file === file);
      if (same) {
        same.names.push(name);
        continue;
      }
      const inMemory = Boolean(config.file) && normalizeDbKey(config.file!).inMemory;
      declared.push({ config, names: [name], file, key: file, inMemory, older: [], superseded: [] });
    }
    this.declared = declared;
    for (const database of declared) if (!database.inMemory) this.find(database);
  }

  /** Of the bytes themselves: what was noted beside them may be of others. */
  private digest(key: string): string {
    let digest = this.digests.get(key);
    if (digest === undefined) this.digests.set(key, (digest = this.kept!.digest(this.kept!.dbs[key])));
    return digest;
  }

  /** The keys its data may be under: its file, and what it is called while it declares none, as a version of the app may add one. */
  private static places({ config, file }: DeclaredDatabase): string[] {
    const name = normalizeDbKey(config.name);
    return name.inMemory ? [file] : [...new Set([file, name.key, declaredDbKey({ name: config.name }), `${name.key}.db`])];
  }

  /** Where the data of a declared database is. */
  private find(database: DeclaredDatabase): void {
    const { config, file } = database;
    const name = normalizeDbKey(config.name);
    if (!this.kept || name.inMemory) return;
    const { dbs, meta } = this.kept;
    const places = DatabaseNames.places(database).filter((key) => {
      if (!Object.hasOwn(dbs, key) || dbs[key].byteLength === 0) return false;
      if (key === file) return true;
      const others = this.declared.filter((other) => other !== database && !other.inMemory && DatabaseNames.places(other).includes(key));
      // Two databases never go on from one: each would write over the other's.
      if (others.length > 0 && !others.some((other) => other.file === key) && !this.contested.some((one) => one.key === key)) {
        this.contested.push({ key, files: [database, ...others].map((one) => one.file) });
      }
      return others.length === 0;
    });
    if (places.length === 0) return;
    const goesOnFrom = (key: string, other: string, first: boolean) => {
      if (first && sameBytes(dbs[key], dbs[other])) return true;
      const then = meta[key]?.supersedes?.[other];
      return Boolean(then) && then === this.digest(other);
    };
    const current = places.length === 1 ? places : places.filter((key, at) =>
      !places.some((other, otherAt) => other !== key && goesOnFrom(other, key, otherAt < at)));
    const doubled = `${name.key}.db`;
    if (current.length < 2) {
      database.key = current[0] ?? places[0];
      database.superseded = places.filter((key) => key !== database.key);
    } else if (config.file) {
      // As it was opened until now: by the file it declares, or from its name before it had one.
      database.key = [file, name.key].find((key) => current.includes(key)) ?? current[0];
    } else {
      database.key = name.key;
      database.apart = doubled;
    }
    database.older = places.filter((key) => key !== database.key && key !== database.apart);
  }

  /** What to write beside a database, so that its other copies are known for what they are. */
  supersededBy(key: string): Record<string, string> | undefined {
    const before = this.kept?.meta[key]?.supersedes;
    const superseded = this.declared.find((other) => other.key === key)?.superseded ?? [];
    if (superseded.length === 0) return before;
    return { ...before, ...Object.fromEntries(superseded.map((other) => [other, this.digest(other)])) };
  }

  /** The other copies of a database that have something else in them. */
  static undecided({ apart, older, superseded }: DeclaredDatabase): string[] {
    return [...(apart ? [apart] : []), ...older.filter((copy) => !superseded.includes(copy))];
  }

  /** The declaration a key is kept for. */
  configFor(key: string): DatabaseConfig | undefined {
    const inMemory = this.declared.filter((database) => database.inMemory);
    return (this.declared.find((database) => database.key === key || database.apart === key)
      ?? inMemory.find(DatabaseNames.meantBy(key))
      ?? inMemory.find(() => this.single && !this.hasFile(key)))?.config;
  }

  /** Whether a database is the one a path means that a program was written with elsewhere: /var/www/app.db for app.db. */
  private static meantBy(key: string): (database: DeclaredDatabase) => boolean {
    const lower = key.toLowerCase();
    const base = lower.slice(lower.lastIndexOf('/') + 1);
    const bases = [base, base.replace(/\.db\.db$/, '.db')];
    return ({ config, file, names }) => bases.includes(file.toLowerCase())
      || names.some((name) => bases.includes(`${name.toLowerCase()}.db`)
        // `archive/app` is another database, where it is said which file is the one of `app`.
        || (!config.file && bases.includes(name.toLowerCase())));
  }

  /**
   * The key of the database a name or path opens. The path of one declared database is never
   * taken for another with the same file name. Throws when it could be more than one of them.
   */
  resolve(rawKey: string): string {
    const { key } = normalizeDbKey(rawKey);
    if (this.declared.some((database) => database.key === key || database.apart === key)) return key;
    const lower = key.toLowerCase();
    const known = this.declared.filter((database) => !database.inMemory);
    const meant: Array<(database: DeclaredDatabase) => boolean> = [
      ({ file }) => file.toLowerCase() === lower,
      ({ names }) => names.some((name) => name.toLowerCase() === lower),
    ];
    for (const means of meant) {
      const found = known.filter(means);
      if (found.length > 1) {
        throw new Error(`"${key}" could be any of the databases ${found.map(({ file }) => file).join(', ')}: open it by its file`);
      }
      if (found.length === 1) return found[0].key;
    }
    // Before a file of the archive with that path: the app's own data has been under it so far. Of
    // two, the one that is declared first, for the same reason.
    const elsewhere = known.find(DatabaseNames.meantBy(key));
    if (elsewhere) return elsewhere.key;
    // An app with one database means that one (PHP code with a DB_NAME of its own).
    return this.single && known.length === 1 && !this.hasFile(key) ? known[0].key : key;
  }
}
