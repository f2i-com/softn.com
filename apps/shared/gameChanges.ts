import { packedTextureMarker, type GameProject } from '@softn/game';
import { playFiles, sdkMarker } from '../softn-game/src/bundle';
import type { ProjectFiles } from '../softn-game/src/restore';
import { isGameAgent } from '../softn-game/src/agentProject';

type Content = string | Uint8Array;
type GameChange = { path: string; op: 'create' | 'update' | 'delete'; content?: Content };

function same(a?: Content, b?: Content): boolean {
  return a === b || (a instanceof Uint8Array && b instanceof Uint8Array &&
    a.length === b.length && a.every((v, i) => v === b[i]));
}

// Agent adds an empty permissions file to new games. Keep any additional
// capabilities, and only adjust hosts managed by the level list. A custom
// net policy needs an explicit edit instead of accidentally widening it.
function updatePermissions(current: string, before?: Content, after?: Content) {
  const doc = JSON.parse(current);
  const oldNet = before ? JSON.parse(String(before)).permissions.net : undefined;
  const newNet = after ? JSON.parse(String(after)).permissions.net : undefined;
  if (!doc?.permissions || typeof doc.permissions !== 'object' || Array.isArray(doc.permissions) ||
      JSON.stringify(doc.permissions.net) !== JSON.stringify(oldNet)) {
    throw new Error('Review the custom network policy in permission.json before changing remote levels.');
  }
  if (newNet) doc.permissions.net = newNet;
  else delete doc.permissions.net;
  return JSON.stringify(doc, null, 2);
}

const newNode = ['surface', 'glow', 'coat', 'smooth', 'attach', 'sprite', 'tiles', 'flat'];
const newLens = ['contactShadows', 'toneMapping', 'autoExposure', 'motionBlur', 'sharpen', 'grain', 'fringe', 'sunScattering'];
/** Does the scene use what an SDK from before `sdkMarker` cannot draw or refuses? */
function needsNewSdk({ nodes, flat, sprites, lens, landscape, environment }: GameProject) {
  const uses = (value: object | undefined, names: string[]) => names.some(name => (value as Record<string, unknown> | undefined)?.[name] !== undefined);
  return !!flat || !!sprites || !!landscape?.ground || environment?.preset === 'sky' || lens?.edges === 'temporal' || uses(lens, newLens) || nodes.some(node => uses(node, newNode));
}

// Compare generated outputs, not a fresh export against the entire working
// directory. Preserve hand-edited files and refuse collisions when a new
// asset wants to occupy an existing path.
export function gameFileChanges(files: ProjectFiles, before: GameProject, after: GameProject): GameChange[] {
  // An edit can keep an older or customised sdk.js. Preserve the original
  // map format so rewriting scene.json never creates dangling references.
  const sdk=files.get('sdk.js')?.content;
  const tail=sdk instanceof Uint8Array ? new TextDecoder().decode(sdk.subarray(-sdkMarker.length)) : sdk;
  const marker=sdk instanceof Uint8Array ? new TextDecoder().decode(sdk.subarray(0,packedTextureMarker.length)) : sdk;
  const options={packTextures:files.has('textures/0.rgba') || !!marker?.startsWith(packedTextureMarker)};
  if (before.language !== after.language && after.files?.['main.js'] !== undefined) {
    throw new Error('Resolve the custom file main.js before applying this change. It names the script game.' + (before.language ?? 'js') + '.');
  }
  const from = playFiles(before,undefined,options);
  const to = playFiles(after,undefined,options);
  const changes: GameChange[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (const path of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const old = from[path];
    let content: Content | undefined = to[path];
    if (same(old, content)) continue;
    // Builder reads ZIP entries as bytes. Use the generated file's type to
    // decode only the text taking part in this edit, including removed files.
    const raw = files.get(path)?.content;
    const current = raw instanceof Uint8Array && typeof (old ?? content) === 'string'
      ? decoder.decode(raw) : raw;
    if (same(current, content)) continue;
    if (path === 'permission.json' && typeof current === 'string') {
      content = updatePermissions(current, old, content);
    } else if (path === 'manifest.json' && typeof current === 'string') {
      const next = JSON.parse(current);
      const target = JSON.parse(String(content));
      if (before.name !== after.name) next.name = after.name;
      for (const key of new Set([...Object.keys(before.manifest ?? {}), ...Object.keys(after.manifest ?? {})])) {
        const value = after.manifest?.[key];
        if (key === 'databases' || key === 'name' || JSON.stringify(before.manifest?.[key]) === JSON.stringify(value)) continue;
        if (value === undefined) delete next[key];
        else next[key] = value;
      }
      const previous = JSON.parse(String(old)).agent;
      if (JSON.stringify(previous) !== JSON.stringify(target.agent)) {
        if (previous ? !isGameAgent(next.agent, !!before.backend) : next.agent !== undefined) {
          throw new Error('Review the custom agent declaration in manifest.json before changing simulation settings.');
        }
        if (target.agent) next.agent = target.agent;
        else delete next.agent;
      }
      if (before.backend?.language !== after.backend?.language) {
        if (!before.backend && (next.backend || files.has('game.db') ||
            next.databases?.some((db: { name: string; file: string }) => db.name === 'game' || db.file === 'game.db'))) {
          throw new Error('A database or handler already uses this name. Review the backend in your project files.');
        }
        if (after.backend) next.backend = { ...next.backend, ...target.backend };
        else delete next.backend;
        if (!!before.backend !== !!after.backend) {
          const databases = (next.databases ?? []).filter((db: {name: string}) => db.name !== 'game');
          if (after.backend) databases.push(...target.databases);
          if (databases.length) next.databases = databases;
          else delete next.databases;
        }
      }
      content = JSON.stringify(next, null, 2);
    } else if (current !== undefined && !same(current, old)) {
      // scene.json is the editable source. Re-serializing it can change
      // whitespace, order and baked navigation data. Other generated files
      // (e.g. a custom launcher) should never be silently overwritten.
      const generatedJson = path === 'scene.json' || path === 'studio-render.json' ||
        path === 'studio-edit.json' || path === 'studio-levels.json' || path.startsWith('world/');
      const formatted = typeof current === 'string' && typeof old === 'string' && path.endsWith('.json')
        && JSON.stringify(JSON.parse(current)) === JSON.stringify(JSON.parse(old));
      if (old === undefined || (!generatedJson && !formatted)) {
        throw new Error('Resolve the custom file ' + path + ' before applying this change.');
      }
    }
    if (content === undefined) changes.push({ path, op: 'delete' });
    else if (!same(current, content)) changes.push({ path, content, op: current === undefined ? 'create' : 'update' });
  }
  // Everything above goes from the current SDK to the current SDK. The one in the
  // project can be older than what the scene now asks for.
  if (sdk !== undefined && !tail?.endsWith(sdkMarker) && needsNewSdk(after) && !changes.some(({ path }) => path === 'sdk.js'))
    changes.push({ path: 'sdk.js', op: 'update', content: to['sdk.js'] });
  return changes;
}
