/**
 * A new project from what a person says they want to make: the brief that
 * holds it, the plan and the starting files laid out from the brief, and the
 * stores they are put into. The start page's box, the brief form and the
 * ready-made game all begin here, so a project is the same whichever way it
 * was started.
 */

import type { Idea, IdeaKind } from '@softn/bundle-format/links';
import { hostedWebContainersEnabled, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import type { AgentTask, Blueprint, ProjectBrief } from '../types/studio';
import { useVFSStore, useWorkspaceStore } from '../stores';
import { openOnReadableFile } from './copyOpened';
import { generateBlueprintFromBrief, generateTaskGraph, resolveManifest, scaffoldProjectFiles, withRevisionNotesOf } from './studioProject';

/** The brief becomes manifest.name, and the bundle inspector refuses more than this. */
export const APP_NAME_LIMIT = 64;

/**
 * What an app is called until somebody names it. It was named by cutting the
 * sentence that asked for it: "a place to write down the books I lend" became
 * "Place to write down the books I lend", which nobody would have chosen.
 */
export const unnamed = (kind: IdeaKind): string => (kind === 'game' ? 'New game' : 'New app');
export const isUnnamed = (name: string): boolean => name === 'New app' || name === 'New game';

/** An app nobody has named takes the name the AI gave it in manifest.json. One that a person named keeps it. */
export function takeNameFromApp(): void {
  const ws = useWorkspaceStore.getState();
  if (!isUnnamed(ws.projectName)) return;
  const name = resolveManifest(useVFSStore.getState().files)?.name;
  if (typeof name === 'string' && name.trim() && name.trim().length <= APP_NAME_LIMIT && !isUnnamed(name.trim())) ws.setProjectName(name.trim());
}

/** Whether this editor makes web apps: a FormLogic site may not run them yet. */
export function supportsWebApps(): boolean {
  return !isHostedEditor() || hostedWebContainersEnabled();
}

/** The 2D scene that an idea asks for in so many words. It can be changed in the form. */
function sceneFor(text: string): Pick<ProjectBrief, 'gameTemplate'> {
  if (/\b3-?d\b/i.test(text)) return {};
  const flat = /\b2-?d\b|pixel[- ]?art|side[- ]?scroll|top[- ]?down/i.test(text);
  if (/shoot ?'?em ?up|\bshmup|space (shooter|invaders)/i.test(text) || (flat && /shoot|space ?ship|spaceship|aliens?\b/i.test(text))) return { gameTemplate: 'shooter-2d' };
  if (/top[- ]?down/i.test(text) || (flat && /adventure|\brpg\b|maze|dungeon|farm|explor|village/i.test(text))) return { gameTemplate: 'adventure-2d' };
  return flat ? { gameTemplate: 'platformer-2d' } : {};
}

/** The brief for an idea, with everything the person was not asked about at its default. */
export function newBrief(idea: Idea): ProjectBrief {
  const web = supportsWebApps();
  return {
    appName: '',
    description: idea.text,
    target: 'web',
    pages: [],
    collections: [],
    authNeeded: false,
    style: 'clean',
    appFormat: web ? 'container' : 'ui',
    ...(idea.kind === 'game' && web ? { gameStudio: true, ...sceneFor(idea.text) } : {}),
    logicLanguage: 'javascript',
    referenceImages: [],
  };
}

/** `brief` as a project is made from it: with a name to go by, and no space around what was typed. */
export function finishedBrief(brief: ProjectBrief): ProjectBrief {
  const description = brief.description.trim();
  return { ...brief, description, appName: brief.appName.trim() || unnamed(brief.gameStudio ? 'game' : 'app') };
}

export interface NewProject {
  brief: ProjectBrief;
  blueprint: Blueprint;
  tasks: AgentTask[];
  files: Array<{ path: string; content: string | Uint8Array }>;
}

/**
 * Lay out the project a brief asks for. Nothing is replaced yet: a game's
 * starter is downloaded the first time, and a download that fails must leave
 * the open project as it is. `revised` is the plan this one is made again
 * from, whose notes it keeps.
 */
export async function prepareProject(asked: ProjectBrief, revised: Blueprint | null = null): Promise<NewProject> {
  const brief = finishedBrief(asked);
  const blueprint = withRevisionNotesOf(generateBlueprintFromBrief(brief), revised);
  const files = brief.gameStudio
    ? (await import('./agent/gameTools')).gameStarterFiles(brief, blueprint)
    : scaffoldProjectFiles(brief, blueprint);
  return { brief, blueprint, tasks: generateTaskGraph(blueprint, brief), files };
}

/**
 * Put a project that was laid out into the stores. Its files are where the
 * project starts, not something the AI did to it: they are placed, as a
 * restored project's are, and the history begins empty. Recorded as an AI
 * turn, they were the oldest row of the History panel, and Revert AI changes,
 * pressed to take back a run, took the whole project with it.
 */
export function placeProject({ brief, blueprint, tasks, files }: NewProject): void {
  const vfs = useVFSStore.getState();
  vfs.reset();
  vfs.hydrateFiles(files);
  const ws = useWorkspaceStore.getState();
  ws.setProjectName(brief.appName);
  ws.setBrief(brief);
  ws.setBlueprint(blueprint);
  ws.setTaskGraph(tasks);
  ws.setActivePage(blueprint.pages[0]?.id ?? null);
  ws.setMode('structure');
  openOnReadableFile(useVFSStore.getState().files);
  ws.addConsoleOutput(`Laid out ${brief.appName}: ${files.length} starting files.`);
}
