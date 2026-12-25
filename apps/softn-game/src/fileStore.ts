// The browser keeps drafts as text in localStorage, which holds about 5 MB in all. The files
// a game brings along can be a hundred times that, so their contents go to IndexedDB and the
// draft names them. So do the models, pictures and sounds inside its scene, which are long texts. A draft is only written once everything it names is stored.
import type { GameFile, GameProject } from '@softn/game';

/** How a draft holds a file: a short text as it is, anything else by the ID of its contents. */
type StoredFile = string | { id: string };
const inline = 600_000;

/** A model, picture or sound inside the scene, where a draft names it. Quotes in a text are escaped, so none looks like this. */
interface StoredText { stored: string }
const long = 8000;
const holds = (value: unknown): value is StoredText => typeof (value as StoredText | null)?.stored === 'string' && Object.keys(value as object).length === 1;

/** The same value with something else in place of its long texts, or of the names of them. What has none is not copied. */
function swap(value: unknown, change: (text: string | StoredText) => unknown): unknown {
  if (typeof value === 'string') return value.length > long ? change(value) : value;
  if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || Array.isArray(value) && typeof value[0] === 'number') return value;
  if (holds(value)) return change(value);
  let next: Record<string, unknown> | undefined;
  for (const [key, part] of Object.entries(value)) {
    const other = swap(part, change);
    if (other !== part) (next ??= (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>)[key] = other;
  }
  return next ?? value;
}
/** Everything but the files, which have their own rule, and the script, which is typed in. */
const scene = ({ files: _, code: __, ...rest }: GameProject) => rest;
const texts = new WeakMap<object, string[]>();
/** The long texts of a scene. An edit makes a new object of what it changes, so the rest is looked through once. */
function longTexts(project: GameProject): string[] {
  const { nodes, ...rest } = scene(project);
  return [...nodes ?? [], ...Object.values(rest)].flatMap(part => {
    if (!part || typeof part !== 'object') return [];
    let found = texts.get(part);
    if (!found) {
      const list: string[] = found = [];
      swap(part, text => { if (typeof text === 'string') list.push(text); return text; });
      texts.set(part, found);
    }
    return found;
  });
}

const hour = 3600 * 1000;
const ids = new Map<GameFile, string>(), contents = new Map<string, GameFile>();
/** When this tab last saw the contents in the store. Another tab may clear what no draft names for a day. */
const seen = new Map<string, number>();
const know = (id: string, content: GameFile, at: number) => { ids.set(content, id); contents.set(id, content); seen.set(id, at); };
const stored = (content: GameFile) => Date.now() - (seen.get(ids.get(content)!) ?? 0) < 12 * hour;

let opened: Promise<IDBDatabase> | undefined;
function database() {
  return opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('softn-game-files', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('contents');
      // Apart, so that looking through the times does not read the files.
      request.result.createObjectStore('used');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Another tab holds the file store.'));
  }).catch(error => { opened = undefined; throw error; });
}
async function work<T>(act: (files: IDBObjectStore, used: IDBObjectStore) => T): Promise<T> {
  const transaction = (await database()).transaction(['contents', 'used'], 'readwrite');
  const result = act(transaction.objectStore('contents'), transaction.objectStore('used'));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('The browser did not store the files.'));
  });
  return result;
}

/** What a draft would name that is not stored yet. Small new texts fit into the draft itself. */
function unstored(project: GameProject) {
  let room = inline;
  return [...Object.values(project.files ?? {}), ...longTexts(project)]
    .filter(content => !stored(content) && !(typeof content === 'string' && !ids.has(content) && (room -= content.length) >= 0));
}
export const filesWait = (project: GameProject) => unstored(project).length > 0;

/** Store what the draft of this project is going to name. */
export async function storeFiles(project: GameProject) {
  const missing = [...new Set(unstored(project))].map(content => [ids.get(content) ?? Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join(''), content] as const);
  if (!missing.length) return;
  const at = Date.now();
  await work((files, used) => {
    for (const [id, content] of missing) {
      used.put(at, id);
      if (!ids.has(content)) { files.put(content, id); continue; }
      const there = files.getKey(id);
      there.onsuccess = () => { if (there.result === undefined) files.put(content, id); };
    }
  });
  for (const [id, content] of missing) know(id, content, at);
}

/** The project as a draft holds it. What is not stored is in it whole, which only a text can be. */
export function draftProject(project: GameProject): object {
  const named = { ...project, ...swap(scene(project), text => stored(text as string) ? { stored: ids.get(text as string) } : text) as object };
  if (!project.files) return named;
  return { ...named, files: Object.fromEntries(Object.entries(project.files).map(([name, content]): [string, StoredFile] => {
    if (stored(content)) return [name, { id: ids.get(content)! }];
    if (typeof content !== 'string') throw new Error('The file ' + name + ' is not stored yet.');
    return [name, content];
  })) };
}

const named = (text: string) => {
  const inScene = Array.from(text.matchAll(/\{"stored":"([0-9a-f]{24})"\}/g), match => match[1]);
  // Reading all of a draft only to find that it names nothing would take twice as long to open.
  if (!text.includes('"files":')) return inScene;
  const data = JSON.parse(text), files: Record<string, StoredFile> = (data?.project ?? data)?.files ?? {};
  return [...inScene, ...Object.values(files).flatMap(file => typeof file === 'string' || typeof file?.id !== 'string' ? [] : [file.id])];
};

/** Does opening this draft need `loadFiles` first? */
export function namesFiles(text: string | null): boolean {
  if (text === null) return false;
  try { return named(text).some(id => !contents.has(id)); }
  catch { return false; }
}

/** Fetch what a draft names. What cannot be found is reported when the draft is opened. */
export async function loadFiles(text: string | null) {
  if (!namesFiles(text)) return;
  const wanted = named(text!).filter(id => !contents.has(id));
  try {
    const at = Date.now(), found = await work((files, used) => wanted.map(id => {
      used.put(at, id);
      return [id, files.get(id)] as const;
    }));
    for (const [id, { result }] of found) if (result !== undefined) know(id, result, at);
  } catch { /* Told by draftFiles. */ }
}

/** Put the contents back into a project read from a draft. */
export function draftFiles(draft: unknown): unknown {
  const lost = (what: string): never => { throw new Error('This browser no longer has ' + what + '. Open the .softn file of the game again.'); };
  const source = swap(draft, name => typeof name === 'string' ? name : contents.get(name.stored) ?? lost('a model, picture or sound of its scene'));
  const files = (source as { files?: Record<string, StoredFile> } | null)?.files;
  if (!files || typeof files !== 'object') return source;
  return { ...source as object, files: Object.fromEntries(Object.entries(files).map(([name, file]): [string, GameFile] => {
    const content = typeof file === 'string' ? file : contents.get(file?.id);
    return [name, content ?? lost('its file ' + name)];
  })) };
}

/** Drop what no draft names any more. Another tab may be about to name what is new. */
export async function sweepFiles(drafts: string) {
  try {
    const kept = new Set(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .filter(key => key.startsWith(drafts)).flatMap(key => named(localStorage.getItem(key)!)));
    const before = Date.now() - 24 * hour;
    await work((files, used) => {
      used.openCursor().onsuccess = event => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cursor) return;
        if (!kept.has(String(cursor.key)) && !(cursor.value > before)) {
          files.delete(cursor.key);
          cursor.delete();
        }
        cursor.continue();
      };
    });
  } catch { /* A draft that cannot be read may name anything. Leave all of it. */ }
}
