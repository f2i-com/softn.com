/**
 * An API design tried before it is in the project: its migration there and back on a database
 * made as the app makes its own, and the app's tests on a copy of the app with the design in it.
 */
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { runAppTests, type AppFiles, type RequestTestResult } from '@softn/runtime-shell/requestTests';
import type { ApiPlan } from './apiDesign';
import { isRecord, parseManifest } from './formlogicBackend';
import { buildNewSqliteDatabase, SqliteSession } from './sqliteDatabase';

export interface ApiTrial {
  /** The migration was run, taken back, and the database was as before; and a migration that fails half-way leaves it so. Null without one. */
  reversible: boolean | null;
  tests: RequestTestResult[];
}

const layout = (db: SqliteSession): string =>
  db.exec("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").rows
    .map((row) => row.map((value) => String(value ?? '').replace(/\s+/g, ' ')).join('|')).join('\n');

/** As the runtime runs one: whole, or not at all. */
function migrate(db: SqliteSession, sql: string): void {
  db.exec('BEGIN');
  try {
    db.execScript(sql);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function tryMigration(app: AppFiles, plan: ApiPlan): Promise<boolean | null> {
  if (!plan.migration) return null;
  const { up, down } = plan.migration;
  const manifest = parseManifest(app.textFiles['manifest.json']);
  const declared = (Array.isArray(manifest.databases) ? manifest.databases : []).filter(isRecord).find(({ name }) => name === plan.design.database) ?? {};
  const text = (at: unknown): string => (typeof at === 'string' ? app.textFiles[at] ?? at : '');
  const db = await SqliteSession.open(buildNewSqliteDatabase(plan.design.database, app.binaryFiles?.[String(declared.file)] ?? new Uint8Array()), () => null, { runtimeUrl: hostedContainerOptions().runtimeUrl });
  try {
    if (!app.binaryFiles?.[String(declared.file)]) db.execScript(text(declared.seedSql));
    for (const one of (Array.isArray(declared.migrations) ? declared.migrations.filter(isRecord) : []).sort((a, b) => Number(a.version) - Number(b.version))) db.execScript(text(one.file ?? one.sql));
    const before = layout(db);
    migrate(db, up);
    const after = layout(db);
    if (after === before) return false;
    migrate(db, down);
    if (layout(db) !== before) return false;
    // One that fails at its end takes back what it had done.
    let failed = false;
    try { migrate(db, `${up}\nINSERT INTO there_is_no_such_table VALUES (1);`); } catch { failed = true; }
    if (!failed || layout(db) !== before) return false;
    migrate(db, up);
    return layout(db) === after;
  } finally {
    db.close();
  }
}

export async function tryApi(app: AppFiles, plan: ApiPlan, signal?: AbortSignal): Promise<ApiTrial> {
  const reversible = await tryMigration(app, plan);
  signal?.throwIfAborted();
  const textFiles = { ...app.textFiles, ...plan.changes };
  for (const path of [...plan.drops, ...Object.keys(app.binaryFiles ?? {})]) delete textFiles[path];
  return { reversible, tests: await runAppTests({ textFiles, binaryFiles: app.binaryFiles }, { signal }) };
}
