import { openBundleArchive } from '@softn/core/authoring';
import { editableProject, editors, type Snapshot } from '@softn/editor-shared/authoring';
import type { VFSFile } from '../types/studio';
import type { VFSChangeRecord } from '../stores/vfsStore';
import { isPrivatePath } from './paths';

type Files = Map<string, VFSFile>;

export function designerProject(files: Files): Snapshot | null {
  const manifest = files.get('manifest.json')?.content;
  if (typeof manifest !== 'string') return null;
  try { return editableProject(JSON.parse(manifest), path => files.get(path)?.content); }
  catch { return null; }
}

/** Only compiled output and its own source change. Existing app metadata,
 * permissions and unrelated files survive a designer round trip. */
export function designerRecords(bytes: Uint8Array, files: Files, creating = false): VFSChangeRecord[] {
  const entries = openBundleArchive(bytes).readAll();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  const manifest = JSON.parse(decoder.decode(entries.get('manifest.json')));
  const next = editableProject(manifest, path => entries.get(path));
  const previous = designerProject(files);
  if (!next || (!creating && previous?.editor !== next.editor)) throw new Error('Expected an editable project from the same designer.');
  const sourcePath = editors[next.editor].source;
  const entry: string = manifest.applicationRuntime.entry;
  const executable = entries.get(entry);
  if (!executable || !/^app\/[\w.-]+\.(exe|swf)$/i.test(entry) || entry.includes('..')) throw new Error('Invalid designer output.');
  let out = manifest;
  const changes: VFSChangeRecord[] = [];
  if (!creating) {
    const original = JSON.parse(String(files.get('manifest.json')?.content));
    const oldEntry = original.applicationRuntime.entry;
    if (entry !== oldEntry) {
      if (files.has(entry)) throw new Error('The compiler output would replace another file.');
      // A bundle controls its own manifest. Never use an untrusted old entry
      // as a deletion instruction for an unrelated project file.
      if (/^app\/[\w.-]+\.(exe|swf)$/i.test(oldEntry) && files.get(oldEntry)?.content instanceof Uint8Array) {
        changes.push({ op: 'delete', path: oldEntry });
      }
    }
    out = { ...original, name: next.name, main: entry,
      applicationRuntime: { ...original.applicationRuntime, ...manifest.applicationRuntime } };
  }
  const output = new Map<string, string | Uint8Array>([
    ['manifest.json', JSON.stringify(out, null, 2)], [sourcePath, next.source], [entry, executable],
  ]);
  if (creating) {
    output.set('permission.json', decoder.decode(entries.get('permission.json')));
    for (const path of files.keys()) if (!isPrivatePath(path) && !output.has(path)) changes.push({ op:'delete', path });
  }
  for (const [path, content] of output) {
    if (files.get(path)?.content !== content) changes.push({ path, content, op:files.has(path) ? 'update' : 'create' });
  }
  return changes;
}
