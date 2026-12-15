import { compileProject, editors, fromSource, packageBuild, type EditorProject, type Language } from '@softn/editor-shared/authoring';
import type { VFSFile } from '../../types/studio';
import { designerProject, designerRecords } from '../designerProject';
import { scaffoldProjectFiles } from '../studioProject';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import { isPrivatePath } from '../paths';
import { checkWrite } from '../changeset';
import type { ToolContext } from './executeTool';
import type { AgentToolCall } from './types';

const inspected = new WeakMap<ToolContext['seen'], Map<string, VFSFile>>();
export function inspectDesigner(files: Map<string, VFSFile>, ctx: ToolContext, offset = 0) {
  const project = designerProject(files);
  if (!project) throw new Error('There is no editable Flash Studio or .NET Visual Studio project here. A binary-only export does not contain source.');
  const {editor, language, name, source} = project;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= source.length) throw new Error('Invalid source offset.');
  const end = Math.min(offset + 14000, source.length);
  inspected.set(ctx.seen, files);
  return JSON.stringify({ editor, language, name, sourcePath:editors[editor].source,
    nextOffset:end < source.length ? end : undefined }) + '\n' + source.slice(offset, end);
}

/** Edit existing values only. Arrays, e.g. a complete layer or control list,
 * can be replaced in one operation. No eval, path creation or inherited keys. */
export function applyDesignerEdits(source: string, edits: unknown): string {
  if (!Array.isArray(edits) || !edits.length || edits.length > 80) throw new Error('Supply 1–80 JSON pointer changes.');
  const document = JSON.parse(source);
  for (const item of edits) {
    if (typeof item?.path !== 'string' || !item.path.startsWith('/') || typeof item.valueJson !== 'string') {
      throw new Error('Each change needs a JSON pointer path and a JSON-encoded valueJson.');
    }
    const parts = item.path.slice(1).split('/').map((s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let parent = document;
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i];
      if (['__proto__','prototype','constructor'].includes(key) || !parent || typeof parent !== 'object' || !Object.hasOwn(parent,key)) {
        throw new Error('Unknown project field ' + item.path + '. Inspect the source before editing.');
      }
      if (i === parts.length - 1) parent[key] = JSON.parse(item.valueJson);
      else parent = parent[key];
    }
  }
  return JSON.stringify(document, null, 2);
}

export async function compileDesigner(call: AgentToolCall, files: Map<string,VFSFile>, ctx: ToolContext) {
  const input = call.input;
  const creating = call.name === 'create_designer_project';
  let project: EditorProject;
  if (creating) {
    const { brief } = useWorkspaceStore.getState();
    const existing = [...files].filter(([path]) => !isPrivatePath(path));
    const starter = brief && ctx.blueprint ? scaffoldProjectFiles(brief, ctx.blueprint).filter(f => !isPrivatePath(f.path)) : [];
    if (existing.length && (existing.length !== starter.length || !starter.every(f => files.get(f.path)?.content === f.content))) {
      throw new Error('Create a new Web Container first. This would overwrite an existing project.');
    }
    const unread = existing.filter(([path, file]) => checkWrite(path, ctx.seen, file, 'replace')).map(([p]) => p);
    if (unread.length) throw new Error('Call read_file before replacing the starter files: ' + unread.join(', '));
    const editor = input.editor;
    if (editor !== 'mqvb' && editor !== 'flash') throw new Error('Use "flash" for Flash Studio or "mqvb" for .NET Visual Studio.');
    const language = input.language ?? editors[editor].languages[0];
    if (!editors[editor].languages.some(l => l === language)) throw new Error('Choose ' + editors[editor].languages.join(' or ') + '.');
    const name = input.name ?? brief?.appName ?? 'My project';
    if (typeof name !== 'string' || !name.trim() || name.length > 64) throw new Error('Supply a name of 1–64 characters.');
    project = {editor,language:language as Language,name,source:null};
  } else {
    const current = designerProject(files);
    if (!current || inspected.get(ctx.seen) !== files) throw new Error('Call inspect_designer_project first. The project may have changed.');
    project = call.name === 'edit_designer_project' ? fromSource(current.editor, applyDesignerEdits(current.source, input.changes)) : current;
  }
  const controller = new AbortController();
  const timer = setInterval(() => { if (ctx.isCurrent?.() === false) controller.abort(); }, 300);
  try {
    const build = await compileProject(project, controller.signal);
    const bytes = await packageBuild(build);
    return { name: build.snapshot.name, size: build.bytes.length, file:build.fileName, records:designerRecords(bytes,files,creating) };
  } finally { clearInterval(timer); }
}
