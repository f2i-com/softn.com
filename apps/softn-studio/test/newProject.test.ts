/** @vitest-environment jsdom */
/**
 * A new project from what a person typed: its name, its brief, and the files
 * it starts from. The box on the start page asks for one thing, a
 * description, so everything else has to follow from it.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { finishedBrief, newBrief, placeProject, prepareProject, takeNameFromApp } from '../src/lib/newProject';
import { revisionNotes } from '../src/lib/studioProject';
import { pageScriptToEdit } from '../src/lib/sourceKinds';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

beforeEach(() => {
  useWorkspaceStore.getState().reset();
  useVFSStore.getState().reset();
  useAIStore.getState().resetSession();
});

describe('the name of an app nobody named', () => {
  it('is not cut out of the sentence that asked for it', () => {
    for (const text of ['a place to write down the books I lend and when they come back', 'Build a timer', '予約一覧、顧客と自転車', '!!!']) {
      expect(finishedBrief(newBrief({ text, kind: 'app' })).appName).toBe('New app');
      expect(finishedBrief(newBrief({ text, kind: 'game' })).appName).toBe('New game');
    }
  });

  it('is the one the person wrote, when they wrote one', () => {
    const brief = { ...newBrief({ text: ' A timer ', kind: 'app' }), appName: ' Egg clock ' };
    expect(finishedBrief(brief)).toMatchObject({ appName: 'Egg clock', description: 'A timer' });
  });

  const named = async (appName: string, manifestName: unknown) => {
    placeProject(await prepareProject({ ...newBrief({ text: 'A timer', kind: 'app' }), appName }));
    const manifest = { ...JSON.parse(String(useVFSStore.getState().readFile('manifest.json'))), name: manifestName };
    useVFSStore.getState().applyTransaction([{ op: 'update', path: 'manifest.json', content: JSON.stringify(manifest) }], 'ai', 'run-step-1');
    takeNameFromApp();
    return useWorkspaceStore.getState().projectName;
  };
  it('is the one the AI gives it, and a name the person chose stays', async () => {
    expect(await named('', ' Egg timer ')).toBe('Egg timer');
    expect(await named('Egg clock', 'Egg timer')).toBe('Egg clock');
    for (const useless of ['', 'New app', 'x'.repeat(65), 7]) expect(await named('', useless)).toBe('New app');
  });
});

describe('a new project', () => {
  it('needs no more than a description', async () => {
    const project = await prepareProject(newBrief({ text: 'A tea diary', kind: 'app' }));
    placeProject(project);
    const workspace = useWorkspaceStore.getState();
    expect(workspace.projectName).toBe('New app');
    expect(workspace.brief).toMatchObject({ appFormat: 'container', target: 'web', pages: [], collections: [], authNeeded: false });
    const manifest = JSON.parse(String(useVFSStore.getState().readFile('manifest.json')));
    expect(manifest).toMatchObject({ name: 'New app', main: 'index.html' });
    // The page it opens on says that it is empty and what to do about it.
    const script = String(useVFSStore.getState().readFile('main.js'));
    expect(script).toContain('This page is empty. Have the AI build it, or open main.js and write it yourself.');
    expect(script).not.toMatch(/starter container|<h2>Home/i);
  });

  // Recorded as an AI turn, the files a project starts from were the oldest row of the History
  // panel, and Revert AI changes, pressed to take back a run, took the whole project with it.
  it('is where its history begins: taking back what the AI did leaves it whole', async () => {
    placeProject(await prepareProject(newBrief({ text: 'A tea diary', kind: 'app' })));
    const start = [...useVFSStore.getState().files.keys()].sort();
    expect(useVFSStore.getState().history).toEqual([]);
    expect(useVFSStore.getState().journal).toEqual([]);
    useVFSStore.getState().applyTransaction([{ op: 'update', path: 'index.html', content: '<App />' }], 'ai', 'run-step-1');
    useVFSStore.getState().revertAIChanges();
    expect([...useVFSStore.getState().files.keys()].sort()).toEqual(start);
    expect(useVFSStore.getState().readFile('index.html')).not.toBe('<App />');
  });

  it('is a playable scene when it is a game, with the scores API when that was asked for', async () => {
    const brief = { ...newBrief({ text: 'Spot five coins on the island.', kind: 'game' }), gameTemplate: 'grove' as const, containerBackend: 'typescript' as const };
    placeProject(await prepareProject({ ...brief, logicLanguage: 'typescript' }));
    const { files, journal } = useVFSStore.getState();
    const scene = JSON.parse(String(files.get('scene.json')!.content));
    expect(scene.name).toBe('New game');
    expect(scene.nodes.filter((node: { role: string }) => node.role === 'pickup')).toHaveLength(5);
    expect(pageScriptToEdit('index.html', String(files.get('index.html')!.content), files)).toBe('game.ts');
    expect(files.get('backend/index.ts')!.content).toContain('game.db');
    expect(journal).toEqual([]);
  }, 10_000);

  it('starts from the 2D scene that the words ask for, and says so in the plan', async () => {
    const scene = (text: string) => newBrief({ text, kind: 'game' }).gameTemplate;
    expect(scene('A 2D platformer with a knight')).toBe('platformer-2d');
    expect(scene('Pixel art dungeon with keys')).toBe('adventure-2d');
    expect(scene('A top-down farm')).toBe('adventure-2d');
    expect(scene('A space shooter')).toBe('shooter-2d');
    expect(scene('A 3D space shooter')).toBeUndefined();
    expect(scene('A platformer with a fox')).toBeUndefined();
    expect(newBrief({ text: 'A 2D plan of my garden', kind: 'app' })).not.toHaveProperty('gameTemplate');
    const { blueprint, files } = await prepareProject(newBrief({ text: 'A 2D platformer with a knight', kind: 'game' }));
    expect(blueprint.assumptions[0]).toMatch(/2D platformer.*agent can change/);
    const project = JSON.parse(String(files.find((file) => file.path === 'scene.json')!.content));
    expect(project.flat).toMatchObject({ view: 'side' });
    expect(project.name).toBe('New game');
  }, 10_000);

  it('keeps the person’s notes when it is laid out again from a changed brief', async () => {
    const brief = newBrief({ text: 'A tea diary', kind: 'app' });
    const { blueprint } = await prepareProject(brief);
    const noted = { ...blueprint, assumptions: [...blueprint.assumptions, 'Revision note: Newest first'] };
    const again = await prepareProject({ ...brief, pages: ['Teas'] }, noted);
    expect(revisionNotes(again.blueprint)).toEqual(['Newest first']);
    expect(again.blueprint.pages.map((page) => page.name)).toEqual(['Teas']);
  });
});
