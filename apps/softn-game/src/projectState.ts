import { createContext, useEffect, useState } from 'react';
import { createGrove, materialShader, refreshModifierDependencies, validateProject, type GameNode, type GameProject } from '@softn/game';

const workspaceKey = 'softn.game.project.v1';

/** Only the editor controls this identity. Opening another file, even a same-named
 * copy, must never hand it a previous game's test database or browser storage. */
interface Snapshot { project: GameProject; previewId: string }
export const PreviewId = createContext('');

export function previewStorage(previewId: string) {
  if (!/^[0-9a-f]{32}$/.test(previewId)) throw new Error('Missing game preview identity.');
  const appId = 'game-preview-' + previewId;
  return { appId, storagePrefix: 'softn-v2:' + appId + ':', persistStorage: true };
}

function snapshot(project: GameProject): Snapshot {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const previewId = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  return { project, previewId };
}

function recover(storageKey: string, starter?: GameProject): Snapshot {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      const data = JSON.parse(saved);
      if (data.project && typeof data.previewId === 'string' && /^[0-9a-f]{32}$/.test(data.previewId)) {
        return { project: validateProject(data.project), previewId: data.previewId };
      }
      return snapshot(validateProject(data));
    }
  } catch { /* A broken or unavailable browser store must not prevent starting. */ }
  return snapshot(starter ?? createGrove());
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
  const [history, setHistory] = useState<History>(() => ({
    previous: [], current: initial && !example ? snapshot(initial) : recover(storageKey, initial), next: [],
  }));
  const { previous, current, next } = history;
  const { project, previewId } = current;
  const [saved, setSaved] = useState<boolean | undefined>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (embedded) return;
    // A drag or script edit may change a multi-megabyte project on every
    // keystroke. Coalesce writes, but always flush before hiding the page.
    setSaved(undefined);
    let pending = true;
    function save() {
      if (!pending) return;
      pending = false;
      try {
        // Keep the model cache scoped to this draft across reloads. Opening
        // another file still generates a fresh identity, even for a copy.
        const scoped=project.backend || project.nodes.some(node=>node.model);
        localStorage.setItem(storageKey, JSON.stringify(scoped ? current : project));
        setSaved(true);
      } catch { setSaved(false); }
    }
    const hide = () => { if (document.hidden) save(); };
    const timer = window.setTimeout(save, 220);
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', save);
    };
  }, [current, project, embedded, storageKey]);

  function commit(change: Partial<GameProject>, mergeKey?: string, fresh = false) {
    try {
      let nodes = change.nodes ?? project.nodes;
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
      const time = performance.now();
      const merge = mergeKey && history.mergeKey === mergeKey && time - history.time! < 650;
      setHistory({ previous: merge ? previous : [...previous.slice(-49), current],
        current: fresh ? snapshot(updated) : { project: updated, previewId }, next: [], mergeKey, time });
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }

  function patch(node: GameNode, fields: Partial<GameNode>, group?: string) {
    const nodes = project.nodes.map(n => {
      if (n.id === node.id) return { ...n, ...fields };
      if (fields.role === 'player' && n.role === 'player') return { ...n, role: 'scenery' as const };
      return n;
    });
    const targets = new Set(nodes.filter(n => n.body || n.role === 'player' || n.role === 'solid').map(n => n.id));
    return commit({ nodes: nodes.map(n => n.body?.joint?.target && !targets.has(n.body.joint.target)
      ? { ...n, body: { ...n.body, joint: undefined } } : n) }, group && node.id + '-' + group);
  }

  function undo() {
    if (previous.length) setHistory({ previous: previous.slice(0, -1), current: previous[previous.length - 1], next: [current, ...next] });
  }
  function redo() {
    if (next.length) setHistory({ previous: [...previous, current], current: next[0], next: next.slice(1) });
  }
  return { project, previewId, saved, commit, patch, undo, redo, canUndo: !!previous.length, canRedo: !!next.length, error, setError };
}

export function download(name: string, content: string | Uint8Array) {
  const link = document.createElement('a');
  const bytes = typeof content === 'string' ? content : new Uint8Array(content);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  link.href = url;
  link.download = name.replace(/[<>:"/\\|?*]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
