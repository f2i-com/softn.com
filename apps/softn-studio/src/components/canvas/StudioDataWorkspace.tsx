/**
 * StudioDataWorkspace — Agent's Data tab: what the open app keeps, and where.
 *
 * Three kinds, one at a time, with the words Builder uses for them (`editor-shared/DataStart`):
 *
 * - Lists: the `.xdb` files each device has its own copy of. Records and fields are edited here.
 * - Database: SQLite files, in the same editor as Builder's (`SqliteDatabaseAdmin`), following
 *   the AI's `sqlite_*` edits and undo as they land.
 * - FormLogic: the tables and API of an app for a FormLogic site. It is a kind only where the
 *   project has them, where Agent is open inside FormLogic, or once it was asked for.
 */

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import {
  SqliteDatabaseAdmin,
  type SqliteDatabaseAdminHost,
} from '@softn/editor-shared/SqliteDatabaseAdmin';
import { DataGuideLink, DataModeSwitch, DataStart, useAskedDataMode, type DataMode } from '@softn/editor-shared/DataStart';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../../stores';
import {
  createStudioSqliteDatabase,
  detectStudioSqliteDatabases,
  parseStudioManifest,
  persistStudioSqliteBytes,
  readStudioTextFile,
  syncStudioSqliteSeedSql,
} from '../../lib/studioSqlite';
import { isPrivatePath } from '../../lib/paths';
import { busyReason } from '../../lib/fileOps';
import { typeName, type DatabaseTarget } from '../../lib/designDatabase';
import { PRODUCT_URLS } from '../../lib/siteUrls';
import type { VFSFile } from '../../types/studio';

const StudioProjectTools = React.lazy(() => import('../panels/StudioDatabase'));

interface ParsedXdbCollection {
  path: string;
  collection: string;
  schemaFields: Array<{ name: string; type: string; required?: boolean }>;
  records: Array<Record<string, unknown>>;
  rawObject: Record<string, unknown>;
  parseError: string | null;
}

interface FormLogicServerInfo {
  entry: string | null;
  migrations: Array<{ path: string; sql: string }>;
  routes: Array<{ method: string; path: string; handler: string; transaction?: string }>;
}

function parseXdbCollections(files: ReadonlyMap<string, VFSFile>): ParsedXdbCollection[] {
  const out: ParsedXdbCollection[] = [];
  for (const [path, file] of files) {
    if (isPrivatePath(path) || !/\.xdb$/i.test(path) || typeof file.content !== 'string') continue;
    const fallbackName = path.split('/').pop()?.replace(/\.xdb$/i, '') || 'collection';
    try {
      const parsed = JSON.parse(file.content);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        out.push({
          path,
          collection: fallbackName,
          schemaFields: [],
          records: [],
          rawObject: { collection: fallbackName, records: [] },
          parseError: 'File is not a JSON object.',
        });
        continue;
      }
      const obj = parsed as Record<string, unknown>;
      const collection = typeof obj.collection === 'string' && obj.collection.trim() ? obj.collection.trim() : fallbackName;
      const rawRecords = Array.isArray(obj.records) ? obj.records : [];
      const records = rawRecords
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && !Array.isArray(r)))
        .map((r) => ({ ...r }));

      const fieldMap = new Map<string, { name: string; type: string; required?: boolean }>();
      // Read schema.fields if present (either array or object map)
      const schema = obj.schema && typeof obj.schema === 'object' ? (obj.schema as Record<string, unknown>) : null;
      if (schema && Array.isArray(schema.fields)) {
        for (const f of schema.fields) {
          if (f && typeof f === 'object' && typeof (f as Record<string, unknown>).name === 'string') {
            const rec = f as Record<string, unknown>;
            fieldMap.set(String(rec.name), {
              name: String(rec.name),
              type: typeof rec.type === 'string' ? rec.type : 'string',
              required: Boolean(rec.required),
            });
          }
        }
      } else if (schema && schema.fields && typeof schema.fields === 'object') {
        for (const [fname, fval] of Object.entries(schema.fields as Record<string, unknown>)) {
          const ftype = typeof fval === 'string'
            ? fval
            : fval && typeof fval === 'object' && typeof (fval as Record<string, unknown>).type === 'string'
              ? String((fval as Record<string, unknown>).type)
              : 'string';
          fieldMap.set(fname, {
            name: fname,
            type: ftype,
            required: Boolean(fval && typeof fval === 'object' && (fval as Record<string, unknown>).required),
          });
        }
      }
      // Infer additional fields from records (`r.data` if wrapped, or top-level keys)
      for (const rec of records) {
        const payload = rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data)
          ? (rec.data as Record<string, unknown>)
          : rec;
        for (const [k, v] of Object.entries(payload)) {
          if (k === 'id' || k === 'created_at' || k === 'updated_at' || k === 'collection' || k === 'deleted') continue;
          if (!fieldMap.has(k)) {
            const inferred = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string';
            fieldMap.set(k, { name: k, type: inferred });
          }
        }
      }

      out.push({
        path,
        collection,
        schemaFields: [...fieldMap.values()],
        records,
        rawObject: obj,
        parseError: null,
      });
    } catch (err) {
      out.push({
        path,
        collection: fallbackName,
        schemaFields: [],
        records: [],
        rawObject: { collection: fallbackName, records: [] },
        parseError: err instanceof Error ? err.message : 'Invalid JSON',
      });
    }
  }
  return out.sort((a, b) => a.collection.localeCompare(b.collection));
}

function readFormLogicServerInfo(files: ReadonlyMap<string, VFSFile>): FormLogicServerInfo {
  const manifest = parseStudioManifest(files);
  const server = manifest?.server && typeof manifest.server === 'object'
    ? (manifest.server as Record<string, unknown>)
    : null;
  const entry = typeof server?.entry === 'string' ? server.entry : null;

  const migrationPaths = new Set<string>();
  const dbBlock = server?.database && typeof server.database === 'object'
    ? (server.database as Record<string, unknown>)
    : null;
  if (Array.isArray(dbBlock?.migrations)) {
    for (const m of dbBlock.migrations) {
      if (typeof m === 'string') migrationPaths.add(m);
    }
  }
  for (const path of files.keys()) {
    if (/^server\/migrations\/.*\.sql$/i.test(path)) migrationPaths.add(path);
  }
  const migrations = [...migrationPaths]
    .sort((a, b) => a.localeCompare(b))
    .map((path) => {
      const f = files.get(path);
      return { path, sql: f && typeof f.content === 'string' ? f.content : '' };
    });

  const routes = Array.isArray(server?.routes)
    ? (server.routes as Array<Record<string, unknown>>)
        .filter((r) => r && typeof r === 'object')
        .map((r) => ({
          method: String(r.method ?? 'GET'),
          path: String(r.path ?? '/api/'),
          handler: String(r.handler ?? ''),
          transaction: typeof r.transaction === 'string' ? r.transaction : undefined,
        }))
    : [];

  return { entry, migrations, routes };
}

function coerceXdbValue(raw: string, type: string): unknown {
  if (type === 'number' || type === 'integer') {
    const trimmed = raw.trim();
    if (trimmed === '') return 0;
    const num = Number(trimmed);
    return Number.isFinite(num) ? (type === 'integer' ? Math.trunc(num) : num) : raw;
  }
  if (type === 'boolean') {
    return raw === 'true' || raw === '1';
  }
  return raw;
}

/**
 * The fields the collection's schema declares, as the file holds them: a list or a map. An
 * element's default, its options and whatever else it has are in here, and not in `schemaFields`.
 */
function declaredFields(col: ParsedXdbCollection): unknown[] | Record<string, unknown> | null {
  const { schema } = col.rawObject;
  const fields = schema && typeof schema === 'object' ? (schema as Record<string, unknown>).fields : null;
  return fields && typeof fields === 'object' && Object.keys(fields).length > 0 ? (fields as unknown[] | Record<string, unknown>) : null;
}

function recordUsesWrappedData(rec: Record<string, unknown>): boolean {
  return Boolean(rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data));
}

function readRecordField(rec: Record<string, unknown>, field: string): unknown {
  if (field === 'id') return rec.id;
  if (recordUsesWrappedData(rec)) {
    return (rec.data as Record<string, unknown>)[field];
  }
  return rec[field];
}

function writeRecordFields(
  original: Record<string, unknown> | null,
  id: unknown,
  values: Record<string, unknown>,
  preferWrapped: boolean
): Record<string, unknown> {
  if (original && recordUsesWrappedData(original)) {
    return {
      ...original,
      id,
      data: { ...(original.data as Record<string, unknown>), ...values },
    };
  }
  if (!original && preferWrapped) {
    return { id, data: { ...values } };
  }
  return { ...(original ?? {}), id, ...values };
}

const s: Record<string, React.CSSProperties> = {
  card: {
    background: 'var(--ink-2)',
    border: '1px solid var(--line-soft)',
    borderRadius: 8,
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  heading: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
  },
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
    border: '1px solid var(--line-soft)',
    borderRadius: 8,
    background: 'var(--ink-2)',
  },
  grid: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 13,
    fontFamily: 'var(--mono)',
  },
  th: {
    textAlign: 'left',
    padding: '8px 12px',
    background: 'var(--inset)',
    borderBottom: '1px solid var(--line)',
    color: 'var(--dim)',
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  td: {
    padding: '8px 12px',
    borderBottom: '1px solid var(--line-soft)',
    color: 'var(--paper)',
    maxWidth: 320,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  input: {
    background: 'var(--ink)',
    color: 'var(--paper)',
    border: '1px solid var(--line)',
    borderRadius: 6,
    padding: '4px 8px',
    fontSize: 13,
  },
  code: {
    fontFamily: 'var(--mono)',
    fontSize: 13,
  },
  source: {
    margin: 0,
    padding: 12,
    borderRadius: 6,
    background: 'var(--ink)',
    border: '1px solid var(--line-soft)',
    fontSize: 12,
    fontFamily: 'var(--mono)',
    overflowX: 'auto',
  },
  errorBox: {
    padding: '8px 12px',
    borderRadius: 6,
    border: '1px solid var(--danger)',
    color: 'var(--danger)',
    fontSize: 13,
  },
};

export interface StudioDataWorkspaceProps {
  /** Open a specific project file in Studio's Code editor. */
  onOpenFile?: (path: string) => void;
}

export const StudioDataWorkspace: React.FC<StudioDataWorkspaceProps> = ({ onOpenFile }) => {
  const files = useVFSStore((st) => st.files);
  const projectId = useWorkspaceStore((st) => st.projectId) ?? 'studio-project';
  const agentWriting = useAIStore((st) => st.agentState === 'building');

  const sqliteDbs = useMemo(() => detectStudioSqliteDatabases(files), [files]);
  const xdbCollections = useMemo(() => parseXdbCollections(files), [files]);
  const formLogic = useMemo(() => readFormLogicServerInfo(files), [files]);
  const usesFormLogic = Boolean(formLogic.entry || formLogic.migrations.length > 0);
  const hosted = isHostedEditor();

  // Until a person chooses, the kind shown is one the project has.
  const [askedMode, setMode] = useAskedDataMode(projectId);
  const mode: DataMode =
    askedMode ?? (sqliteDbs.length > 0 ? 'database' : xdbCollections.length === 0 && usesFormLogic ? 'formlogic' : 'lists');
  const nothingYet = sqliteDbs.length === 0 && xdbCollections.length === 0 && !usesFormLogic;

  const [toolDialog, setToolDialog] = useState<DatabaseTarget | 'backend' | null>(null);
  const [addingDatabase, setAddingDatabase] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [selectedCollectionPath, setSelectedCollectionPath] = useState(() => xdbCollections[0]?.path ?? '');
  const [collectionTab, setCollectionTab] = useState<'rows' | 'fields'>('rows');
  const [rowSearch, setRowSearch] = useState('');
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  /**
   * The file the row being edited is in, as it was when the row was opened. The row is known by
   * its place in the file, and a file changed meanwhile (another tab's save taken in, an undo)
   * may hold another record there: the draft was written over that one.
   */
  const [editingFrom, setEditingFrom] = useState<{ path: string; version: number } | null>(null);
  const [rowDraft, setRowDraft] = useState<Record<string, string>>({});
  /** The form as it opened. A field left as it was is not written: its text is not what the record holds (a list, null, a field it has not got). */
  const [rowOpened, setRowOpened] = useState<Record<string, string>>({});
  const [addingRow, setAddingRow] = useState(false);
  const addRecordRef = useRef<HTMLButtonElement>(null);
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<'string' | 'number' | 'boolean' | 'date'>('string');
  const [newFieldDefault, setNewFieldDefault] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!feedback) return;
    // What was not saved, and why, takes longer to read than that something was.
    const t = setTimeout(() => setFeedback(null), feedback.kind === 'err' ? 12_000 : 3200);
    return () => clearTimeout(t);
  }, [feedback]);

  useEffect(() => {
    if (xdbCollections.some((c) => c.path === selectedCollectionPath)) return;
    setSelectedCollectionPath(xdbCollections[0]?.path ?? '');
  }, [xdbCollections, selectedCollectionPath]);

  const activeCollection = useMemo(
    () => xdbCollections.find((c) => c.path === selectedCollectionPath) ?? null,
    [xdbCollections, selectedCollectionPath]
  );
  // A form opened on one collection is not one for the next.
  const activePath = activeCollection?.path ?? null;
  useEffect(() => {
    setEditingIndex(null);
    setEditingFrom(null);
    setAddingRow(false);
  }, [activePath]);

  const sqliteHost = useMemo<SqliteDatabaseAdminHost>(
    () => ({
      projectId,
      databases: sqliteDbs,
      runtimeUrl: hostedContainerOptions().runtimeUrl,
      readOnly: agentWriting,
      readOnlyReason: 'The AI is working, so you cannot edit here until it stops. What it changes shows as it happens.',
      readTextFile: (path) => readStudioTextFile(useVFSStore.getState().files, path),
      persistBytes: (db, bytes, label) => {
        persistStudioSqliteBytes(db, bytes, label);
      },
      createDatabase: (rawName, opts) => createStudioSqliteDatabase(rawName, opts),
      onSyncSeedSql: (db, dump) => {
        syncStudioSqliteSeedSql(db, dump);
      },
    }),
    [projectId, sqliteDbs, agentWriting]
  );

  const docs = PRODUCT_URLS?.docs;
  const modeSwitch = (
    <DataModeSwitch
      mode={mode}
      counts={{ lists: xdbCollections.length, database: sqliteDbs.length, formlogic: formLogic.migrations.length }}
      formLogic={usesFormLogic || hosted || askedMode === 'formlogic'}
      onChange={setMode}
    />
  );

  /** The first database: made with its engine, and opened on a table that is already filled in. */
  const addDatabase = async () => {
    setAddingDatabase(true);
    setStartError(null);
    try {
      await createStudioSqliteDatabase('app', { runtimeUrl: hostedContainerOptions().runtimeUrl });
      setMode('database');
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'The database could not be added.');
    } finally {
      setAddingDatabase(false);
    }
  };

  const saveCollection = (
    col: ParsedXdbCollection,
    nextRecords: Array<Record<string, unknown>>,
    label: string,
    /** The schema's fields, where a field was added or removed; without it the schema stays as the file has it. */
    nextFields?: unknown[] | Record<string, unknown>
  ) => {
    const busy = busyReason();
    if (busy) {
      setFeedback({ kind: 'err', text: busy });
      return;
    }
    const nextObj: Record<string, unknown> = {
      ...col.rawObject,
      collection: col.collection,
      ...(nextFields && {
        schema: {
          ...(col.rawObject.schema && typeof col.rawObject.schema === 'object'
            ? (col.rawObject.schema as Record<string, unknown>)
            : {}),
          fields: nextFields,
        },
      }),
      records: nextRecords,
    };
    const content = `${JSON.stringify(nextObj, null, 2)}\n`;
    const vfs = useVFSStore.getState();
    vfs.applyTransaction(
      [{ op: vfs.files.has(col.path) ? 'update' : 'create', path: col.path, content }],
      'user',
      undefined,
      label
    );
    setFeedback({ kind: 'ok', text: label });
  };

  const openNewRowForm = () => {
    if (!activeCollection) return;
    // One more than the count was, after a deletion, often a record's own id.
    const ids = new Set(activeCollection.records.map((record) => String(record.id ?? '')));
    let next = activeCollection.records.length + 1;
    while (ids.has(`${activeCollection.collection}-${next}`)) next++;
    const nextId = `${activeCollection.collection}-${next}`;
    const draft: Record<string, string> = { id: nextId };
    for (const f of activeCollection.schemaFields) {
      draft[f.name] = f.type === 'boolean' ? 'false' : f.type === 'number' || f.type === 'integer' ? '0' : '';
    }
    setRowDraft(draft);
    setRowOpened(draft);
    setEditingIndex(null);
    setAddingRow(true);
  };

  const openEditRowForm = (index: number) => {
    if (!activeCollection) return;
    const rec = activeCollection.records[index];
    if (!rec) return;
    const draft: Record<string, string> = { id: String(rec.id ?? '') };
    for (const f of activeCollection.schemaFields) {
      const val = readRecordField(rec, f.name);
      draft[f.name] = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
    }
    setRowDraft(draft);
    setRowOpened(draft);
    setAddingRow(false);
    setEditingIndex(index);
    setEditingFrom({ path: activeCollection.path, version: files.get(activeCollection.path)?.version ?? -1 });
  };

  const handleCommitRow = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCollection) return;
    const id = (rowDraft.id || '').trim() || `${activeCollection.collection}-${Date.now()}`;
    const edited = (name: string) => rowDraft[name] !== rowOpened[name];
    const preferWrapped = activeCollection.records.some(recordUsesWrappedData);
    const nextRecords = [...activeCollection.records];
    if (addingRow) {
      // The fields the collection declares are filled in; one only other records have is written when it is given a value.
      const declared = declaredFields(activeCollection);
      const names = Array.isArray(declared) ? declared.map((f) => (f as { name?: unknown } | null)?.name) : Object.keys(declared ?? {});
      const values: Record<string, unknown> = {};
      for (const f of activeCollection.schemaFields) {
        if (declared === null || names.includes(f.name) || edited(f.name)) values[f.name] = coerceXdbValue(rowDraft[f.name] ?? '', f.type);
      }
      nextRecords.push(writeRecordFields(null, id, values, preferWrapped));
      saveCollection(activeCollection, nextRecords, `Added a record to ${activeCollection.collection}`);
      setAddingRow(false);
      addRecordRef.current?.focus();
    } else if (editingIndex !== null && nextRecords[editingIndex]) {
      if (editingFrom?.path !== activeCollection.path || files.get(activeCollection.path)?.version !== editingFrom.version) {
        setFeedback({ kind: 'err', text: `${activeCollection.path} changed while the row was open (an undo, the AI or another tab), so nothing was saved over it. Open the row again to edit it as it is now.` });
        return;
      }
      const original = nextRecords[editingIndex];
      const values: Record<string, unknown> = {};
      for (const f of activeCollection.schemaFields.filter((one) => edited(one.name))) {
        const held = readRecordField(original, f.name);
        if (held === null || typeof held !== 'object') {
          values[f.name] = coerceXdbValue(rowDraft[f.name] ?? '', f.type);
          continue;
        }
        // A list or an object is shown as JSON, and is one again when it is saved.
        try {
          values[f.name] = JSON.parse(rowDraft[f.name] ?? '');
        } catch {
          setFeedback({ kind: 'err', text: `"${f.name}" holds ${Array.isArray(held) ? 'a list' : 'an object'}, and what is written there now is not JSON, so nothing was saved.` });
          return;
        }
      }
      nextRecords[editingIndex] = writeRecordFields(original, edited('id') ? id : original.id, values, preferWrapped);
      saveCollection(activeCollection, nextRecords, `Changed a record in ${activeCollection.collection}`);
      setEditingIndex(null);
      addRecordRef.current?.focus();
    }
  };

  const handleDeleteCollectionRow = (index: number) => {
    if (!activeCollection) return;
    const nextRecords = activeCollection.records.filter((_, i) => i !== index);
    saveCollection(activeCollection, nextRecords, `Deleted a record from ${activeCollection.collection}`);
  };

  const handleAddCollectionField = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCollection) return;
    const name = newFieldName.trim();
    if (!name) return;
    if (activeCollection.schemaFields.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      setFeedback({ kind: 'err', text: `Field "${name}" already exists.` });
      return;
    }
    // The first field declared brings with it those the records have: a schema that names only one hides the others.
    const declared = declaredFields(activeCollection) ?? activeCollection.schemaFields;
    const nextFields = Array.isArray(declared)
      ? [...declared, { name, type: newFieldType }]
      : { ...declared, [name]: { type: newFieldType } };
    const defaultVal = newFieldDefault !== '' ? coerceXdbValue(newFieldDefault, newFieldType) : undefined;
    const nextRecords =
      defaultVal !== undefined
        ? activeCollection.records.map((rec) =>
            recordUsesWrappedData(rec)
              ? { ...rec, data: { ...(rec.data as Record<string, unknown>), [name]: defaultVal } }
              : { ...rec, [name]: defaultVal }
          )
        : activeCollection.records;
    saveCollection(activeCollection, nextRecords, `Added field "${name}" to ${activeCollection.collection}`, nextFields);
    setNewFieldName('');
    setNewFieldDefault('');
  };

  const handleDropCollectionField = (fieldName: string) => {
    if (!activeCollection) return;
    const declared = declaredFields(activeCollection);
    const nextFields = Array.isArray(declared)
      ? declared.filter((f) => (f as { name?: unknown } | null)?.name !== fieldName)
      : declared && Object.fromEntries(Object.entries(declared).filter(([name]) => name !== fieldName));
    const nextRecords = activeCollection.records.map((rec) => {
      if (recordUsesWrappedData(rec)) {
        const nextData = { ...(rec.data as Record<string, unknown>) };
        delete nextData[fieldName];
        return { ...rec, data: nextData };
      }
      const nextRec = { ...rec };
      delete nextRec[fieldName];
      return nextRec;
    });
    saveCollection(activeCollection, nextRecords, `Removed field "${fieldName}" from ${activeCollection.collection}`, nextFields ?? undefined);
  };

  const filteredRecords = useMemo(() => {
    if (!activeCollection) return [];
    const q = rowSearch.trim().toLowerCase();
    return activeCollection.records
      .map((rec, idx) => ({ rec, idx }))
      .filter(({ rec }) => !q || JSON.stringify(rec).toLowerCase().includes(q));
  }, [activeCollection, rowSearch]);

  const designer = toolDialog && (
    <Suspense fallback={null}>
      <StudioProjectTools
        tool={toolDialog === 'backend' ? 'backend' : 'database'}
        target={toolDialog === 'backend' ? undefined : toolDialog}
        onClose={() => setToolDialog(null)}
        onCreated={(createdPath) => {
          const list = /\.xdb$/i.test(createdPath);
          if (list) setSelectedCollectionPath(createdPath);
          setMode(list ? 'lists' : 'formlogic');
        }}
      />
    </Suspense>
  );

  if (nothingYet) {
    return (
      <>
        <DataStart
          onList={() => setToolDialog('local')}
          onDatabase={() => void addDatabase()}
          onFormLogic={() => setToolDialog('formlogic')}
          inFormLogic={hosted}
          busy={addingDatabase}
          disabled={agentWriting}
          note={agentWriting ? 'The AI is working. You can add data here when it stops.' : undefined}
          error={startError}
          docs={docs}
        />
        {designer}
      </>
    );
  }

  if (mode === 'database') {
    return <SqliteDatabaseAdmin host={sqliteHost} modeSwitch={modeSwitch} guide={<DataGuideLink mode="database" docs={docs} />} />;
  }

  if (mode === 'formlogic') {
    return (
      <div className="sn-data">
        <div className="sn-data-bar">
          {modeSwitch}
          <div className="sn-data-bar-end">
            <DataGuideLink mode="formlogic" docs={docs} />
            {usesFormLogic && (
              <>
                <button type="button" className="sn-sql-btn sn-sql-btn-sm" disabled={agentWriting} onClick={() => setToolDialog('backend')}>
                  Edit the API
                </button>
                <button type="button" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-sm" disabled={agentWriting} onClick={() => setToolDialog('formlogic')}>
                  Add a table
                </button>
              </>
            )}
          </div>
        </div>
        {!usesFormLogic ? (
          <div className="sn-data-none">
            <h2>No FormLogic tables yet</h2>
            <p>Kept on the FormLogic site and shared by the people who use the app there.</p>
            <button type="button" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-lg" disabled={agentWriting} onClick={() => setToolDialog('formlogic')}>
              Add a FormLogic table
            </button>
          </div>
        ) : (
          <div className="sn-data-pane">
            <p className="sn-data-note" style={{ margin: 0, maxWidth: '38rem', lineHeight: 1.5 }}>
              FormLogic makes these tables when the project is installed there. The app reads and writes them through the routes below
              {formLogic.entry && onOpenFile ? (
                <>, in <button type="button" className="sn-data-link" style={s.code} onClick={() => onOpenFile(formLogic.entry!)}>{formLogic.entry}</button></>
              ) : null}.
            </p>

            {formLogic.routes.length > 0 && (
              <section style={{ display: 'grid', gap: 8 }} aria-label="API routes">
                <h3 style={s.heading}>API routes</h3>
                <div style={s.tableWrap}>
                  <table style={s.grid}>
                    <thead>
                      <tr>
                        <th style={s.th}>Method</th>
                        <th style={s.th}>Path</th>
                        <th style={s.th}>Handler</th>
                        <th style={s.th}>Can write</th>
                      </tr>
                    </thead>
                    <tbody>
                      {formLogic.routes.map((r, i) => (
                        <tr key={`${r.method}:${r.path}:${i}`}>
                          <td style={{ ...s.td, fontWeight: 600 }}>{r.method}</td>
                          <td style={s.td}>{r.path}</td>
                          <td style={s.td}>{r.handler}</td>
                          <td style={s.td}>{r.transaction === 'write' ? 'Yes' : 'No'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section style={{ display: 'grid', gap: 8 }} aria-label="Tables">
              <h3 style={s.heading}>Tables</h3>
              {formLogic.migrations.length === 0 ? (
                <p className="sn-data-note" style={{ margin: 0 }}>No tables yet.</p>
              ) : (
                formLogic.migrations.map((m) => (
                  <div key={m.path} style={{ display: 'grid', gap: 8, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <code style={s.code}>{m.path}</code>
                      {onOpenFile && (
                        <button type="button" className="sn-sql-btn sn-sql-btn-sm" aria-label={`Open ${m.path}`} onClick={() => onOpenFile(m.path)}>
                          Open file
                        </button>
                      )}
                    </div>
                    <pre style={s.source}>{m.sql || '-- This file is empty.'}</pre>
                  </div>
                ))
              )}
            </section>
          </div>
        )}
        {designer}
      </div>
    );
  }

  return (
    <div className="sn-data">
      <div className="sn-data-bar">
        {modeSwitch}
        {feedback && (
          <span className="sn-data-said" role={feedback.kind === 'err' ? 'alert' : 'status'}>
            {feedback.text}
          </span>
        )}
        <div className="sn-data-bar-end">
          <DataGuideLink mode="lists" docs={docs} />
        </div>
      </div>

      {xdbCollections.length === 0 ? (
        <div className="sn-data-none">
          <h2>No lists yet</h2>
          <p>A list is saved on each person’s device. Best for most apps.</p>
          <button type="button" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-lg" disabled={agentWriting} onClick={() => setToolDialog('local')}>
            Add a list
          </button>
        </div>
      ) : (
        <div className="sn-data-body">
          <aside className="sn-data-side" aria-label="Lists">
            <div className="sn-data-side-head">
              <button type="button" className="sn-sql-btn sn-sql-btn-sm" disabled={agentWriting} onClick={() => setToolDialog('local')}>
                New list
              </button>
            </div>
            <div className="sn-data-tables">
              {xdbCollections.map((col) => (
                <button
                  key={col.path}
                  type="button"
                  className="sn-data-table"
                  aria-current={selectedCollectionPath === col.path ? 'true' : undefined}
                  title={`${col.collection}, ${col.records.length} ${col.records.length === 1 ? 'record' : 'records'}`}
                  onClick={() => {
                    setSelectedCollectionPath(col.path);
                    setEditingIndex(null);
                    setAddingRow(false);
                  }}
                >
                  <span>{col.collection}</span>
                  <span>{col.records.length}</span>
                </button>
              ))}
            </div>
          </aside>

          <div className="sn-data-pane">
            {activeCollection ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0, fontFamily: 'var(--mono)', fontSize: 16, fontWeight: 600 }}>{activeCollection.collection}</h2>
                  <div className="sn-sql-seg" role="group" aria-label="View of the list">
                    <button type="button" aria-pressed={collectionTab === 'rows'} onClick={() => setCollectionTab('rows')}>
                      Records ({activeCollection.records.length})
                    </button>
                    <button type="button" aria-pressed={collectionTab === 'fields'} onClick={() => setCollectionTab('fields')}>
                      Fields ({activeCollection.schemaFields.length})
                    </button>
                  </div>
                  {onOpenFile && (
                    <button type="button" className="sn-sql-btn sn-sql-btn-sm" style={{ marginLeft: 'auto' }} aria-label={`Open ${activeCollection.path}`} onClick={() => onOpenFile(activeCollection.path)}>
                      Open file
                    </button>
                  )}
                </div>

                {activeCollection.parseError ? (
                  <div style={s.errorBox} role="alert">
                    {activeCollection.path} could not be read: {activeCollection.parseError}
                  </div>
                ) : collectionTab === 'rows' ? (
                  <>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      {(rowSearch || activeCollection.records.length > 8) && (
                        <input
                          type="search"
                          aria-label={`Search ${activeCollection.collection}`}
                          placeholder={`Search ${activeCollection.collection}`}
                          value={rowSearch}
                          onChange={(e) => setRowSearch(e.target.value)}
                          style={{ ...s.input, minWidth: 0, maxWidth: 340, flex: '1 1 140px' }}
                        />
                      )}
                      <button
                        ref={addRecordRef}
                        type="button"
                        className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-sm"
                        disabled={agentWriting}
                        onClick={openNewRowForm}
                      >
                        Add record
                      </button>
                    </div>

                    {(addingRow || editingIndex !== null) && (
                      <form onSubmit={handleCommitRow} style={s.card}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <h3 style={s.heading}>
                            {addingRow ? `New record in ${activeCollection.collection}` : `Edit record #${(editingIndex ?? 0) + 1}`}
                          </h3>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
                          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <span style={{ fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 600 }}>id</span>
                            <input
                              type="text"
                              value={rowDraft.id ?? ''}
                              onChange={(e) => setRowDraft((p) => ({ ...p, id: e.target.value }))}
                              style={s.input}
                              required
                            />
                          </label>
                          {activeCollection.schemaFields.map((f) => (
                            <label key={f.name} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              <span style={{ fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 600 }}>
                                {f.name} <span style={{ color: 'var(--dim)', fontWeight: 400 }}>{typeName(f.type)}</span>
                              </span>
                              {f.type === 'boolean' ? (
                                <select
                                  value={rowDraft[f.name] === 'true' ? 'true' : 'false'}
                                  onChange={(e) => setRowDraft((p) => ({ ...p, [f.name]: e.target.value }))}
                                  style={s.input}
                                >
                                  <option value="false">No</option>
                                  <option value="true">Yes</option>
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={rowDraft[f.name] ?? ''}
                                  onChange={(e) => setRowDraft((p) => ({ ...p, [f.name]: e.target.value }))}
                                  style={s.input}
                                />
                              )}
                            </label>
                          ))}
                        </div>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button type="submit" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-sm" disabled={agentWriting}>
                            {addingRow ? 'Add record' : 'Save changes'}
                          </button>
                          <button type="button" className="sn-sql-btn sn-sql-btn-sm" onClick={() => { setAddingRow(false); setEditingIndex(null); }}>
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    <div style={s.tableWrap}>
                      <table style={s.grid}>
                        <thead>
                          <tr>
                            <th style={{ ...s.th, width: 110 }}>Actions</th>
                            <th style={s.th}>id</th>
                            {activeCollection.schemaFields.map((f) => (
                              <th key={f.name} style={s.th}>{f.name}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRecords.length === 0 ? (
                            <tr>
                              <td colSpan={activeCollection.schemaFields.length + 2} style={{ ...s.td, textAlign: 'center', color: 'var(--dim)', padding: 24 }}>
                                {rowSearch ? 'No record has that in it.' : 'No records yet. The app starts with any you add here.'}
                              </td>
                            </tr>
                          ) : (
                            filteredRecords.map(({ rec, idx }) => (
                              <tr key={`${String(rec.id ?? idx)}-${idx}`}>
                                <td style={{ ...s.td, whiteSpace: 'nowrap' }}>
                                  <button
                                    type="button"
                                    className="sn-sql-btn sn-sql-btn-row"
                                    disabled={agentWriting}
                                    onClick={() => openEditRowForm(idx)}
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    className="sn-sql-btn sn-sql-btn-row sn-sql-btn-danger"
                                    disabled={agentWriting}
                                    onClick={() => handleDeleteCollectionRow(idx)}
                                  >
                                    Delete
                                  </button>
                                </td>
                                <td style={s.td}>{String(rec.id ?? '')}</td>
                                {activeCollection.schemaFields.map((f) => {
                                  const v = readRecordField(rec, f.name);
                                  const text = v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
                                  return <td key={f.name} style={s.td} title={text}>{text}</td>;
                                })}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <>
                    <div style={s.tableWrap}>
                      <table style={s.grid}>
                        <thead>
                          <tr>
                            <th style={s.th}>Field</th>
                            <th style={s.th}>Type</th>
                            <th style={s.th}>Required</th>
                            <th style={s.th}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {activeCollection.schemaFields.length === 0 ? (
                            <tr>
                              <td colSpan={4} style={{ ...s.td, textAlign: 'center', color: 'var(--dim)', padding: 18 }}>
                                No fields defined yet. Add a field below.
                              </td>
                            </tr>
                          ) : (
                            activeCollection.schemaFields.map((f) => (
                              <tr key={f.name}>
                                <td style={{ ...s.td, fontWeight: 600 }}>{f.name}</td>
                                <td style={s.td}>{typeName(f.type)}</td>
                                <td style={s.td}>{f.required ? 'Yes' : 'No'}</td>
                                <td style={s.td}>
                                  <button
                                    type="button"
                                    className="sn-sql-btn sn-sql-btn-row sn-sql-btn-danger"
                                    disabled={agentWriting}
                                    onClick={() => handleDropCollectionField(f.name)}
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    <form onSubmit={handleAddCollectionField} style={s.card}>
                      <h3 style={s.heading}>Add a field</h3>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          type="text"
                          aria-label="New field name"
                          placeholder="priority"
                          value={newFieldName}
                          onChange={(e) => setNewFieldName(e.target.value)}
                          style={{ ...s.input, width: 170 }}
                          required
                        />
                        <select
                          aria-label="New field type"
                          value={newFieldType}
                          onChange={(e) => setNewFieldType(e.target.value as 'string' | 'number' | 'boolean' | 'date')}
                          style={s.input}
                        >
                          {(['string', 'number', 'boolean', 'date'] as const).map((type) => (
                            <option key={type} value={type}>{typeName(type)}</option>
                          ))}
                        </select>
                        <input
                          type="text"
                          aria-label="Value for the records already here"
                          placeholder="Value for records already here"
                          value={newFieldDefault}
                          onChange={(e) => setNewFieldDefault(e.target.value)}
                          style={{ ...s.input, width: 250 }}
                        />
                        <button type="submit" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-sm" disabled={agentWriting}>
                          Add field
                        </button>
                      </div>
                    </form>
                  </>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {designer}
    </div>
  );
};
