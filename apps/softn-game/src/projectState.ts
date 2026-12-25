import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { checkModelBudget, createGrove, materialShader, maxNodes, refreshModifierDependencies, validateProject,
  type GameNode, type GameProject } from '@softn/game';
import { draftProject, filesWait, loadFiles, namesFiles, storeFiles } from './fileStore';
import { openDraft, parseDraft, snapshot, unreadableFile, type Snapshot } from './drafts';

export const workspaceKey = 'softn.game.project.v1';

export const PreviewId = createContext('');
/** The project on screen, for the error page that replaces a failed editor. */
export const OpenProject = createContext<{ current?: GameProject }>({});

export function previewStorage(previewId: string) {
  if (!/^[0-9a-f]{32}$/.test(previewId)) throw new Error('Missing game preview identity.');
  const appId = 'game-preview-' + previewId;
  return { appId, storagePrefix: 'softn-v2:' + appId + ':', persistStorage: true };
}

interface History {
  previous: Snapshot[];
  current: Snapshot;
  next: Snapshot[];
  mergeKey?: string;
  time?: number;
}

export function useProject(initial?: GameProject, example?: string) {
  // Each landing-page starter is a separate draft. Agent and Builder
  // supply their own project and must never read or overwrite local drafts.
  const storageKey = example ? workspaceKey + '.' + example : workspaceKey;
  const embedded = !!initial && !example;
  const [opened] = useState(() => embedded ? undefined : openDraft(storageKey));
  const [history, setHistory] = useState<History>(() => ({
    previous: [], current: opened?.stored.current ?? snapshot(initial ?? createGrove()), next: [],
  }));
  const { previous, current, next } = history;
  const { project, previewId } = current;
  const [saved, setSaved] = useState<boolean | undefined>();
  const [error, report] = useState('');
  // The sentence is for the author. The class of the error is not.
  const setError = useCallback((text: string) => report(text.replace(/^\w*Error: /, '')), []);
  const stored = useRef(opened?.stored ?? { text: null, revision: 0 });
  // Another tab has saved this draft since. Its version stays in the store.
  const [behind, setBehind] = useState(false);
  const [unreadable, setUnreadable] = useState(opened?.unreadable ?? []);
  // The store had no room to set an unreadable draft aside. Never replace it.
  const blocked = unreadable.some(draft => draft.key === storageKey);
  const flush = useRef(() => {});
  const mirror = useContext(OpenProject);
  mirror.current ??= project;
  useLayoutEffect(() => { mirror.current = project; }, [mirror, project]);
  useEffect(() => {
    if (embedded) return;
    const changed = (event: StorageEvent) => {
      if (event.key !== null && event.key !== storageKey) return;
      try {
        const text = localStorage.getItem(storageKey);
        setBehind(text !== null && text !== stored.current.text);
      } catch { /* Saving reports an unavailable store. */ }
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, [embedded, storageKey]);
  useEffect(() => {
    if (embedded) return;
    if (behind || blocked) { setSaved(false); return; }
    if (current === stored.current.current) { setSaved(true); return; }
    // A drag or script edit may change a multi-megabyte project on every
    // keystroke. Coalesce writes, but always flush before hiding the page.
    setSaved(undefined);
    let pending = true;
    function save(whole = false) {
      // What is large is stored first, and the draft only names it. With no time or no store for that, it holds all it can.
      if (!pending || !whole && filesWait(current.project)) return;
      try {
        // Compare all of it, not only the revision. A tab that still runs an
        // earlier release saves without one.
        const text = localStorage.getItem(storageKey);
        if (text !== null && text !== stored.current.text) { pending = false; setBehind(true); return; }
        // Shader plans also apply to scenes without a model or a backend.
        // Keep this draft's identity on reload, never in the exported file.
        const revision = stored.current.revision + 1;
        const next = JSON.stringify({ ...current, project: draftProject(current.project), revision });
        localStorage.setItem(storageKey, next);
        stored.current = { text: next, revision, current };
        pending = false;
        setSaved(true);
      } catch { setSaved(false); }
    }
    const leave = () => save(true);
    flush.current = leave;
    const hide = () => { if (document.hidden) leave(); };
    let gone = false;
    const timer = window.setTimeout(() => {
      if (filesWait(current.project)) storeFiles(current.project).then(() => { if (!gone) save(); }, () => { if (!gone) leave(); });
      else save();
    }, 220);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
    };
  }, [current, embedded, storageKey, behind, blocked]);
  // The cleanup above runs for every edit. Only write early when the editor closes.
  useEffect(() => () => flush.current(), []);

  async function loadOther() {
    try {
      const text = localStorage.getItem(storageKey);
      if (namesFiles(text)) await loadFiles(text);
      if (text !== null) {
        const other = parseDraft(text);
        stored.current = other;
        // This tab's version stays one undo away.
        setHistory({ previous: [...previous.slice(-49), current], current: other.current, next: [] });
      }
      setBehind(false);
    } catch (e) { setError(String(e)); }
  }
  function downloadUnreadable(key: string) {
    try {
      const file = unreadableFile(key);
      if (file) download(file.name, file.content);
      return true;
    } catch (e) { setError(String(e)); return false; }
  }
  function removeUnreadable(key: string) {
    try {
      localStorage.removeItem(key);
      setUnreadable(list => list.filter(draft => draft.key !== key));
    } catch (e) { setError(String(e)); }
  }

  function commit(change: Partial<GameProject>, mergeKey?: string, fresh = false) {
    try {
      let nodes = change.nodes ?? project.nodes;
      if (!fresh && nodes.length > maxNodes && nodes.length > project.nodes.length) {
        throw new Error('A scene holds up to ' + maxNodes + ' objects. This would make ' + nodes.length + '.');
      }
      if (change.nodes && !fresh) {
        const previous = new Map(project.nodes.map(n => [n.id,n]));
        nodes = refreshModifierDependencies(nodes, project.nodes).map(node => {
          // A cap or reference can also change another object's texture bounds.
          if (!node.mesh || !node.shader?.graph || previous.get(node.id)?.mesh === node.mesh) return node;
          return { ...node, shader: materialShader(node.shader.graph, node.mesh.vertices,
            node.shader.program?.texture, node.shader.speed, node.shader.program?.maps) };
        });
      }
      const updated = validateProject(fresh ? change : { ...project, ...change, nodes });
      if (!fresh) checkModelBudget(updated, project);
      const time = performance.now();
      const merge = mergeKey && history.mergeKey === mergeKey && time - history.time! < 650;
      setHistory({ previous: merge ? previous : [...previous.slice(-49), current],
        current: fresh ? snapshot(updated) : { project: updated, previewId }, next: [], mergeKey, time });
      // What went wrong before is over. The caller can still add something of its own.
      setError('');
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }

  /** Change several objects in one step. */
  function patchAll(changes: ReadonlyMap<string, Partial<GameNode>>, group?: string) {
    return !changes.size || commit({ nodes: withoutLostJoints(project.nodes.map(n => changes.has(n.id) ? { ...n, ...changes.get(n.id) } : n)) }, group);
  }
  function patch(node: GameNode, fields: Partial<GameNode>, group?: string) {
    const nodes = project.nodes.map(n => {
      if (n.id === node.id) return { ...n, ...fields };
      if (fields.role === 'player' && n.role === 'player') return { ...n, role: 'scenery' as const };
      return n;
    });
    return commit({ nodes: withoutLostJoints(nodes) }, group && node.id + '-' + group);
  }

  function undo() {
    setError('');
    if (previous.length) setHistory({ previous: previous.slice(0, -1), current: previous[previous.length - 1], next: [current, ...next] });
  }
  function redo() {
    setError('');
    if (next.length) setHistory({ previous: [...previous, current], current: next[0], next: next.slice(1) });
  }
  return { project, previewId, saved, commit, patch, patchAll, undo, redo, canUndo: !!previous.length, canRedo: !!next.length, error, setError,
    behind, loadOther, unreadable, downloadUnreadable, removeUnreadable };
}

/** A joint holds on to a body. It goes when the last change took that body away. */
function withoutLostJoints(nodes: GameNode[]) {
  const targets = new Set(nodes.filter(n => n.body || n.role === 'player' || n.role === 'solid').map(n => n.id));
  return nodes.map(n => n.body?.joint?.target && !targets.has(n.body.joint.target) ? { ...n, body: { ...n.body, joint: undefined } } : n);
}

/** Hand a file to the browser. Returns the name it asked for. */
export function download(name: string, content: string | Uint8Array) {
  const link = document.createElement('a');
  const bytes = typeof content === 'string' ? content : new Uint8Array(content);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return link.download;
}
