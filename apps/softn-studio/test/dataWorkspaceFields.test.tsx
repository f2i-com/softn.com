/** @vitest-environment jsdom */
/**
 * What an edit in the Data tab leaves as it was.
 *
 * Saving a record wrote every field of the collection from the form's text: a list became the text
 * `["x","y"]`, an object the same, null and a missing field became "", 0 or false, in fields nobody
 * had touched. And each save, of a record or of a field, wrote the schema again as names and types:
 * a field's default, its options and whatever else it held were gone.
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioDataWorkspace } from '../src/components/canvas/StudioDataWorkspace';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../src/stores';

type Json = Record<string, unknown>;

const FIELDS = [
  { id: 'f1', name: 'title', type: 'string', default: 'Untitled', description: 'What it is called' },
  { id: 'f2', name: 'state', type: 'select', options: ['open', 'done'], required: true },
  { id: 'f3', name: 'score', type: 'number' },
];
const FIRST = { id: 7, title: 'A', state: 'open', score: null, tags: ['x', 'y'], address: { city: 'Perth' }, due: null, created_at: '2026-01-01' };
const SECOND = { id: 'b', title: 'B', pinned: true, count: 4 };

let root: Root;
let container: HTMLDivElement;

const file = (): Json => JSON.parse(String(useVFSStore.getState().readFile('xdb/notes.xdb'))) as Json;
const button = (name: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(name))!;
const rows = () => [...container.querySelectorAll('tbody tr')];

function open(collection: Json): void {
  useVFSStore.getState().hydrateFiles([
    { path: 'manifest.json', content: JSON.stringify({ name: 'Notes', version: '1.0.0', main: 'ui/main.ui' }) },
    { path: 'xdb/notes.xdb', content: JSON.stringify(collection) },
  ]);
  act(() => root.render(<StudioDataWorkspace />));
}

/** The control of a field in the open form, by the name its label begins with. */
function field(name: string): HTMLInputElement | HTMLSelectElement {
  return [...container.querySelectorAll('form label')].find((label) => label.textContent!.startsWith(name))!.querySelector('input, select')!;
}

function fill(control: HTMLInputElement | HTMLSelectElement, value: string): void {
  act(() => {
    const type = control instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(type.prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useAIStore.getState().setAgentState('idle');
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.setState({ projectId: 'p1' });
  useVFSStore.getState().reset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('editing a record', () => {
  it.each([
    ['beside its id', (record: Json) => record],
    ['under data', ({ id, ...data }: Json) => ({ id, version: 3, data })],
  ])('changes the field that was edited, and nothing else (%s)', (_how, wrap) => {
    open({ collection: 'notes', schema: { alias: 'Notes', fields: FIELDS }, records: [wrap(FIRST), wrap(SECOND)] });
    act(() => rows()[0].querySelector('button')!.click());
    fill(field('title'), 'A, edited');
    act(() => button('Save changes').click());
    expect(file()).toEqual({
      collection: 'notes',
      schema: { alias: 'Notes', fields: FIELDS },
      records: [wrap({ ...FIRST, title: 'A, edited' }), wrap(SECOND)],
    });
  });

  it('writes a value given to an empty field, and the id only when it is changed', () => {
    open({ collection: 'notes', schema: { fields: FIELDS }, records: [FIRST, SECOND] });
    act(() => rows()[0].querySelector('button')!.click());
    fill(field('score'), '5');
    fill(field('pinned'), 'true');
    act(() => button('Save changes').click());
    act(() => rows()[1].querySelector('button')!.click());
    fill(field('id'), 'c');
    act(() => button('Save changes').click());
    expect(file().records).toEqual([{ ...FIRST, score: 5, pinned: true }, { ...SECOND, id: 'c' }]);
  });

  it('keeps a list a list when it is edited, and saves nothing that is not one', () => {
    open({ collection: 'notes', schema: { fields: FIELDS }, records: [FIRST] });
    act(() => rows()[0].querySelector('button')!.click());
    fill(field('tags'), '["x"');
    act(() => button('Save changes').click());
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('tags');
    expect(file().records).toEqual([FIRST]);
    fill(field('tags'), '["x","y","z"]');
    act(() => button('Save changes').click());
    expect(file().records).toEqual([{ ...FIRST, tags: ['x', 'y', 'z'] }]);
  });
});

describe('the rest of the collection', () => {
  it('is left as it was by a record added or deleted', () => {
    open({ collection: 'notes', schema: { alias: 'Notes', fields: FIELDS }, records: [FIRST, SECOND] });
    act(() => button('Add record').click());
    fill(field('title'), 'C');
    act(() => container.querySelector<HTMLButtonElement>('form button[type=submit]')!.click());
    expect(file().schema).toEqual({ alias: 'Notes', fields: FIELDS });
    // What the collection declares is filled in; a field only some records have is not.
    expect((file().records as Json[])[2]).toEqual({ id: 'notes-3', title: 'C', state: '', score: 0 });
    act(() => [...rows()[1].querySelectorAll('button')].find((b) => b.textContent === 'Delete')!.click());
    expect((file().records as Json[]).map((record) => record.id)).toEqual([7, 'notes-3']);
    expect(file().schema).toEqual({ alias: 'Notes', fields: FIELDS });
  });

  it.each([
    ['a list', FIELDS, [...FIELDS, { name: 'owner', type: 'string' }], [FIELDS[0], FIELDS[1]]],
    [
      'a map',
      { title: { type: 'string', default: 'Untitled' }, score: 'number' },
      { title: { type: 'string', default: 'Untitled' }, score: 'number', owner: { type: 'string' } },
      { title: { type: 'string', default: 'Untitled' } },
    ],
  ])('is left as it was by a field added or removed (fields as %s)', (_shape, fields, added, removed) => {
    open({ collection: 'notes', schema: { alias: 'Notes', fields }, records: [FIRST] });
    act(() => button('Fields').click());
    const name = container.querySelector<HTMLInputElement>('form input[type="text"]')!;
    fill(name, 'owner');
    act(() => button('Add field').click());
    expect(file().schema).toEqual({ alias: 'Notes', fields: added });
    const drop = (field: string) => act(() => rows().find((row) => row.textContent!.startsWith(field))!.querySelector('button')!.click());
    drop('owner');
    drop('score');
    const { score: _gone, ...left } = FIRST;
    expect(file()).toEqual({ collection: 'notes', schema: { alias: 'Notes', fields: removed }, records: [left] });
  });

  it('declares the fields its records have with the first field added to a collection that declares none', () => {
    open({ collection: 'notes', records: [SECOND] });
    act(() => button('Fields').click());
    fill(container.querySelector<HTMLInputElement>('form input[type="text"]')!, 'owner');
    act(() => button('Add field').click());
    expect(((file().schema as Json).fields as Json[]).map(({ name, type }) => [name, type])).toEqual([
      ['title', 'string'], ['pinned', 'boolean'], ['count', 'number'], ['owner', 'string'],
    ]);
  });
});
