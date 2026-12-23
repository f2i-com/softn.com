import { openBundleArchive } from '@softn/bundle-format';
import type { GameEditSession } from '../../../shared/GameEditorDialog';
import { createFlatProject, createGrove, createProject, gameFileChanges, playFiles, projectFromFiles, validateProject } from '../../../shared/gameStudio';
import { useProjectStore } from '../stores/projectStore';
import { buildProjectBundle } from './buildProjectBundle';
import { parseBundleFiles } from './bundleExporter';
import { loadBundleContents } from './bundleLoader';
import { prepareProjectSnapshot, type ProjectSnapshot } from './openProject';

const encoder = new TextEncoder();
const encode = (content: string | Uint8Array) => typeof content === 'string' ? encoder.encode(content) : content;
const snapshot = (files: Map<string, Uint8Array>) => prepareProjectSnapshot(loadBundleContents(parseBundleFiles(files)));

export type GameStart = 'grove' | 'blank' | 'platformer-2d' | 'blank-2d';
export function newGameSnapshot(name: string, template: GameStart, language: 'js' | 'ts') {
  const scene = template === 'grove' ? createGrove() : template === 'blank' ? createProject() : createFlatProject(template === 'blank-2d' ? 'blank' : 'platformer', name);
  const project = validateProject({ ...scene, name, language });
  return snapshot(new Map(Object.entries(playFiles(project)).map(([path, value]) => [path, encode(value)])));
}

export async function prepareGameEdit(commit: (next: ProjectSnapshot) => void): Promise<GameEditSession> {
  // Builder separates editable files from retained binary assets. Assemble
  // them exactly as Preview does, including unsaved edits and nested levels.
  const { projectId, revision } = useProjectStore.getState();
  const bytes = await buildProjectBundle();
  const entries = openBundleArchive(bytes).readAll();
  const files = new Map(Array.from(entries, ([path, content]) => [path, { content }] as const));
  const project = projectFromFiles(files);
  return {
    project,
    apply(next) {
      const current = useProjectStore.getState();
      if (projectId !== current.projectId || revision !== current.revision) {
        throw new Error('This project changed in Builder. Save a copy in Game Studio and reopen the latest project.');
      }
      const changes = gameFileChanges(files, project, validateProject(next));
      if (!changes.length) return;
      const updated = new Map(entries);
      for (const change of changes) {
        if (change.op === 'delete') updated.delete(change.path);
        else if (change.content !== undefined) updated.set(change.path, encode(change.content));
      }
      commit(snapshot(updated));
    },
  };
}
