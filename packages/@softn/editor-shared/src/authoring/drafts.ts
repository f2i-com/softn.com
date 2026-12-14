import { checkSnapshot, type Snapshot } from './index';

type Draft = { id: string; project: Snapshot; updated: number; retained?: Map<string, Uint8Array> };
export type DraftSummary = { id: string; project: Omit<Snapshot, 'source'>; updated: number };
function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open('softn-designer-drafts', 2);
    open.onupgradeneeded = () => {
      const store = open.result.objectStoreNames.contains('projects')
        ? open.transaction!.objectStore('projects')
        : open.result.createObjectStore('projects', { keyPath: 'id' });
      store.createIndex('summary', ['updated', 'project.editor', 'project.language', 'project.name']);
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('projects', mode);
        const req = run(tx.objectStore('projects'));
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      } catch (err) { reject(err); }
      finally { db.close(); }
    };
  });
}
export const saveDraft = (id: string, project: Snapshot, retained?: Map<string, Uint8Array>) =>
  transaction('readwrite', s => s.put({id, project, retained, updated:Date.now()}));
export const deleteDraft = (id: string) => transaction('readwrite', s => s.delete(id));
export async function loadDraft(id: string): Promise<Draft> {
  const draft: Draft = await transaction('readonly', s => s.get(id));
  return { ...draft, project: checkSnapshot(draft.project.editor, draft.project) };
}
// Opening a dashboard must not read every scene, form and dependency into memory.
export async function listDrafts(): Promise<DraftSummary[]> {
  const summaries: DraftSummary[] = [];
  await transaction('readonly', store => {
    const request = store.index('summary').openKeyCursor(null, 'prev');
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const [updated, editor, language, name] = cursor.key as [number, Snapshot['editor'], Snapshot['language'], string];
      summaries.push({ id: String(cursor.primaryKey), updated, project: { editor, language, name } });
      cursor.continue();
    };
    return request;
  });
  return summaries;
}
