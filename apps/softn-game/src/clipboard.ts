import { copyNodes, createProject, dropLinks, maxNodes, validateProject, type GameNode, type GameProject, type Vec3 } from '@softn/game';

const mark = 'game-objects';
export const maxPaste = 32 * 1024 * 1024;

/** The objects as text for the clipboard. `from` tells one open project from another. */
export function copyText(nodes: GameNode[], from: string) {
  return JSON.stringify({ softn: mark, version: 1, from, nodes });
}

/** Copies of the objects in this text, or nothing when it is some other text. */
export function pasteText(text: string, project: GameProject, from: string, offset: Vec3): GameNode[] | undefined {
  if (!text.startsWith('{"softn":"' + mark + '"')) return;
  if (text.length > maxPaste) throw new Error('The copied objects are larger than ' + maxPaste / 1024 / 1024 + ' MB.');
  let data: { version?: unknown; from?: unknown; nodes?: unknown };
  try { data = JSON.parse(text); }
  catch { throw new Error('The copied objects are damaged. Copy them again.'); }
  if (data.version !== 1 || !Array.isArray(data.nodes) || !data.nodes.length || data.nodes.length > maxNodes ||
      data.nodes.some(node => !node || typeof node !== 'object' || Array.isArray(node))) {
    throw new Error('The copied objects cannot be used here. Copy them again.');
  }
  const nodes = data.nodes.map(({ prefab: _, ...node }: GameNode) => node as GameNode);
  const ids = new Set(nodes.map(node => node.id));
  try {
    // Any page can write to the clipboard. Check the objects before following their links.
    validateProject({ ...createProject(), nodes: nodes.map(node => dropLinks(node, id => ids.has(id))) });
  } catch {
    // What the checks say is about a scene, and these are not in it.
    throw new Error('The copied objects are damaged. Copy them again.');
  }
  return copyNodes(project, nodes, offset, data.from === from);
}
