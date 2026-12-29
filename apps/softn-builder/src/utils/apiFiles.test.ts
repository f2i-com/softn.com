// @vitest-environment jsdom
/** The app's tables and API in a project of Builder's: put in, exported, opened again, and changed. */
import { expect, it } from 'vitest';
import { planApi, readApiDesign, type ApiDesign } from '@softn/editor-shared/apiDesign';
import { applyBuilderApiFiles, readBuilderApiFiles } from './backendFiles';
import { buildProjectBundle } from './buildProjectBundle';
import { loadBundle } from './bundleLoader';
import { startNewProject } from './newProject';
import { commitProjectSnapshot, prepareProjectSnapshot } from './openProject';
import { useFilesStore } from '../stores/filesStore';

const customers = { name: 'customers', fields: [{ name: 'name', type: 'TEXT' as const, required: true }] };
const design = (...tables: ApiDesign['tables']): ApiDesign => ({ version: 1, database: 'app', tables });

it('keeps the design and what somebody wrote beside it through an export', async () => {
  startNewProject({ name: 'Shop', description: '', theme: 'dark', template: 'blank', format: 'web', language: 'javascript', pythonPackages: [] });
  const active = useFilesStore.getState().activeFileId;
  const plan = planApi(readBuilderApiFiles(), design(customers));
  applyBuilderApiFiles(plan.changes, plan.drops);
  expect(useFilesStore.getState().activeFileId).toBe(active);
  const id = [...useFilesStore.getState().logicFiles.values()].find(({ path }) => path === 'backend/api.js')!.id;
  const mine = `// Mine.\n${readBuilderApiFiles()['backend/api.js']}`;
  useFilesStore.getState().updateLogicFile(id, mine);

  const bytes = await buildProjectBundle();
  commitProjectSnapshot(prepareProjectSnapshot(await loadBundle(bytes)));
  const files = readBuilderApiFiles();
  expect(readApiDesign(files)).toEqual(design(customers));
  expect(files['backend/api.js']).toBe(mine);
  expect(JSON.parse(files['manifest.json'])).toMatchObject({ backend: { entry: 'backend/api.js' }, databases: [{ name: 'app', schemaVersion: 2, migrations: [{ version: 2, file: 'backend/migrations/002_api.sql' }] }] });

  const next = planApi(files, design({ ...customers, fields: [...customers.fields, { name: 'phone', type: 'TEXT' }] }));
  expect(next.migration).toMatchObject({ version: 3, up: 'ALTER TABLE "customers" ADD COLUMN "phone" TEXT;\n' });
  applyBuilderApiFiles(next.changes, next.drops);
  expect(readBuilderApiFiles()['backend/api.js'].startsWith('// Mine.\n')).toBe(true);
  const last = planApi(readBuilderApiFiles(), design());
  applyBuilderApiFiles(last.changes, last.drops);
  expect(Object.keys(readBuilderApiFiles()).filter((path) => path.startsWith('tests/'))).toEqual([]);
});
