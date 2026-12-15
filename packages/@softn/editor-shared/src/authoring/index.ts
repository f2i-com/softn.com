/** Host side of the SoftN specialist editor SDK. Only installed, same-origin
 * first-party editors are allowed. No frame or script URL comes from a bundle. */
import { randomUUID } from '@softn/bundle-format/crypto';
export type EditorId = 'flash' | 'mqvb';
export type Language = 'as2' | 'as3' | 'csharp' | 'vb';
export type EditorProject = { editor: EditorId; name: string; language: Language; source: string | null };
export type Snapshot = EditorProject & { source: string };
export type Build = { snapshot: Snapshot; fileName: string; bytes: Uint8Array };
export const editors = {
  flash: { label: 'Flash Studio', runtime: 'zipp-flash', source: 'app/source/movie.zfla', languages: ['as3', 'as2'] },
  mqvb: { label: '.NET Visual Studio', runtime: 'zipp-dotnet', source: 'app/source/project.mqvb', languages: ['csharp', 'vb'] },
} as const;
export const languageLabels = { as3: 'ActionScript 3', as2: 'ActionScript 2', csharp: 'C#', vb: 'VB.NET' };
export const protocol = 'softn-editor/1';
export const sourceLimit = 8 * 1024 * 1024;
export function checkSnapshot(editor: EditorId, value: Omit<Snapshot, 'editor'>): Snapshot {
  if (!value || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 64 ||
      !editors[editor].languages.some(lang => lang === value.language)) throw new Error('Invalid editor project name or language.');
  if (typeof value.source !== 'string' || value.source.length > sourceLimit ||
      new TextEncoder().encode(value.source).length > sourceLimit) throw new Error('The project source must be JSON up to 8 MB.');
  const parsed = JSON.parse(value.source);
  if (!parsed || !Array.isArray(editor === 'flash' ? parsed.scenes : parsed.forms)) throw new Error('The designer source is missing scenes or forms.');
  return { editor, name: value.name.trim(), language: value.language, source: value.source };
}
export async function installedEditors(): Promise<EditorId[]> {
  const r = await fetch('/editors/catalogue.json', { mode: 'same-origin', redirect: 'error', cache: 'no-store' });
  if (!r.ok) return [];
  const data = await r.json();
  if (data?.version !== 1 || !Array.isArray(data.editors)) return [];
  return (['flash', 'mqvb'] as const).filter(id => data.editors.includes(id));
}
export function fromSource(editor: EditorId, source: string): Snapshot {
  if (source.length > sourceLimit) throw new Error('The project exceeds 8 MB.');
  const obj = JSON.parse(source);
  const language = editor === 'flash' ? obj.asVersion === 2 ? 'as2' : 'as3'
    : /^vb/i.test(obj.language) ? 'vb' : 'csharp';
  return checkSnapshot(editor, { name: obj.name, language, source });
}
export function editableProject(manifest: unknown, get: (path: string) => string | Uint8Array | undefined): Snapshot | null {
  const id = (manifest as { applicationRuntime?: { id?: string } })?.applicationRuntime?.id;
  const editor = id === 'zipp-flash' ? 'flash' : id === 'zipp-dotnet' ? 'mqvb' : null;
  if (!editor) return null;
  const source = get(editors[editor].source);
  if (source === undefined) return null;
  return fromSource(editor, typeof source === 'string' ? source : new TextDecoder('utf-8', {fatal:true}).decode(source));
}

export function connectFrame(frame: HTMLIFrameElement, project: EditorProject, onChange: () => void) {
  const {editor, name, language, source} = project;
  if (!Object.hasOwn(editors, editor)) throw new Error('Unknown designer.');
  const session = randomUUID();
  const origin = location.origin;
  let revision = 0, counter = 0, closed = false;
  let port: MessagePort | undefined;
  let resolveReady: () => void, rejectReady: (error: Error) => void;
  const connected = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const pending = new Map<number, { done: (reply: Build) => void; fail: (error: Error) => void }>();
  const timer = setTimeout(() => close(new Error(editors[editor].label + ' did not start. Check the installed editor packs.')), 45000);
  function close(reason = new Error('Editor closed.')) {
    if (closed) return;
    closed = true;
    window.clearTimeout(timer);
    window.removeEventListener('message', hello);
    port?.close();
    rejectReady(reason);
    for (const request of pending.values()) request.fail(reason);
    pending.clear();
  }
  function hello(event: MessageEvent) {
    const msg = event.data;
    if (event.origin !== origin || event.source !== frame.contentWindow || !event.source ||
        msg?.type !== 'ready' || msg.editor !== editor || msg.protocol !== protocol || port) return;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({ data }) => {
      if (closed || data?.protocol !== protocol || data.session !== session || !Number.isSafeInteger(data.revision)) return;
      if (data.type === 'connected') { clearTimeout(timer); resolveReady(); return; }
      if (data.type === 'change') { revision = data.revision; onChange(); return; }
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      if (data.error || data.revision < revision) return request.fail(new Error(data.error || 'This result is out of date.'));
      try {
        const snapshot = checkSnapshot(editor, data.snapshot);
        request.done({ snapshot, bytes: data.bytes, fileName: data.fileName });
      } catch (err) { request.fail(err as Error); }
    };
    frame.contentWindow!.postMessage({type:'connect', protocol, editor, session}, origin, [channel.port2]);
  }
  function request(type: 'open' | 'snapshot' | 'build') {
    return new Promise<Build>((resolve, reject) => {
      if (closed || !port) return reject(new Error('No editor session.'));
      const id = ++counter;
      const timeout = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error('The editor timed out. Check the compiler output and retry.'));
      }, type === 'build' ? 180000 : 30000);
      pending.set(id, {
        done: result => { window.clearTimeout(timeout); resolve(result); },
        fail: error => { window.clearTimeout(timeout); reject(error); },
      });
      port.postMessage({ protocol, session, revision, id, type, ...(type === 'open' ? { source, options: { name, language } } : {}) });
    });
  }
  window.addEventListener('message', hello);
  frame.title = editors[editor].label + ' editor';
  frame.src = '/editors/' + editor + '/?softn=1';
  const ready = connected.then(() => request('open')).then(reply => reply.snapshot);
  return {
    ready, close, revision: () => revision,
    snapshot: async () => (await request('snapshot')).snapshot,
    async build() {
      const result = await request('build');
      if (!(result.bytes instanceof Uint8Array) || !result.bytes.length || result.bytes.length > 64 * 1024 * 1024 ||
          !/^[\w.-]{1,120}\.(exe|swf)$/i.test(result.fileName) || result.fileName.startsWith('.')) throw new Error('Invalid compiler output.');
      return result;
    },
  };
}

/** Keep the other files in a reopened Builder project out of the compiler frame. */
export function retainedFiles(snapshot: Snapshot, files: ReadonlyMap<string, Uint8Array>) {
  const retained = new Map(files);
  const original = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
  const config = editors[snapshot.editor];
  const entry = original.applicationRuntime?.entry;
  const pattern = snapshot.editor === 'flash' ? /^app\/[\w.-]+\.swf$/i : /^app\/[\w.-]+\.exe$/i;
  if (original.applicationRuntime?.id !== config.runtime || typeof entry !== 'string' ||
      !pattern.test(entry) || !retained.has(entry)) throw new Error('Missing or invalid designer executable.');
  retained.delete(entry);
  retained.delete(config.source);
  return retained;
}

export async function packageBuild(build: Build, editable = true, retained?: ReadonlyMap<string, Uint8Array>) {
  const { snapshot, fileName, bytes } = build;
  const { exportExtensionSoftnBundle } = await import('@softn/container/runtimes');
  const config = editors[snapshot.editor];
  const dependencies = editable ? { [config.source]: new TextEncoder().encode(snapshot.source) } : undefined;
  const result = await exportExtensionSoftnBundle({ name: snapshot.name, fileName, bytes, runtimeId: config.runtime, dependencies });
  if (result.applicationRuntime.format !== (snapshot.editor === 'flash' ? 'swf' : 'pe-managed')) throw new Error('Compiler returned an unexpected format.');
  if (!retained) return result.bytes;
  const [{ openBundleArchive, validateBundleEntries }, { zipSync }] = await Promise.all([
    import('@softn/bundle-format'), import('fflate'),
  ]);
  const files = new Map(retained);
  const original = JSON.parse(new TextDecoder().decode(files.get('manifest.json')));
  const entry = result.applicationRuntime.entry;
  if (files.has(entry) || original.applicationRuntime?.id !== config.runtime) {
    throw new Error('The new build would overwrite another file or change the runtime.');
  }
  const manifest = { ...original, name: snapshot.name, main: entry,
    applicationRuntime: { ...original.applicationRuntime, ...result.applicationRuntime } };
  files.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
  files.set(entry, bytes);
  if (editable) files.set(config.source, new TextEncoder().encode(snapshot.source));
  else for (const key of files.keys()) if (key.startsWith('app/source/')) files.delete(key);
  const validation = validateBundleEntries(files);
  if (!validation.valid) throw new Error('Could not rebuild the bundle. ' + validation.errors.join(' '));
  const archive = zipSync(Object.assign(Object.create(null), Object.fromEntries(files)));
  openBundleArchive(archive);
  return archive;
}

/** Agent uses the exact same compiler and document model as the visual editor. */
export async function compileProject(project: EditorProject, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Build cancelled.');
  if (!(await installedEditors()).includes(project.editor)) throw new Error('Install the ' + editors[project.editor].label + ' editor pack first.');
  const frame = document.createElement('iframe');
  frame.hidden = true;
  document.body.append(frame);
  const session = connectFrame(frame, project, () => {});
  const abort = () => session.close();
  signal?.addEventListener('abort', abort);
  try {
    if (signal?.aborted) abort();
    await session.ready;
    return await session.build();
  } finally {
    session.close();
    signal?.removeEventListener('abort', abort);
    frame.remove();
  }
}
