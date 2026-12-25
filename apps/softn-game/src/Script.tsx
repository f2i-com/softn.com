import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ChevronDown, Code2, Download, FileAudio, FileCode2, FileImage, FilePlus2, FileQuestion, FileText, Folder, ListPlus, Replace, Search,
  SlidersHorizontal, Trash2, TriangleAlert, X } from 'lucide-react';
import { languageForPath } from '@softn/components/highlight';
import { fileNameProblem, isScript, maxFileText, type GameFile, type GameProject } from '@softn/game';
import { readFile } from './gamePage';
import { starterCode } from './projectFile';
import { download } from './projectState';
import { SettingsEditor } from './GameSettings';
import { isScreensFile } from '@softn/editor-shared/gameScreens';
import { megabytes } from './soundFiles';
import { SourceEditor } from './SourceEditor';
import './script.css';

const ModelView = lazy(() => import('./ModelView'));

type Change = (data: Partial<GameProject>, group?: string) => boolean;

/** An error of the last Play, shown at its line until the script changes. */
export interface Fault { line: number; text: string; code?: GameFile; file?: string }

/** What the Script tab shows: a file by its name, or one of these. */
export const gameScript = '', gameSettings = ':settings';
export const scriptText = (project: GameProject, file = gameScript) => file ? project.files?.[file] : project.code;
/**
 * A game that its scripts put together while it runs. Its scene is scenery only, often with nothing
 * to see in it, so the editor opens on what there is to change.
 */
export const madeInScripts = (project: GameProject) => (!!project.settings?.length || Object.keys(project.files ?? {}).some(isScript)) &&
  project.nodes.every(node => node.role === 'scenery');
export const firstFile = (project: GameProject) => project.settings?.length && madeInScripts(project) ? gameSettings : gameScript;

const picture = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i, sound = /\.(?:mp3|wav|ogg|m4a|webm)$/i, model = /\.(?:gltf|glb)$/i;
const mime: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg', mp3: 'audio/mpeg', m4a: 'audio/mp4' };
const extension = (name: string) => /\.([^./]+)$/.exec(name)?.[1].toLowerCase() ?? '';
const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);
const sizeOf = (content: GameFile) => content.length;
const Icon = ({ name }: { name: string }) => isScript(name) ? <FileCode2/> : picture.test(name) ? <FileImage/> : sound.test(name) ? <FileAudio/> :
  model.test(name) ? <Box/> : languageForPath(name) !== 'plain' || /\.(?:txt|glsl|csv)$/i.test(name) ? <FileText/> : <FileQuestion/>;

const firstScript = `// Import this from another script of the game:
// import { hello } from './NAME';
export function hello() {
  console.log('Hello from NAME');
}
`;

function freeFile(files: Record<string, GameFile>, folder: string, start: string, end: string) {
  for (let i = 1; ; i++) {
    const name = folder + start + (i > 1 ? '-' + i : '') + end;
    if (!Object.keys(files).some(other => other.toLowerCase() === name.toLowerCase())) return name;
  }
}

/** The scripts, settings and files of a game, and the one that is open. */
export function Script({ project, open, show, change, fault, clear, fail, addModel }: {
  project: GameProject; open: string; show: (file: string) => void; change: Change; fault?: Fault; clear: () => void; fail: (text: string) => void;
  addModel?: (name: string, files: Map<string, Uint8Array>) => void;
}) {
  const files = useMemo(() => project.files ?? {}, [project.files]);
  const main = 'game.' + (project.language ?? 'js');
  const content = open && open !== gameSettings ? files[open] : undefined;
  // Undo can take the open file away.
  const file = open === gameSettings || content !== undefined ? open : gameScript;
  const adding = useRef<HTMLInputElement>(null);
  const save = (next: Record<string, GameFile>, more: Partial<GameProject> = {}, group?: string) =>
    change({ ...more, files: Object.keys(next).length ? next : undefined }, group);

  function newScript() {
    const name = freeFile(files, 'scripts/', 'script', '.' + (project.language ?? 'js'));
    if (save({ ...files, [name]: firstScript.replaceAll('NAME', name) })) show(name);
  }
  async function add(list: File[]) {
    const next = { ...files };
    for (const source of list) next[source.name] = readFile(source.name, new Uint8Array(await source.arrayBuffer()));
    if (save(next)) show(list[list.length - 1].name);
  }
  const entries = { project, files, main, open: file, show };
  const picker = <FilePicker {...entries} show={name => name === ':new' ? newScript() : name === ':add' ? adding.current!.click() : show(name)}/>;
  return <div className="script script-tab">
    <FileList {...entries}>
      <div className="file-tools">
        <button onClick={newScript}><FilePlus2/>New script</button>
        <button onClick={() => adding.current!.click()}><ListPlus/>Add files</button>
      </div>
    </FileList>
    <input hidden multiple type="file" ref={adding} aria-label="Add files" onChange={e => {
      const list = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (list.length) add(list).catch(error => fail(String(error)));
    }}/>
    <div className="file-pane">
      {file === gameSettings ? <SettingsEditor project={project} change={change} picker={picker}/> :
        file === gameScript ? <MainScript project={project} change={change} fault={fault?.file ? undefined : fault} clear={clear} picker={picker}/> :
        <FilePane key={file} name={file} content={content!} project={project} save={save} change={change} show={show} fail={fail}
          fault={fault?.file === file ? fault : undefined} clear={clear} addModel={addModel} picker={picker}/>}
    </div>
  </div>;
}

interface Entries { project: GameProject; files: Record<string, GameFile>; main: string; open: string; show: (file: string) => void }

/** The scripts that run by themselves first, then the ones beside them, then every folder: those with scripts before the rest. */
function sorted({ project, files }: Pick<Entries, 'project' | 'files'>) {
  const first = project.preload ?? [], names = Object.keys(files).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const scripts = [...first, ...names.filter(name => isScript(name) && !name.includes('/') && !first.includes(name))];
  const folders = new Map<string, string[]>();
  for (const name of [...names.filter(isScript), ...names.filter(name => !isScript(name))]) if (!scripts.includes(name)) {
    const folder = name.slice(0, Math.max(0, name.lastIndexOf('/')));
    folders.set(folder, [...folders.get(folder) ?? [], name]);
  }
  // Loose files stand after the folders.
  const place = (folder: string, list: string[]) => !folder ? 2 : isScript(list[0]) ? 0 : 1;
  return { scripts, folders: [...folders].sort(([a, inA], [b, inB]) => place(a, inA) - place(b, inB) || a.localeCompare(b)) };
}

function FileList({ project, files, main, open, show, children }: Entries & { children: React.ReactNode }) {
  const [query, setQuery] = useState('');
  const { scripts, folders } = useMemo(() => sorted({ project, files }), [project, files]);
  const wanted = query.trim().toLowerCase(), matches = (name: string) => !wanted || name.toLowerCase().includes(wanted);
  const row = (name: string, label: string, note?: string) => <button key={name} title={label} aria-pressed={open === name} onClick={() => show(name)}>
    {name === gameSettings ? <SlidersHorizontal/> : <Icon name={label}/>}<span>{note === undefined ? label : baseName(label)}</span>{note && <small>{note}</small>}</button>;
  const noted = (name: string) => isScreensFile(name, files) ? 'made' : isScript(name) ? '' : megabytes(sizeOf(files[name]));
  const few = Object.keys(files).filter(isScript).length < 15;
  const shown = scripts.filter(matches), others = folders.map(([folder, names]) => [folder, names.filter(matches)] as const).filter(([, names]) => names.length);
  return <nav className="file-list" aria-label="Scripts and files">
    {Object.keys(files).length > 12 && <label className="search"><Search size={14}/>
      <input aria-label="Search files" placeholder="Search files" value={query} onChange={e => setQuery(e.target.value)}/></label>}
    <div className="scroll">
      {!wanted && row(gameSettings, 'Settings')}
      {matches(main) && row(gameScript, main)}
      {shown.map(name => row(name, name, isScreensFile(name, files) ? 'made' : undefined))}
      {!shown.length && !others.length && wanted && !matches(main) && <p>No file is called that.</p>}
      {others.map(([folder, names]) => folder ? <details key={folder} open={!!wanted || names.includes(open) || (isScript(names[0]) ? few : others.length < 4 && names.length < 20) || undefined}>
        <summary title={folder}><Folder/><span>{folder}</span><small>{names.length}</small><ChevronDown size={14}/></summary>
        {names.map(name => row(name, name, noted(name)))}
      </details> : names.map(name => row(name, name, noted(name))))}
    </div>
    {children}
  </nav>;
}

/** The list again for a narrow window, where it would leave no room for the text. */
function FilePicker({ project, files, main, open, show }: Entries) {
  const { scripts, folders } = useMemo(() => sorted({ project, files }), [project, files]);
  return <select className="file-picker" aria-label="Open file" value={open} onChange={e => show(e.target.value)}>
    <option value={gameSettings}>Settings</option><option value={gameScript}>{main}</option>
    {scripts.map(name => <option key={name} value={name}>{name}</option>)}
    {folders.map(([folder, names]) => <optgroup key={folder} label={folder || 'Files'}>{names.map(name => <option key={name} value={name}>{baseName(name)}</option>)}</optgroup>)}
    <option value=":new">New script…</option><option value=":add">Add files…</option>
  </select>;
}

function FaultLine({ fault, clear }: { fault?: Fault; clear: () => void }) {
  return fault && <div className="script-fault" role="status"><TriangleAlert size={16}/><span>Line {fault.line}: {fault.text}</span>
    <button className="icon" title="Dismiss" onClick={clear}><X/></button></div>;
}

function MainScript({ project, change, fault, clear, picker }: {
  project: GameProject; change: Change; fault?: Fault; clear: () => void; picker: React.ReactNode;
}) {
  const code = project.code ?? starterCode;
  const reference = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const tall = matchMedia('(min-height: 620px)');
    const fit = () => { if (reference.current) reference.current.open = tall.matches; };
    fit();
    tall.addEventListener('change', fit);
    return () => tall.removeEventListener('change', fit);
  }, []);
  return <>
    <div className="bar">
      <h2><Code2/>game.{project.language ?? 'js'}</h2>{picker}
      <select aria-label="Script language" value={project.language ?? 'js'} disabled={!!project.files?.['main.js']}
        title={project.files?.['main.js'] && 'The main.js of this game names its script. Change it there first.'} onChange={e => change({ language: e.target.value as 'js' | 'ts' })}>
        <option value="js">JavaScript</option><option value="ts">TypeScript</option>
      </select>
    </div>
    <FaultLine fault={fault} clear={clear}/>
    <SourceEditor label="Game script" language={project.language ?? 'js'} value={code} onChange={code => change({ code }, 'code')} mark={fault?.line}/>
    <details ref={reference} className="reference">
      <summary><Code2/>Game API<ChevronDown/></summary>
      {project.backend && <p><code>{"fetch('/api/scores').then(r => r.json())"}</code> calls the starter backend. Test your routes in Backend.</p>}
      <p><code>game.objects.get(id)</code> returns a Three.js object. Select an object to see its ID below.</p>
      <p><code>game.keys.has(&apos;a&apos;)</code> checks a key, and <code>game.input.held(&apos;use&apos;)</code> an action on keys, a gamepad or a touch screen. <code>game.jump()</code> and <code>game.restart()</code> control play.</p>
      <p><code>game.settings.walkSpeed</code> reads a value you set under Settings. <code>{"import { hello } from './scripts/script.js'"}</code> uses another script of the game.</p>
      <p><code>game.time</code> is in seconds. Read <code>game.score</code> and <code>game.won</code> for progress.</p>
      <p><code>game.physics.impulse(id, [0, 6, 0])</code> launches a dynamic body. Logic runs alongside these hooks.</p>
    </details>
  </>;
}

function FilePane({ name, content, project, save, change, show, fault, clear, fail, addModel, picker }: {
  name: string; content: GameFile; project: GameProject; change: Change; show: (file: string) => void; fail: (text: string) => void;
  save: (files: Record<string, GameFile>, more?: Partial<GameProject>, group?: string) => boolean;
  fault?: Fault; clear: () => void; addModel?: (name: string, files: Map<string, Uint8Array>) => void; picker: React.ReactNode;
}) {
  const files = project.files!, preload = project.preload ?? [], first = preload.includes(name);
  const replacement = useRef<HTMLInputElement>(null), made = isScreensFile(name, files);
  function rename(next: string) {
    if (next === name) return true;
    const problem = fileNameProblem(next, !!project.backend) ?? (Object.keys(files).some(other => other !== name && other.toLowerCase() === next.toLowerCase()) ? 'There is already a file called ' + next + '.' : undefined);
    if (problem) { fail(problem); return false; }
    const renamed = Object.fromEntries(Object.entries(files).map(([key, value]) => [key === name ? next : key, value]));
    if (!save(renamed, { preload: listed(preload.map(key => key === name ? next : key).filter(isScript)) })) return false;
    show(next);
    const users = [['game.' + (project.language ?? 'js'), project.code ?? ''] as const, ...Object.entries(renamed)].filter(([, text]) => typeof text === 'string' && text.includes(baseName(name))).map(([key]) => key);
    if (users.length) fail(users.slice(0, 3).join(', ') + ' still ' + (users.length > 1 ? 'say ' : 'says ') + baseName(name) + '. Change it to ' + baseName(next) + ' there.');
    return true;
  }
  function remove() {
    const next = { ...files };
    delete next[name];
    if (save(next, { preload: listed(preload.filter(key => key !== name)) })) show(gameScript);
  }
  const bytes = () => typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return <>
    <div className="bar">
      <input className="file-name" type="text" aria-label="File name" key={name} defaultValue={name} maxLength={200} spellCheck={false} readOnly={made}
        onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.value = name; if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        onBlur={e => { if (!rename(e.currentTarget.value.trim())) e.currentTarget.value = name; }}/>{picker}
      <div className="tools">
        {isScript(name) && <label className="runs-first" title="Run this script before the game script, even if none imports it">
          <input type="checkbox" checked={first} onChange={e => change({ preload: listed(e.target.checked ? [...preload, name] : preload.filter(key => key !== name)) })}/>Runs first</label>}
        {!made && <button className="icon" title="Replace with a file" onClick={() => replacement.current!.click()}><Replace/></button>}
        <button className="icon" title="Download file" onClick={() => download(baseName(name), content)}><Download/></button>
        {!made && <button className="icon" title="Remove file" onClick={remove}><Trash2/></button>}
      </div>
    </div>
    {made && <p className="file-note">Made from the files in ui and logic each time you play or download the game. Change those instead.</p>}
    <input hidden type="file" ref={replacement} aria-label={'Replace ' + name} accept={extension(name) && '.' + extension(name)} onChange={e => {
      const source = e.target.files?.[0];
      e.target.value = '';
      source?.arrayBuffer().then(data => { save({ ...files, [name]: readFile(name, new Uint8Array(data)) }); }).catch(error => fail(String(error)));
    }}/>
    <FaultLine fault={fault} clear={clear}/>
    {typeof content === 'string' ? <SourceEditor label={name} language={languageForPath(name)} value={content} maxLength={maxFileText} readOnly={made}
      onChange={text => save({ ...files, [name]: text }, {}, 'file-' + name)} mark={fault?.line}/> :
      <Preview name={name} content={content} add={model.test(name) && addModel ? () => {
        const folder = name.slice(0, name.lastIndexOf('/') + 1);
        const near = new Map<string, Uint8Array>(Object.entries(files).flatMap(([key, value]) => key.startsWith(folder) ?
          [[key.slice(folder.length), typeof value === 'string' ? new TextEncoder().encode(value) : value] as const] : []));
        near.set(baseName(name), bytes());
        addModel(baseName(name), near);
      } : undefined}/>}
  </>;
}
const listed = (names: string[]) => names.length ? names : undefined;

/** A file that is not text: show it if it can be shown, and say how to work on it. */
function Preview({ name, content, add }: { name: string; content: Uint8Array; add?: () => void }) {
  const [url, setUrl] = useState('');
  const [size, setSize] = useState('');
  const [facts, setFacts] = useState(''), [unseen, setUnseen] = useState('');
  const shown = picture.test(name) || sound.test(name), solid = /\.glb$/i.test(name);
  useEffect(() => { setFacts(''); setUnseen(''); }, [name, content]);
  useEffect(() => {
    if (!shown) return;
    const kind = extension(name), type = mime[kind] ?? (sound.test(name) ? 'audio/' : 'image/') + kind;
    const made = URL.createObjectURL(new Blob([content as BlobPart], { type }));
    setUrl(made);
    setSize('');
    return () => URL.revokeObjectURL(made);
  }, [name, content, shown]);
  return <div className="file-preview">
    {solid && !unseen && <Suspense fallback={<Box size={42}/>}><ModelView name={name} content={content} facts={setFacts} failed={setUnseen}/></Suspense>}
    {url && picture.test(name) && <img src={url} alt={name} onLoad={e => setSize(e.currentTarget.naturalWidth + ' × ' + e.currentTarget.naturalHeight)}/>}
    {url && sound.test(name) && <audio controls src={url} aria-label={name}/>}
    {!shown && (!solid || unseen) && (add ? <Box size={42}/> : <FileQuestion size={42}/>)}
    <strong>{baseName(name)}</strong>
    <p>{megabytes(content.length)}{size && ', ' + size + ' pixels'}{facts && ', ' + facts}</p>
    {unseen && <p role="status">{unseen}</p>}
    <p>{add ? 'Download this model to change it in Blender, then replace it here. The scripts of the game load it by its name.' :
      shown ? 'Download it to change it in another program, then replace it here.' :
      'A file in the game’s own format. Its scripts read it, so look there for what it holds. You can download or replace it.'}</p>
    {add && <button onClick={add}><Box/>Add to the scene</button>}
  </div>;
}
