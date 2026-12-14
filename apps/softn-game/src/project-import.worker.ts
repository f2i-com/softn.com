import { importBlender } from './blender';
import { godotScenes, importGodot } from './godot';
import { readProjectFiles } from './projectFiles';
import { normalizeGodotFiles } from './godot/binary';
import { checkPrograms } from './importShader';

// Keep parsing and decompression off the authoring thread. Preserve relative
// paths explicitly because structured cloning can drop File.webkitRelativePath.
let resources: Map<string, Uint8Array>;
const issues: string[] = [];
self.onmessage = async ({ data }: MessageEvent<{ files?: File[]; paths?: string[]; scene?: string; kind: 'Blender' | 'Godot' }>) => {
  try {
    const { files, paths, kind } = data;
    if (files && kind === 'Blender') {
      if (files.length !== 1 || files[0].size > 128 * 1024 * 1024) throw new Error('Choose one .blend file up to 128 MB.');
      const result = await importBlender(files[0].name, new Uint8Array(await files[0].arrayBuffer()));
      checkPrograms(result);
      self.postMessage({ result });
      return;
    }
    if (files) {
      issues.length = 0;
      resources = normalizeGodotFiles(await readProjectFiles(files, paths), message => {
        if (issues.length < 8) issues.push(message.slice(0, 240));
      });
      const scenes = godotScenes(resources);
      if (!scenes.length) throw new Error(issues[0] ?? 'Choose a Godot project folder, ZIP or a .tscn or .scn with its resources.');
      self.postMessage({ scenes });
      data.scene = scenes[0];
    }
    const result = await importGodot(resources, data.scene);
    checkPrograms(result);
    result.warnings.push(...issues);
    self.postMessage({ result });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
