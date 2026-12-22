/**
 * DataWorkspace — Builder's Data view: what the open app keeps, and where.
 *
 * Three kinds, one at a time, with the words Agent's Data tab uses for them
 * (`editor-shared/DataStart`): lists each device has its own copy of, drawn as a diagram with
 * their sample records (`SchemaDesigner`); SQL databases (`SqliteDatabaseAdmin`); and the tables
 * of a FormLogic site (`HostedTables`), a kind only where the project has them, where Builder is
 * open inside FormLogic, or once it was asked for.
 *
 * An app that keeps nothing yet begins with the choice between them.
 */

import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { DataGuideLink, DataModeSwitch, DataStart, FIRST_TABLE, useAskedDataMode, type DataMode } from '@softn/editor-shared/DataStart';
import { useProjectStore } from '../../stores/projectStore';
import { useFilesStore } from '../../stores/filesStore';
import { useSchemaStore } from '../../stores/schemaStore';
import { createProjectSqliteDatabase, detectProjectSqliteDatabases } from '../../utils/sqliteDatabase';
import { PRODUCT_URLS } from '../../utils/siteUrls';
import { SqliteDatabaseAdmin } from './SqliteDatabaseAdmin';
import './database.css';

const Lists = lazy(() => import('./SchemaDesigner').then((module) => ({ default: module.SchemaDesigner })));
const HostedTables = lazy(() => import('./HostedTables'));

export function DataWorkspace({
  hosted = false,
  onSave,
  saveLabel = 'Return to FormLogic',
}: {
  hosted?: boolean;
  onSave?: () => void;
  saveLabel?: string;
}) {
  const projectId = useProjectStore((state) => state.projectId);
  const generation = useProjectStore((state) => state.workspaceGeneration);
  const source = useProjectStore((state) => state.source);
  const logicFiles = useFilesStore((state) => state.logicFiles);
  const assetFiles = useFilesStore((state) => state.assetFiles);
  const listCount = useSchemaStore((state) => state.entities.length);

  const sqliteDbs = useMemo(
    () => detectProjectSqliteDatabases(source, logicFiles, assetFiles),
    [source, logicFiles, assetFiles]
  );
  const usesFormLogic = useMemo(
    () => !!source.manifest?.server || [...source.extraEntries.keys()].some((path) => /^server\/.*\.(logic|sql)$/i.test(path)),
    [source]
  );

  // Until a person chooses, the kind shown is one the project has.
  const [asked, setMode] = useAskedDataMode(projectId);
  const mode: DataMode = asked
    ?? (sqliteDbs.length > 0 ? 'database' : hosted || (listCount === 0 && usesFormLogic) ? 'formlogic' : 'lists');
  // A table half typed in is still there after a look at the lists.
  const [tablesOpened, setTablesOpened] = useState(mode === 'formlogic');
  useEffect(() => { if (mode === 'formlogic') setTablesOpened(true); }, [mode]);

  const [nameFirst, setNameFirst] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const docs = PRODUCT_URLS?.docs;

  if (!hosted && asked === null && sqliteDbs.length === 0 && listCount === 0 && !usesFormLogic) {
    return (
      <DataStart
        onList={() => {
          useSchemaStore.getState().addEntity({ x: 200, y: 150 }, FIRST_TABLE);
          setNameFirst(true);
          setMode('lists');
        }}
        onDatabase={() => {
          setAdding(true);
          setError(null);
          createProjectSqliteDatabase('app', { runtimeUrl: hostedContainerOptions().runtimeUrl })
            .then(() => setMode('database'), (cause: unknown) => setError(cause instanceof Error ? cause.message : 'The database could not be added.'))
            .finally(() => setAdding(false));
        }}
        onFormLogic={() => setMode('formlogic')}
        busy={adding}
        error={error}
        docs={docs}
      />
    );
  }

  const modeSwitch = (
    <DataModeSwitch
      mode={mode}
      counts={{ lists: listCount, database: sqliteDbs.length }}
      formLogic={hosted || usesFormLogic || asked === 'formlogic'}
      onChange={setMode}
    />
  );
  const guide = <DataGuideLink mode={mode} docs={docs} />;

  return (
    <section className="bl-db-workspace" aria-label="Data">
      {mode === 'database' && <SqliteDatabaseAdmin modeSwitch={modeSwitch} guide={guide} />}
      {mode === 'lists' && (
        <Suspense fallback={<p role="status" className="bl-db-loading">Opening the lists…</p>}>
          <Lists modeSwitch={modeSwitch} guide={guide} nameFirst={nameFirst} />
        </Suspense>
      )}
      {(tablesOpened || mode === 'formlogic') && (
        <div className="bl-db-pane" hidden={mode !== 'formlogic'}>
          <div className="sn-data-bar">{modeSwitch}<div className="sn-data-bar-end">{guide}</div></div>
          <Suspense fallback={<p role="status" className="bl-db-loading">Opening the tables…</p>}>
            <HostedTables key={generation} onSave={hosted ? onSave : undefined} saveLabel={saveLabel} />
          </Suspense>
        </div>
      )}
    </section>
  );
}
