/**
 * Which branch of an `#if` or an `#each` the canvas draws in an HTML page,
 * and what a name of a loop stands for in it.
 *
 * A classic page draws every branch, one under another, each in its own
 * strip. In an HTML page that puts "Loading…" and an error under the form
 * they take the place of, and the page is no longer the page. One branch of
 * each is drawn, where it stands in the app: the one the page starts with,
 * as far as that can be read; failing that the one that holds the most,
 * since what is small beside it is what is shown while the page waits. The
 * others are a press away (HtmlOverlay.tsx) and open by being selected
 * anywhere, in the page's outline as well.
 */

import { create } from 'zustand';
import type { CanvasElement } from '../types/builder';
import { isContinuationType, isTextNode } from './blocks';
import { readWritten, type Values } from './writtenValues';

type Elements = ReadonlyMap<string, CanvasElement>;

/** The branches chosen by hand: the block that is an `#if` or `#each`, and which of its branches (itself for the first). */
export const useChosenBranches = create<{ chosen: Readonly<Record<string, string>>; choose: (headId: string, branchId: string) => void }>((set) => ({
  chosen: {},
  choose: (headId, branchId) => set((state) => (state.chosen[headId] === branchId ? state : { chosen: { ...state.chosen, [headId]: branchId } })),
}));

export function branchesOfBlock(head: CanvasElement, elements: Elements): string[] {
  return [head.id, ...head.children.filter((id) => isContinuationType(elements.get(id)?.componentType ?? ''))];
}

/** What a branch holds itself: its elements, and not the branches after it. */
export function branchContent(branch: CanvasElement, elements: Elements): string[] {
  return branch.children.filter((id) => !isContinuationType(elements.get(id)?.componentType ?? ''));
}

function sizeOf(ids: readonly string[], elements: Elements): number {
  let count = 0;
  for (const id of ids) {
    const element = elements.get(id);
    if (element) count += 1 + sizeOf(branchContent(element, elements), elements);
  }
  return count;
}

/** Whether a branch's condition holds as the page starts: null where that cannot be read. */
function holdsAtStart(branch: CanvasElement, values: Values): boolean | null {
  if (branch.block?.kind !== 'if' && branch.block?.kind !== 'elseif') return null;
  const read = readWritten(branch.block.condition ?? '', values);
  return read.known ? Boolean(read.value) : null;
}

/** The branch of `head` that is drawn, by its id, or null where none is: an `#if` alone that starts out not holding. */
export function drawnBranch(head: CanvasElement, elements: Elements, values: Values, chosen: string | undefined, pageSize: number): string | null {
  const branches = branchesOfBlock(head, elements);
  if (chosen !== undefined && branches.includes(chosen)) return chosen;
  if (head.block?.kind !== 'if') return head.id;
  const starts = holdsAtStart(head, values);
  if (starts === true) return head.id;
  const sizes = branches.map((id) => sizeOf(branchContent(elements.get(id)!, elements), elements));
  // `#if (ready)` around the whole of a page is the page, whatever `ready` starts as.
  if (branches.length === 1) return starts === false && sizes[0] * 2 < pageSize ? null : head.id;
  return branches[sizes.indexOf(Math.max(...sizes))];
}

/** The `#if` or `#each` that `id` is in a branch of, and that branch; the nearest first, up to the page. */
export function branchesAround(id: string, elements: Elements): { headId: string; branchId: string }[] {
  const around: { headId: string; branchId: string }[] = [];
  let current = elements.get(id);
  while (current) {
    if (current.block) {
      const headId = isContinuationType(current.componentType) ? current.parentId : current.id;
      if (headId) around.push({ headId, branchId: current.id });
      current = headId ? elements.get(headId) : undefined;
    }
    current = current?.parentId ? elements.get(current.parentId) : undefined;
  }
  return around;
}

/** `item.a.b` wherever the text of `ids` and what they hold says it: the fields a loop's branch reads. */
function fieldsRead(ids: readonly string[], elements: Elements, item: string): Set<string> {
  const read = new Set<string>();
  const pattern = new RegExp(`(?<![\\w$.])${item.replace(/\$/g, '\\$')}((?:\\.[A-Za-z_$][\\w$]*)+)`, 'g');
  const look = (text: unknown): void => {
    if (typeof text === 'string') for (const match of text.matchAll(pattern)) read.add(match[1].slice(1));
  };
  const visit = (id: string): void => {
    const element = elements.get(id);
    if (!element) return;
    Object.values(element.props).forEach(look);
    if (element.block && element.block.condition) look(element.block.condition);
    element.children.forEach(visit);
  };
  ids.forEach(visit);
  return read;
}

const reaches = (record: unknown, path: string): boolean => {
  let at: unknown = record;
  for (const step of path.split('.')) {
    if (step === 'length' && (typeof at === 'string' || Array.isArray(at))) return true;
    if (at === null || typeof at !== 'object' || !Object.prototype.hasOwnProperty.call(at, step)) return false;
    at = (at as Record<string, unknown>)[step];
  }
  return true;
};

/**
 * What a loop's item is drawn as: the first record of a collection that has
 * every field the branch reads, so a list of tasks shows a task and not
 * `{task.data.title}`. Nothing says the list is that collection, which the
 * logic decides as it runs; a record that answers everything the branch asks
 * is what the row looks like either way. Undefined where none does.
 */
export function sampleItem(head: CanvasElement, elements: Elements, records: readonly Record<string, unknown>[]): Values | undefined {
  const itemName = head.block?.kind === 'each' ? head.block.itemName : undefined;
  if (itemName === undefined || !/^[A-Za-z_$][\w$]*$/.test(itemName)) return undefined;
  const fields = [...fieldsRead(branchContent(head, elements), elements, itemName)];
  if (fields.length === 0) return undefined;
  const record = records.find((candidate) => fields.every((field) => reaches(candidate, field)));
  return record && { [itemName]: record };
}

/** Whether `id` is drawn by HTML of the page around it: an element of the page, its words, or a block among them. */
export function standsInHtml(id: string, elements: Elements, isHtml: (type: string) => boolean, pageIsHtml: boolean, rootId: string): boolean {
  let current = elements.get(id);
  if (current && !current.block && !isTextNode(current)) return isHtml(current.componentType) || (id === rootId && pageIsHtml);
  while (current?.parentId) {
    current = elements.get(current.parentId);
    if (current && !current.block) return isHtml(current.componentType) || (current.id === rootId && pageIsHtml);
  }
  return false;
}
