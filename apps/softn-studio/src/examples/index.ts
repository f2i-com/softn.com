import { useVFSStore, useWorkspaceStore } from '../stores';
import { greetCopy, openOnReadableFile } from '../lib/copyOpened';
import { generateTaskGraph, inferBlueprintFromFiles, inferBriefFromBlueprint, projectLogicLanguage, resolveManifest } from '../lib/studioProject';
import { projectContainerMode } from '../lib/sourceKinds';
import { resetProjectSessionForImport } from '../lib/projectSession';
import { READING_LIST } from './readingList';
import { READING_LIST_PYTHON } from './readingListPython';
import { BIRD_LOG } from './birdLog';
import { SHOP_NOTES } from './shopNotes';

/**
 * A bundled example: a complete project a first visit can open without a
 * provider key, a file to import or a network fetch. The dashboard used to
 * offer only "Start with AI" — which needs a key — and "Import bundle" —
 * which needs a bundle — so a novice with neither had nothing to press
 * that ended in a runnable, exportable project. The example is labelled as
 * one, in its name, so it is not mistaken for the person's own work.
 */
export interface ExampleProject {
  id: string;
  /** The project name the workspace takes; says "example" so the label survives into the recent list. */
  name: string;
  description: string;
  /**
   * How the start page shows it: a screenshot, 620 by 465, with its name, what it is and what it is
   * written in. Examples of one name are one card there, with a choice of what they are written in.
   */
  card: { name: string; kind: string; tag: string; picture: string };
  files: Array<{ path: string; content: string }>;
}

export const EXAMPLES: readonly ExampleProject[] = [
  READING_LIST,
  READING_LIST_PYTHON,
  BIRD_LOG,
  SHOP_NOTES,
];

export const DEFAULT_EXAMPLE: ExampleProject = READING_LIST;

/**
 * Put an example into the stores as a new project, the way an import is
 * put there: its files placed as the project that was opened (nothing to
 * undo: opening is not an edit), then the blueprint inferred from the
 * files, so the pages panel, the validator and the actions see the same
 * project an imported bundle would give them. It opens running, with its
 * files beside it and `sourceFile` behind Code. The caller owns the
 * workspace-claim and the checkpoint that precede replacing a project.
 */
export function openExampleInStores(example: Omit<ExampleProject, 'card'> = DEFAULT_EXAMPLE, sourceFile?: string): string {
  const projectId = resetProjectSessionForImport();
  useVFSStore.getState().openFiles(example.files);

  const ws = useWorkspaceStore.getState();
  ws.setProjectName(example.name);
  const snapshot = useVFSStore.getState().getSnapshot();
  const blueprint = inferBlueprintFromFiles(example.name, snapshot);
  const appFormat = projectContainerMode(snapshot) === 'web' ? 'container' : 'ui';
  const inferredBrief = inferBriefFromBlueprint(blueprint, projectLogicLanguage(snapshot), resolveManifest(snapshot)?.description, appFormat);
  ws.setBrief(inferredBrief);
  ws.setBlueprint(blueprint);
  ws.setBlueprintApproved(true);
  ws.setTaskGraph(generateTaskGraph(blueprint, inferredBrief));
  ws.setActivePage(blueprint.pages[0]?.id ?? null);
  ws.setLeftPanel('files');
  ws.setMode('design');
  openOnReadableFile(snapshot, sourceFile);
  ws.addConsoleOutput(`Opened ${example.name}. It is a copy: change it freely.`);
  greetCopy(example.name.replace(/ \(example\)$/, ''));
  return projectId;
}
