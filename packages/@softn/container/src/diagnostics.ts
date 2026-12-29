/**
 * What an app's backend did for each request, for somebody who looks at it while it runs: how
 * long the program took, which statements it ran on its databases, and when what it changed was
 * kept. Nothing is timed or recorded until it is asked for, the record has an end, and it holds
 * no values: a statement comes without its texts and numbers, an address without what its query
 * says, and a body not at all.
 */
import type { SqlitePersistenceStatus, SqliteOpName, SqlSchemaMetadata, SqlValue, VirtualDirEntry } from './types';

/** What this build was given to run apps on (tsup.config.ts). Run from its sources it does not know. */
declare const __SOFTN_ENGINES__: { softn: string; zipp: string; xdb: string } | undefined;

/** A statement, as its database ran it. */
export interface StatementTrace {
  dbKey: string;
  /** Its text with every value taken out (`redactSql`). */
  text: string;
  ms: number;
  /** The rows it answered, or those it changed. */
  rows?: number;
  /** SQLite's number for what was wrong with it. */
  error?: number;
}

/** What the worker says of a request, with its answer. */
export interface EngineTrace {
  /** From when the worker took the request until it had the answer, its SQL with it. */
  engineMs: number;
  sqlMs: number;
  statements: StatementTrace[];
  /** Statements past the ones that are listed. */
  more: number;
  /** The databases it changed. */
  wrote: string[];
}

/** `waiting` until an image of it is made. `not-kept` where nothing is, as in an editor's preview. */
export type SaveState = 'waiting' | 'not-kept' | SqlitePersistenceStatus['state'];

export interface SaveTrace {
  dbKey: string;
  state: SaveState;
  code?: SqlitePersistenceStatus['code'];
  revision?: number;
  byteLength?: number;
  /** From the request's answer until the storage had it, or did not take it. */
  ms?: number;
}

export interface RequestTrace extends Partial<EngineTrace> {
  id: number;
  method: string;
  path: string;
  /** The names in its query. */
  query: string[];
  /** When it was sent, as `Date.now()`. */
  at: number;
  /** Null while it runs. */
  status: number | null;
  /** From when the page sent it until the page had the answer. */
  ms?: number;
  /** It had no answer: the worker ended or took too long. */
  failed?: true;
  saves: SaveTrace[];
}

/** What runs an app, by the names and numbers they are released under. Null for what a build does not know. */
export interface RunningVersions {
  softn: string | null;
  zipp: string | null;
  xdb: string | null;
  /** The build of ZIPP the app's page runs on. Null for one that SoftN draws itself. */
  pageEngine: string | null;
  backend: string | null;
}

/** An app as somebody looks at it who builds it: read, and never changed, by this. */
export interface ContainerDiagnostics {
  readonly versions: RunningVersions;
  /** False when neither its requests nor its databases are here to be seen: it has no backend, or that is on a server. */
  readonly local: boolean;
  /** Begins to record requests. What it answers ends that, and forgets them. */
  record(changed: () => void): () => void;
  /** The newest last. A new array whenever something in it changed. */
  requests(): readonly RequestTrace[];
  /** Those the app declares, and those it has used. */
  databases(): Record<string, { state: SaveState } & Partial<Omit<SqlitePersistenceStatus, 'state'>>>;
  schema(dbKey: string): Promise<SqlSchemaMetadata>;
  /** Rows a statement answers. One that would change anything is refused. */
  read(dbKey: string, sql: string): Promise<{ columns: string[]; rows: SqlValue[][]; cut: boolean }>;
  /** The steps SQLite would take for a statement, which is not run. */
  plan(dbKey: string, sql: string): Promise<string[]>;
  /** What it asks to be allowed, and what it is. */
  permissions(): { asked: readonly string[]; allowed: readonly string[] } | null;
  /** The files of the app in a folder of it. Null where they are not to be seen. */
  files(folder: string): VirtualDirEntry[] | null;
}

export const MAX_TRACED_REQUESTS = 200;
export const MAX_TRACED_STATEMENTS = 40;
const MAX_STATEMENT_CHARS = 600;
/** Enough to go through some hundred thousand rows once, and far from what the engine cannot carry. */
const MAX_READ_STEPS = 10_000_000;
const MAX_READ_MEMORY = 128 * 1024 * 1024;
const MAX_PATH_CHARS = 200;

const SQL_PARTS = /'[^']*(?:''[^']*)*'?|"[^"]*(?:""[^"]*)*"?|`[^`]*`?|\[[^\]]*\]?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*|\?\d*|\d[\w.]*|\s+|[\s\S]/g;

/** After these a name in quotes is one: a table, or a part of one. */
const NAME_FOLLOWS = /(?:\b(?:from|join|into|update|table|index|view|exists)\s*|\.\s*)$/i;

/**
 * A statement without its values: a text, a number and a blob are each a `?`, and comments are gone.
 * In one that `ran` what is in double quotes is a name, or the engine had refused it. In one that
 * did not it may be the text the engine refused.
 */
export function redactSql(sql: string, ran = false): string {
  let out = '';
  // Its beginning is enough to know it by, and one that writes a picture into itself is long.
  for (const [part] of sql.slice(0, MAX_STATEMENT_CHARS * 8).matchAll(SQL_PARTS)) {
    if (part[0] === "'") out = `${out.replace(/(^|\W)x$/i, '$1')}?`;
    else if (/^[\d?]/.test(part)) out += '?';
    else if (/^["`[]/.test(part)) out += /^.[\p{L}_][\p{L}\p{N}_$ -]{0,63}["`\]]$/u.test(part) && (ran || NAME_FOLLOWS.test(out)) ? part : '?';
    else if (part.startsWith('--') || part.startsWith('/*') || /^\s/.test(part)) out += ' ';
    else out += part;
    if (out.length > MAX_STATEMENT_CHARS) break;
  }
  const text = out.replace(/\s+/g, ' ').trim();
  return text.length > MAX_STATEMENT_CHARS || sql.length > MAX_STATEMENT_CHARS * 8 ? `${text.slice(0, MAX_STATEMENT_CHARS)}…` : text;
}

/** A word of a program's own, such as `invoices`, `v2`, `oauth2.php` or `line-items`, and not what somebody typed or was given. */
const OWN_WORD = /^[a-z][a-z_.-]*\d{0,2}(?:\.[a-z][a-z\d]{1,5})?$/i;

/** An address without what may be somebody's: long numbers, codes and written texts in it are a `…`. */
export function redactPath(path: string): string {
  return path
    .split('/')
    .map((part) => (part === '' || /^\d{1,6}$/.test(part) || (part.length <= 40 && OWN_WORD.test(part)) ? part : '…'))
    .join('/')
    .slice(0, MAX_PATH_CHARS);
}

function queryNames(query: string): string[] {
  const names = new Set<string>();
  for (const pair of query.split('&', 50)) {
    const name = pair.split('=', 1)[0];
    if (name) names.add(/^[a-z_][\w.[\]-]{0,59}$/i.test(name) && !/\d{5}/.test(name) ? name : '…');
  }
  return [...names];
}

/** In the worker: one request's statements, as they are run. */
export class EngineTraceRecorder {
  private sqlMs = 0;
  private more = 0;
  private readonly statements: StatementTrace[] = [];
  private readonly wrote = new Set<string>();
  private readonly from = performance.now();

  statement(dbKey: string, sql: string, ms: number, answer: unknown, changed: boolean): void {
    this.sqlMs += ms;
    if (changed) this.wrote.add(dbKey);
    if (this.statements.length >= MAX_TRACED_STATEMENTS) {
      this.more++;
      return;
    }
    const { rows, rows_affected: affected, error, code } = (answer ?? {}) as { rows?: unknown[]; rows_affected?: number; error?: string; code?: number };
    const count = Array.isArray(rows) ? rows.length : affected;
    this.statements.push({
      dbKey,
      text: redactSql(sql, error === undefined),
      ms,
      ...(count === undefined ? {} : { rows: count }),
      ...(error === undefined ? {} : { error: code ?? 1 }),
    });
  }

  end(): EngineTrace {
    return { engineMs: performance.now() - this.from, sqlMs: this.sqlMs, statements: this.statements, more: this.more, wrote: [...this.wrote] };
  }
}

/** In the page: the requests while somebody looks, each followed until what it changed is kept. */
export class RequestLog {
  private all: readonly RequestTrace[] = [];
  private readonly answered = new Map<number, number>();

  constructor(private readonly changed: () => void, private readonly keeps = true) {}

  requests(): readonly RequestTrace[] {
    return this.all;
  }

  begin(id: number, method: string, path: string, query: string): void {
    const kept = this.all.slice(-(MAX_TRACED_REQUESTS - 1));
    for (const { id: gone } of this.all.slice(0, this.all.length - kept.length)) this.answered.delete(gone);
    this.set([...kept, { id, method, path: redactPath(path), query: queryNames(query), at: Date.now(), status: null, saves: [] }]);
  }

  engine(id: number, trace: EngineTrace): void {
    this.change(id, () => ({ ...trace, saves: trace.wrote.map((dbKey) => ({ dbKey, state: this.keeps ? ('waiting' as const) : ('not-kept' as const) })) }));
  }

  end(id: number, status: number | null, ms: number): void {
    this.answered.set(id, performance.now());
    this.change(id, () => (status === null ? { ms, failed: true as const } : { ms, status }));
  }

  /**
   * An image of a database is on its way to the storage: it has what every request changed that
   * waited for one. What it answers is told how that ends.
   */
  saving(dbKey: string, byteLength: number): (status: SqlitePersistenceStatus) => void {
    const waiting = this.all.filter(({ saves }) => saves.some((save) => save.dbKey === dbKey && save.state === 'waiting')).map(({ id }) => id);
    const say = (state: SaveTrace['state'], more: Partial<SaveTrace>) => {
      const now = performance.now();
      for (const id of waiting) {
        this.change(id, ({ saves }) => ({
          saves: saves.map((save) => (save.dbKey === dbKey ? { ...save, ...more, state, ...(state === 'saving' ? {} : { ms: Math.max(0, now - (this.answered.get(id) ?? now)) }) } : save)),
        }));
      }
    };
    say('saving', { byteLength });
    return ({ state, revision, code }) => say(state, { revision, ...(code ? { code } : {}) });
  }

  private change(id: number, to: (request: RequestTrace) => Partial<RequestTrace>): void {
    if (!this.all.some((request) => request.id === id)) return;
    this.set(this.all.map((request) => (request.id === id ? { ...request, ...to(request) } : request)));
  }

  private set(all: readonly RequestTrace[]): void {
    this.all = all;
    this.changed();
  }
}

/** What a backend that runs in this browser lets be seen of it (`LocalBackendTransport`). */
interface LocalBackend {
  recordRequests(changed: () => void): () => void;
  tracedRequests(): readonly RequestTrace[];
  readonly persistStorage: boolean;
  readonly declaredDatabases: readonly string[];
  getPersistenceStatus(): SqlitePersistenceStatus | Record<string, SqlitePersistenceStatus> | null;
  sqliteOp(op: SqliteOpName, args: unknown[]): Promise<unknown>;
}

const MAX_READ_ROWS = 200;

export function containerDiagnostics(
  running: Pick<RunningVersions, 'pageEngine' | 'backend'>,
  local: LocalBackend | null | undefined,
  app?: Pick<ContainerDiagnostics, 'permissions' | 'files'>
): ContainerDiagnostics {
  const engines = typeof __SOFTN_ENGINES__ === 'undefined' ? { softn: null, zipp: null, xdb: null } : __SOFTN_ENGINES__;
  /**
   * From a copy of the database, in a workspace with limits of its own, both gone when it has. A
   * statement can ask for more than there is (three tables with no join between them), and a
   * connection that has reached its limits answers nothing more: the app's would go back to its
   * last save over it.
   */
  const reading = async <T>(dbKey: string, work: (ask: (op: SqliteOpName, ...args: unknown[]) => Promise<T>) => Promise<T>): Promise<T> => {
    if (!local) throw new Error('This app has no database in this browser.');
    const answered = (answer: unknown): unknown => {
      const { error } = (answer ?? {}) as { error?: string };
      if (error) throw new Error(/resource limit exceeded|iteration limit/i.test(error) ? `This asks for more than a look at an app may take. Ask for less of it: join the tables on what they share, or add a WHERE or a LIMIT that uses an index. (${error})` : error);
      return answer;
    };
    const { workspaceId } = answered(await local.sqliteOp('workspace_create', [{ maxDatabases: 1, maxSteps: MAX_READ_STEPS, maxMemoryBytes: MAX_READ_MEMORY, maxImportBytes: MAX_READ_MEMORY }])) as { workspaceId: string };
    try {
      const live = answered(await local.sqliteOp('open', [dbKey, { readOnly: true }])) as { id: number };
      let copy: { id: number };
      try {
        copy = answered(await local.sqliteOp('clone', [live.id, { readOnly: true, workspaceId }])) as { id: number };
      } finally {
        await local.sqliteOp('close', [live.id]).catch(() => undefined);
      }
      return await work(async (op, ...args) => answered(await local.sqliteOp(op, [copy.id, ...args])) as T);
    } finally {
      await local.sqliteOp('workspace_dispose', [workspaceId]).catch(() => undefined);
    }
  };
  type Rows = { columns: string[]; rows: SqlValue[][] };
  return {
    versions: { ...running, ...engines },
    local: Boolean(local),
    record: (changed) => local?.recordRequests(changed) ?? (() => undefined),
    requests: () => local?.tracedRequests() ?? [],
    databases() {
      if (!local) return {};
      const state = local.persistStorage ? 'waiting' : 'not-kept';
      const used = [...local.declaredDatabases, ...local.tracedRequests().flatMap(({ statements = [] }) => statements.map(({ dbKey }) => dbKey))];
      return { ...Object.fromEntries(used.map((dbKey) => [dbKey, { dbKey, state } as const])), ...(local.getPersistenceStatus() as Record<string, SqlitePersistenceStatus>) };
    },
    schema: (dbKey) => reading<SqlSchemaMetadata>(dbKey, (ask) => ask('get_schema')),
    async read(dbKey, sql) {
      const { columns, rows } = await reading<Rows>(dbKey, (ask) => ask('query', sql));
      return { columns, rows: rows.slice(0, MAX_READ_ROWS), cut: rows.length > MAX_READ_ROWS };
    },
    async plan(dbKey, sql) {
      const { rows } = await reading<Rows>(dbKey, (ask) => ask('query', `EXPLAIN QUERY PLAN ${sql.replace(/^\s*explain\s+(?:query\s+plan\s+)?/i, '')}`));
      return rows.map((row) => String(row[row.length - 1]));
    },
    permissions: () => app?.permissions() ?? null,
    files: (folder) => app?.files(folder) ?? null,
  };
}
