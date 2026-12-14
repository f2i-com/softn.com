import { unzipSync } from 'fflate';

const limit = 128 * 1024 * 1024;
const countLimit = 4096;
const supported = /\.(?:godot|[et]?scn|t?res|gd|gdshader|shader|obj|gltf|glb|bin|png|jpe?g|webp|hdr)$/i;

function localPath(file: string) {
  const path = file.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
  if (path.length > 1024 || path.startsWith('/') || path.includes(':') || path.includes('\0') ||
      path.split('/').includes('..')) throw new Error('Invalid path in the selected project.');
  if (/(^|\/)(\.godot|\.git|\.import|__MACOSX)\//.test(path) || !supported.test(path)) return;
  return path;
}

function checkSize(count: number, bytes: number) {
  if (count > countLimit || bytes > limit) throw new Error('Choose a project with up to 4,096 resources and 128 MB of data.');
}

export function unzipProject(bytes: Uint8Array) {
  checkSize(1, bytes.length);
  const names = new Set<string>();
  let total = 0;
  const data = unzipSync(bytes, { filter(entry) {
    const path = localPath(entry.name);
    if (!path) return false;
    if (names.has(path)) throw new Error('Duplicate project file ' + path);
    names.add(path);
    total += entry.originalSize;
    checkSize(names.size, total);
    return true;
  } });
  const files = new Map<string, Uint8Array>();
  for (const [name, file] of Object.entries(data)) files.set(localPath(name)!, file);
  return files;
}

/** Only the selected, supported resources enter the conversion worker. */
export async function readProjectFiles(selected: File[], paths?: string[]) {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  if (selected.length === 1 && /\.zip$/i.test(selected[0].name)) {
    checkSize(1, selected[0].size);
    return unzipProject(new Uint8Array(await selected[0].arrayBuffer()));
  }
  for (const [i, file] of selected.entries()) {
    const path = localPath(paths?.[i] || file.webkitRelativePath || file.name);
    if (!path) continue;
    total += file.size;
    checkSize(files.size + 1, total);
    if (files.has(path)) throw new Error('Duplicate resource ' + path + '. Select the whole folder to preserve paths.');
    files.set(path, new Uint8Array(await file.arrayBuffer()));
  }
  return files;
}
