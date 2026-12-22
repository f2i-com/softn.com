/**
 * Builder wrapper around the shared `@softn/editor-shared/SqliteDatabaseAdmin`.
 */

import React, { useMemo } from 'react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import {
  SqliteDatabaseAdmin as SharedSqliteDatabaseAdmin,
  type SqliteDatabaseAdminHost,
} from '@softn/editor-shared/SqliteDatabaseAdmin';
import { useProjectStore } from '../../stores/projectStore';
import { useFilesStore } from '../../stores/filesStore';
import { toast } from '../../stores/notificationStore';
import { askConfirm } from '../../utils/confirm';
import {
  createProjectSqliteDatabase,
  currentAssetFiles,
  detectProjectSqliteDatabases,
  persistSqliteBytesToProject,
  readProjectSqliteTextFile,
} from '../../utils/sqliteDatabase';

export interface SqliteDatabaseAdminProps {
  /** The switch between the kinds of data, at the start of the bar. */
  modeSwitch?: React.ReactNode;
  /** The way to the guide, at the end of it. */
  guide?: React.ReactNode;
}

export function SqliteDatabaseAdmin({ modeSwitch, guide }: SqliteDatabaseAdminProps) {
  const source = useProjectStore((state) => state.source);
  const projectId = useProjectStore((state) => state.projectId);
  const logicFiles = useFilesStore((state) => state.logicFiles);
  const assetFiles = useFilesStore((state) => state.assetFiles);
  const nodes = useFilesStore((state) => state.nodes);

  const databases = useMemo(
    () => detectProjectSqliteDatabases(source, logicFiles, currentAssetFiles({ assetFiles, nodes })),
    [source, logicFiles, assetFiles, nodes]
  );

  const host = useMemo<SqliteDatabaseAdminHost>(
    () => ({
      projectId,
      databases,
      runtimeUrl: hostedContainerOptions().runtimeUrl,
      readTextFile: (path) =>
        readProjectSqliteTextFile(
          path,
          useFilesStore.getState().logicFiles,
          useProjectStore.getState().source.extraEntries
        ),
      persistBytes: (db, bytes) => {
        persistSqliteBytesToProject(db, bytes);
      },
      createDatabase: (rawName, opts) => createProjectSqliteDatabase(rawName, opts),
      notify: {
        success: (msg) => toast.success(msg),
        info: (msg) => toast.info(msg),
        error: (msg) => toast.error(msg),
      },
      confirm: (message, opts) => askConfirm(message, opts),
    }),
    [projectId, databases]
  );

  return <SharedSqliteDatabaseAdmin host={host} modeSwitch={modeSwitch} guide={guide} />;
}
