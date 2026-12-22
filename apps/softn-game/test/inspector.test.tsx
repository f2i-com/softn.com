// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createProject, makeNode, maxNodes, type GameNode, type GameProject } from '@softn/game';
import { SourceEditor } from '../src/SourceEditor';
import { useDialogUndo } from '../src/undoKeys';
import { autosave, captureDownloads, draft, draftKey, openEditor, scene, stored, stubBrowser } from './editorHarness';

// A draft is written a moment after each change, and these make many.
vi.setConfig({ testTimeout: 30000 });
beforeEach(stubBrowser);
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
type Editor = Awaited<ReturnType<typeof openEditor>>;
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
async function open(project: GameProject) {
  localStorage.setItem(draftKey, draft(project));
  return openEditor();
}
const tab = (editor: Editor, name: string) => act(async () => {
  [...editor.host.querySelectorAll<HTMLButtonElement>('nav[aria-label=Workspace] button')].find(b => b.textContent === name)!.click();
});
const row = (editor: Editor, name: string) => [...editor.host.querySelectorAll<HTMLButtonElement>('.tree-list .node')].find(b => b.textContent === name)!;
const select = (editor: Editor, name: string, more: MouseEventInit = {}) =>
  act(async () => { row(editor, name).dispatchEvent(new MouseEvent('click', { bubbles: true, ...more })); });
/** A field by its accessible name or by the words beside it. */
const field = (editor: Editor, name: string) => {
  const found = [...editor.host.querySelectorAll<Field>('input,select,textarea')].find(f =>
    f.getAttribute('aria-label') === name || f.closest('label')?.querySelector('span')?.textContent === name);
  if (!found) throw new Error('No field ' + name);
  return found;
};
const shows = (editor: Editor, name: string) => { try { return !!field(editor, name); } catch { return false; } };
/** What a person does with the field: go there, then change it. */
async function use(target: Field, value: string | boolean) {
  await act(async () => target.focus());
  await act(async () => {
    if (typeof value === 'boolean') return (target as HTMLInputElement).click();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
async function press(target: Element, key: string, more: KeyboardEventInit = { ctrlKey: true }) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}
const box = (id: string, more: Partial<GameNode> = {}) => makeNode('box', id, { name: 'Box ' + id, ...more });

it('undoes a change with the keyboard still in the field that made it', async () => {
  const editor = await open(scene('Undo'));
  await editor.click('Scene settings');
  for (const [name, value, read] of [
    ['Sunlight', '6', p => p.sun], ['Sunlight value', '5', p => p.sun], ['Colour', '#112233', p => p.background],
    ['Shadows follow the view', true, p => p.shadows], ['Ground', 'none', p => p.physics?.floor],
    ['Name', 'Other', p => p.name],
  ] as [string, string | boolean, (p: GameProject) => unknown][]) {
    await autosave();
    const before = read(stored());
    await use(field(editor, name), value);
    await autosave();
    expect(read(stored()), name).not.toEqual(before);
    expect(await press(field(editor, name), 'z'), name).toBe(true);
    await autosave();
    expect(read(stored()), name).toEqual(before);
    expect(document.activeElement, name).toBe(field(editor, name));
    await press(field(editor, name), 'y');
    await autosave();
    expect(read(stored()), name).not.toEqual(before);
    await press(field(editor, name), 'z');
  }
  await editor.close();
});

it('leaves text that the project does not have yet to the browser', async () => {
  const editor = await open(scene('Undo'));
  await editor.click('Scene settings');
  await use(field(editor, 'Sunlight'), '6');
  const search = editor.host.querySelector<HTMLInputElement>('.search input')!;
  await use(search, 'cra');
  expect(await press(search, 'z')).toBe(false);
  await autosave();
  expect(stored().sun).toBe(6);
  // With the search empty again there is nothing of its own to undo.
  await use(search, '');
  expect(await press(search, 'z')).toBe(true);
  await autosave();
  const { sun } = stored();
  expect(sun).not.toBe(6);
  // A number out of range is not in the project either.
  await use(field(editor, 'Sunlight value'), '900');
  expect(await press(field(editor, 'Sunlight value'), 'z')).toBe(false);
  await autosave();
  expect(stored().sun).toBe(sun);
  await editor.close();
});

it('undoes a script after Play has rebuilt the text area, and shows where', async () => {
  const code = 'export function update() {}\n' + '// line\n'.repeat(5);
  const editor = await open({ ...scene('Script'), code });
  await tab(editor, 'Script');
  await use(field(editor, 'Game script'), 'nonsense');
  await tab(editor, 'Scene');
  await tab(editor, 'Script');
  const text = field(editor, 'Game script') as HTMLTextAreaElement;
  expect(text.value).toBe('nonsense');
  await act(async () => text.focus());
  expect(await press(text, 'z')).toBe(true);
  expect((field(editor, 'Game script') as HTMLTextAreaElement).value).toBe(code);
  await editor.close();
});

it('keeps the caret at the change that an undo made', async () => {
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  const show = (value: string) => act(async () => root.render(<SourceEditor label="Code" language="js" value={value} onChange={() => {}}/>));
  await show('one\ntwo\nthree');
  const text = host.querySelector('textarea')!;
  await act(async () => text.focus());
  await show('one\n2\nthree');
  expect([text.selectionStart, text.selectionEnd]).toEqual([5, 5]);
  await act(async () => root.unmount());
});

it('gives a dialog with a draft of its own the same keys, and no dialog under it', async () => {
  const outer = vi.fn();
  function Draft() {
    const [steps, set] = useState([1]);
    useDialogUndo(steps, () => { outer(); set(s => s.slice(0, -1)); }, () => {});
    return <input type="range" aria-label="Amount" value={steps[steps.length - 1]} onChange={e => set([...steps, e.target.valueAsNumber])}/>;
  }
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  await act(async () => root.render(<Draft/>));
  const range = host.querySelector('input')!;
  await use(range, '40');
  expect(range.value).toBe('40');
  await press(range, 'z');
  expect(range.value).toBe('1');
  await act(async () => root.unmount());
  await press(document.body, 'z');
  expect(outer).toHaveBeenCalledTimes(1);
});

it('sets the role, colour, sound and body of several objects, one undo for each', async () => {
  const nodes = [box('a', { color: '#ff0000' }), box('b', { color: '#00ff00', body: { type: 'static' } }), makeNode('fox', 'fox', { name: 'Fox', role: 'player' })];
  const editor = await open({ ...scene('Many', nodes), sounds: { bell: 'data:audio/wav;base64,AAAA' } });
  await select(editor, 'Box a');
  await select(editor, 'Box b', { ctrlKey: true });
  const role = () => field(editor, 'Role') as HTMLSelectElement, body = () => field(editor, 'Body') as HTMLSelectElement;
  const chosen = (f: Field) => (f as HTMLSelectElement).selectedOptions[0].textContent;
  expect([chosen(role()), chosen(body()), chosen(field(editor, 'Sound'))]).toEqual(['Scenery', 'Mixed', 'None']);
  expect(field(editor, 'Colour').closest('label')!.textContent).toBe('Mixed');
  // A scene has one player, so several objects cannot take that role.
  expect([...role().options].map(o => o.value)).toEqual(['scenery', 'solid', 'pickup']);
  await use(role(), 'pickup');
  await use(field(editor, 'Colour'), '#0000ff');
  await use(field(editor, 'Sound'), 'bell');
  await use(body(), 'dynamic');
  await autosave();
  const both = () => stored().nodes.slice(0, 2).map(({ role, color, sound, body }) => [role, color, sound?.clip, sound?.on, body?.type]);
  expect(both()).toEqual([['pickup', '#0000ff', 'bell', 'pickup', 'dynamic'], ['pickup', '#0000ff', 'bell', 'pickup', 'dynamic']]);
  expect(field(editor, 'Colour').closest('label')!.textContent).toBe('#0000FF');
  for (const left of [['static', 'bell', '#0000ff', 'pickup'], ['static', undefined, '#0000ff', 'pickup'], ['static', undefined, '#00ff00', 'pickup'], ['static', undefined, '#00ff00', 'scenery']]) {
    await press(role(), 'z');
    await autosave();
    const { body, sound, color, role: is } = stored().nodes[1];
    expect([body?.type, sound?.clip, color, is]).toEqual(left);
  }
  // The player keeps its role, or the game has nobody to steer, and the only body it can have.
  await select(editor, 'Fox', { ctrlKey: true });
  await use(role(), 'solid');
  await autosave();
  expect(stored().nodes.map(n => n.role)).toEqual(['solid', 'solid', 'player']);
  await use(body(), 'static');
  await autosave();
  expect(stored().nodes.map(n => n.body?.type)).toEqual(['static', 'static', undefined]);
  expect(editor.alerts()).toBe('');
  await editor.close();
});

it('makes room to walk when a landscape is turned on, as one step', async () => {
  const editor = await open(scene('Walk'));
  await editor.click('Scene settings');
  const biome = () => field(editor, 'Landscape biome');
  const area = () => { const { landscape, radius } = stored(); return [landscape?.biome, radius]; };
  await use(biome(), 'autumn');
  await autosave();
  expect(area()).toEqual(['autumn', 80]);
  await press(biome(), 'z');
  await autosave();
  expect(area()).toEqual([undefined, 4.45]);
  // An area that the author has chosen stays.
  await use(field(editor, 'Play radius'), '12');
  await use(biome(), 'alpine');
  await autosave();
  expect(area()).toEqual(['alpine', 12]);
  await editor.close();
});

it('starts Win or lose as a loss after a fall', async () => {
  const editor = await open(scene('Fall'));
  await tab(editor, 'Logic');
  const add = async (name: string) => { await editor.click('Add node'); await editor.click(name); };
  await add('Player falls below');
  await add('Win or lose');
  await autosave();
  expect(stored().graph!.nodes.map(n => 'result' in n ? n.result : n.kind)).toEqual(['fall', 'lose']);
  await editor.close();
});

it('hides the win screen as soon as the author goes on building', async () => {
  const editor = await open({ ...scene('Screens', [box('a')]), hud: { items: [] , win: { title: 'You win!' } } });
  const pressed = () => editor.button('Hide this screen');
  await editor.click('Scene settings');
  await editor.click('Show this screen');
  expect(pressed()).toBeTruthy();
  await select(editor, 'Box a');
  await editor.click('Scene settings');
  expect(pressed()).toBeUndefined();
  await editor.click('Show this screen');
  await tab(editor, 'Logic');
  await tab(editor, 'Scene');
  expect(pressed()).toBeUndefined();
  await editor.close();
});

it('counts what a copy would make before it copies', async () => {
  const editor = await open(scene('Full', Array.from({ length: 300 }, (_, i) => box('n' + i))));
  await select(editor, 'Box n0');
  await press(document.body, 'a');
  await press(document.body, 'd');
  expect(editor.alerts()).toBe('A scene holds up to ' + maxNodes + ' objects. This would make 600.');
  // The next change that works takes the message away.
  await select(editor, 'Box n1');
  await press(document.body, 'd');
  expect(editor.alerts()).toBe('');
  await editor.close();
});

it('says so when a file has been saved', async () => {
  const files = captureDownloads(), editor = await open(scene('My: game'));
  await editor.click('Share');
  await editor.click('Download .softn');
  await vi.waitFor(async () => { await act(async () => {}); expect(files).toHaveLength(1); }, 10000);
  expect(files[0].name).toBe('My- game.softn');
  expect(editor.host.querySelector('.saved-notice')!.textContent).toBe('Saved My- game.softn.');
  await editor.close();
}, 20000);

it('lets an interaction be used again, and says what a body does', async () => {
  const lamp = makeNode('lantern', 'lamp', { name: 'Lamp', interaction: { radius: 2, objective: 'light', message: 'Lit.' } });
  const editor = await open(scene('Lamp', [lamp, box('a')]));
  expect(editor.text()).toContain('Press E, or X / Square on a gamepad, in range to use it once.');
  await use(field(editor, 'Can be used again'), true);
  await autosave();
  expect(stored().nodes[0].interaction!.again).toBe(true);
  expect(editor.text()).toContain('as often as you like');
  await use(field(editor, 'Can be used again'), true);
  await autosave();
  expect(stored().nodes[0].interaction).toEqual(lamp.interaction);
  await select(editor, 'Box a');
  expect(editor.text()).toContain('Add a body under Physics to enable collisions.');
  await use(field(editor, 'Body'), 'static');
  expect(editor.text()).not.toContain('Add a body under Physics to enable collisions.');
  await editor.close();
});

it('lists a key with two jobs once, and keeps a unit beside its word', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const editor = await open({ ...scene('Keys'), graph: { nodes: [' ', 'r', 'e', 'x'].map((key, i) => ({ id: 'k' + i, kind: 'key', key, x: 0, y: i * 100 })) } });
  await editor.click('Scene settings');
  const keys = [...editor.host.querySelectorAll('.key-list > div')].map(d => d.textContent);
  expect(keys.slice(2)).toEqual(['SpaceJump and your LogicA / Cross', 'RRestart and your Logic', 'EscPauseStart', 'EYour LogicB / CircleX / Square', 'XYour Logic']);
  expect(errors.mock.calls.filter(([text]) => /same key/.test(String(text)))).toEqual([]);
  expect([...editor.host.querySelectorAll('.field > span')].map(s => s.textContent)).toContain('Sun direction\u00a0°');
  expect(shows(editor, 'Color')).toBe(false);
  await editor.close();
});

it('imports the sounds that work, names the others and clears the message next time', async () => {
  const bytes = (length: number) => Uint8Array.from({ length }, (_, i) => 'RIFF    WAVEfmt '.charCodeAt(i) || 0);
  const file = (name: string, data: Uint8Array) => Object.assign(new File([new Uint8Array(data)], name), {
    slice: (from: number, to: number) => ({ arrayBuffer: async () => data.slice(from, to).buffer }) });
  // jsdom plays nothing. This browser refuses a file that holds a 1.
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => 'blob:' + blob.size, revokeObjectURL() {} }));
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    setTimeout(() => this.src === 'blob:50' ? this.onerror?.(new Event('error')) : this.oncanplay?.(new Event('canplay')));
  });
  const editor = await open(scene('Sounds'));
  await editor.click('Scene settings');
  async function pick(...files: File[]) {
    const input = editor.host.querySelector<HTMLInputElement>('[aria-label="Sound files"]')!;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(resolve => setTimeout(resolve, 60)); });
  }
  await pick(file('Huge song.wav', bytes(33.5 * 1024 * 1024)), file('Coin pling.wav', bytes(40)), file('broken.wav', bytes(50)), file('Win.wav', bytes(60)));
  expect(editor.alerts()).toBe('Added Coin-pling and Win.\nHuge song.wav is 33.5 MB and there is room for 1.4 MB. A WAV file is large. Save it as MP3 or Ogg.\n' +
    'broken.wav is damaged and cannot be played.');
  await autosave();
  expect(Object.keys(stored().sounds!)).toEqual(['Coin-pling', 'Win']);
  await pick(file('Third.wav', bytes(70)));
  expect(editor.alerts()).toBe('');
  await editor.close();
});

it('offers no player as the place the player arrives at', async () => {
  const nodes = [makeNode('fox', 'fox', { name: 'Fox', role: 'player' }), makeNode('gate', 'gate', { name: 'Gate' })];
  const enter = (target: string) => ({ ...createProject('Arrive'), nodes, graph: { nodes: [{ id: 'e', kind: 'enter' as const, target, radius: 1, x: 0, y: 0 }] } });
  let editor = await open(enter('gate'));
  await tab(editor, 'Logic');
  const targets = () => [...(field(editor, 'Target object') as HTMLSelectElement).options].map(o => o.textContent);
  expect(targets()).toEqual(['Gate']);
  await editor.close();
  editor = await open(enter('$player'));
  await tab(editor, 'Logic');
  // An older project shows what it says.
  expect(targets()).toEqual(['Fox', 'Gate']);
  await editor.close();
});
