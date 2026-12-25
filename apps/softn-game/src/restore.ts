import { openBundleArchive } from '@softn/bundle-format';
import { cellPath, fileNameProblem, isMadeFile, levelIdPattern, maxTextureAssets, shaderSamplers, textureAssetPath, validateProject,
  type GameFile, type GameNode, type GameProject, type ShaderTexture } from '@softn/game';
import { embeddedLevel, filesFromJson, levelPolicy, maxProjectBytes } from './projectFile';
import { agentBlocker, isGameAgent } from './agentProject';
import { isOwnPage, manifestDetails, preloadOf, readFile } from './gamePage';

type Content = string | Uint8Array;
export type ProjectFiles = ReadonlyMap<string, { content: Content }>;
type Reader = {
  has(path: string): boolean;
  read(path: string): Content | undefined;
  declaredSize(path: string): number | undefined;
  names(): Iterable<string>;
};
type EditorNode = Pick<GameNode, 'id' | 'prefab' | 'modifiers' | 'rig'> & {
  graph?: NonNullable<GameNode['shader']>['graph'];
};

/** An export carries the walkable mesh the editor baked. While the project has
 * the surfaces to bake it from, a stored copy would outlive the last of them.
 * A game without any surface has no other source for its mesh. */
export function dropBakedNavigation(project: GameProject): GameProject {
  if (!project.navigation?.mesh || !project.nodes.some(n => n.navigation?.type === 'surface')) return project;
  const navigation = { ...project.navigation };
  delete navigation.mesh;
  return { ...project, navigation: Object.keys(navigation).length ? navigation : undefined };
}

// Import only data. Never load another project's HTML, launcher or SDK into
// the editor. A new play session uses our own SDK inside the ZIPP worker, where
// a page or script the game brings along can do no more than its game script.
function restore(files: Reader): GameProject {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let remaining = maxProjectBytes;
  const used = new Set<string>();
  function read(path: string) {
    used.add(path);
    const value = files.read(path);
    if (value === undefined) throw new Error('Missing game file ' + path);
    if ((remaining -= value.length) < 0) throw new Error('Game Studio project exceeds the import limit.');
    return value;
  }
  function text(path: string) {
    const value = read(path);
    return typeof value === 'string' ? value : decoder.decode(value);
  }
  function json(path: string) {
    const source = text(path);
    try { return JSON.parse(source); }
    catch { throw new Error('Check the JSON in ' + path + '.'); }
  }
  const manifest = json('manifest.json');
  if (manifest?.engine !== 2 || !files.has('scene.json') || !files.has('sdk.js') ||
      files.has('game.js') === files.has('game.ts')) {
    throw new Error('Choose a SoftN Game Studio game with one game.js or game.ts file.');
  }
  const project: GameProject = json('scene.json');
  if (!Array.isArray(project?.nodes) || project.backend !== undefined || project.levels !== undefined) {
    throw new Error('Check scene.json. Backend and level files must be separate.');
  }
  project.language = files.has('game.ts') ? 'ts' : 'js';
  project.code = text('game.' + project.language);
  if (manifest.backend) {
    const { entry, runtime } = manifest.backend;
    const language = runtime === 'typescript' ? 'ts' : 'js';
    // Any other backend stays as it is, in the files of the game.
    if (['javascript', 'typescript'].includes(runtime) && entry === 'backend/index.' + language &&
        manifest.databases?.some?.((db: {name: string; seedSql: string}) =>
          db.name === 'game' && db.seedSql === 'backend/schema.sql')) {
      project.backend = { language, code: text(entry), schema: text('backend/schema.sql') };
    }
  }
  if (files.has('studio-levels.json')) {
    const links = json('studio-levels.json');
    if (links?.version !== 1 || !Array.isArray(links.levels) || links.levels.length > 24) {
      throw new Error('Invalid Game Studio level list.');
    }
    project.levelMenu = links.menu;
    project.levels = links.levels.map(({ id, name, url, sha256 }: Record<string, string>) => {
      if (typeof id !== 'string' || !levelIdPattern.test(id)) throw new Error('Invalid level ID.');
      if (url !== undefined) return { id, name, url, sha256 };
      const bytes = read('levels/' + id + '.softn');
      if (!(bytes instanceof Uint8Array)) throw new Error('Expected a binary embedded level.');
      return { ...embeddedLevel(id, bytes), name };
    });
  }
  if (project.worldCells !== undefined) {
    if (!Array.isArray(project.worldCells) || project.worldCells.length > 1024) throw new Error('Invalid world index.');
    for (const cell of project.worldCells) {
      if (!Number.isInteger(cell.x) || !Number.isInteger(cell.z) || !Array.isArray(cell.ids)) throw new Error('Invalid world cell.');
      const nodes = json(cellPath(cell));
      if (!Array.isArray(nodes) || nodes.length !== cell.ids.length || nodes.some((n, i) => n?.id !== cell.ids[i])) {
        throw new Error('World cell does not match its index.');
      }
      project.nodes.push(...nodes);
    }
    delete project.worldCells;
  }
  if (project.environment?.rgbe === '') project.environment.rgbe = text('environment.rgbe');
  const textures = new Map<number, string>();
  function restoreTexture(texture: ShaderTexture | null | undefined) {
    if (texture?.archiveId === undefined) return;
    const { archiveId, width, height } = texture;
    if (!Number.isInteger(archiveId) || archiveId < 0 || archiveId >= maxTextureAssets || texture.rgba !== '') {
      throw new Error('Invalid texture ID or conflicting inline pixels.');
    }
    if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 512)) throw new Error('Invalid texture size.');
    // Check the encoded length before inflating. validateProject also checks
    // each slot's base64 alphabet, padding, dimensions and aggregate budget.
    const path = textureAssetPath(archiveId);
    if (files.declaredSize(path) !== Math.ceil(width * height * 4 / 3) * 4) {
      throw new Error('Missing or invalid texture ' + path);
    }
    if (!textures.has(archiveId)) textures.set(archiveId, text(path));
    texture.rgba = textures.get(archiveId)!;
    delete texture.archiveId;
  }
  for (const sheet of Object.values(project.sprites ?? {})) restoreTexture(sheet?.image);
  const models = new Map<string, string>();
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  for (const node of project.nodes) {
    const program = node.shader?.program;
    if (program) {
      restoreTexture(program.texture);
      if (program.maps !== undefined) {
        if (!Array.isArray(program.maps) || program.maps.length >= shaderSamplers.length) throw new Error('Invalid texture slots.');
        for (const map of program.maps) restoreTexture(map);
      }
    }
    if (!node.model || node.model.source) continue;
    const id = node.model.archiveId ?? node.id;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('Invalid model ID.');
    if (!models.has(id)) models.set(id, text('models/' + id + '.gltf'));
    node.model.source = models.get(id)!;
    delete node.model.archiveId;
  }
  if (files.has('studio-edit.json')) {
    const data = json('studio-edit.json');
    if (data?.version !== 1 || !Array.isArray(data.edits)) throw new Error('Invalid editor metadata.');
    project.prefabs = data.prefabs;
    for (const { id, modifiers, rig, prefab, graph } of data.edits as EditorNode[]) {
      const node = byId.get(id);
      if (!node) continue;
      if (modifiers) node.modifiers = modifiers;
      if (rig) node.rig = rig;
      if (prefab) node.prefab = prefab;
      if (graph && node.shader) node.shader.graph = graph;
    }
    if (Array.isArray(data.order)) {
      const order = new Map<string, number>(data.order.map((id: string, i: number) => [id, i]));
      project.nodes.sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    }
  }
  Object.assign(project, ownFiles(files, used, read, project));
  project.manifest = manifestDetails(manifest, project.name, !!project.backend);
  const customBackend = manifest.backendRouting !== undefined || (manifest.backend &&
    (manifest.backend.mode !== 'api' || manifest.backend.interceptOrigins?.length || Object.keys(manifest.backend.env ?? {}).length));
  if (project.agent && (customBackend || !isGameAgent(manifest.agent, !!project.backend) || agentBlocker(project))) {
    delete project.agent;
  }
  return dropBakedNavigation(validateProject(project));
}

/** Everything the scene did not ask for: more scripts, a page of its own, sounds, pictures, data. */
function ownFiles(files: Reader, used: ReadonlySet<string>, read: (path: string) => Content, project: GameProject): Partial<GameProject> {
  const own: Record<string, GameFile> = {};
  let preload: string[] | undefined;
  for (const name of files.names()) {
    // What Builder remembers of its own panels is no part of the game.
    if (used.has(name) || name.startsWith('builder/') || isMadeFile(name, !!project.backend) || name.endsWith('/')) continue;
    if (fileNameProblem(name, !!project.backend)) throw new Error('Rename the file ' + name + ' in this game before opening it in Game Studio.');
    const content = readFile(name, read(name));
    if (name === 'main.js' && typeof content === 'string') {
      preload = preloadOf(content);
      if (preload) continue;
    }
    if (name === 'index.html' && typeof content === 'string' && !isOwnPage(content)) continue;
    if (name === 'permission.json' && typeof content === 'string') {
      const policy = withoutLevelHosts(content, project);
      if (policy !== undefined) own[name] = policy;
      continue;
    }
    own[name] = content;
  }
  // A launcher naming a file that is not there would not have started either.
  preload = preload?.filter(name => typeof own[name] === 'string');
  return { files: Object.keys(own).length ? own : undefined, preload: preload?.length ? preload : undefined };
}

/** The export writes the hosts of linked levels itself. Anything more is the author's, or undefined if there is nothing more. */
function withoutLevelHosts(text: string, project: GameProject): string | undefined {
  const levels = levelPolicy(project.levels);
  if (!levels) return text;
  try {
    const { permissions: { net, ...others }, ...more } = JSON.parse(text);
    if (JSON.stringify(net) !== JSON.stringify(levels.net)) return text;
    return Object.keys(others).length || Object.keys(more).length ? JSON.stringify({ ...more, permissions: others }, null, 2) : undefined;
  } catch { return text; }
}

export function projectFromFiles(files: ProjectFiles) {
  return restore({
    has: path => files.has(path),
    read: path => files.get(path)?.content,
    declaredSize: path => files.get(path)?.content.length,
    names: () => files.keys(),
  });
}

export function parseGameProject(bytes: Uint8Array): GameProject {
  if (bytes.byteLength > maxProjectBytes) throw new Error('Choose a Game Studio project of 96 MB or less.');
  let source: unknown;
  try {
    source = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Error('This .game.json file is not valid JSON. Save the project again in Game Studio.');
  }
  return dropBakedNavigation(validateProject(filesFromJson(source)));
}

export function projectFromBundle(bytes: Uint8Array) {
  const archive = openBundleArchive(bytes);
  return restore(archive);
}
