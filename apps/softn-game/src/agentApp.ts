import { inspectAgent, type AgentManifest } from '@softn/bundle-format/agent';
import { thumbnailMime } from '@softn/bundle-format/thumbnail';
import { validateBundleEntries } from '@softn/bundle-format/validation';
import { strToU8, zipSync } from 'fflate';
import { checkedFiles, type Sources } from './studioFiles';
import manifestSource from '../../../examples/agent/work-orders/manifest.json?raw';
import page from '../../../examples/agent/work-orders/index.html?raw';
import styles from '../../../examples/agent/work-orders/style.css?raw';
import frontend from '../../../examples/agent/work-orders/orders.ts?raw';
import handler from '../../../examples/agent/work-orders/backend/index.ts?raw';
import schema from '../../../examples/agent/work-orders/backend/schema.sql?raw';

export const appGuide = [
  'Edit ordinary engine 2 app files. Start from the work orders example or replace it. manifest.json needs name, version, engine:2, main (HTML path), agent:{version:1, mode:"app", scopes:["observe","act"], fields:["count"], actions:["counter.add"]}.',
  'In your JS or TS module share UI handlers with globalThis.softn?.agent?.register({observe:()=>({count}), actions:{"counter.add":{label:"Add one",run:()=>{ count++; render(); }}}}). Call agent?.publish() for user changes. Return only the declared public fields. Use closed object inputSchema and canRun for arguments. Await writes.',
  'Declare reset scope and register reset() for a client-only app. With an embedded API, use agent.backend:"temporary" and include reset scope to restart with a fresh database.',
  'For a read-only dashboard use scopes:["observe"], actions:[] in the manifest and actions:{} when registering. Verify a nonempty selection of public fields. For interactive apps perform at least one action before verifying.',
  'Optional backend uses backend/index.ts or .js, backend:{runtime:"typescript" or "javascript",entry:"backend/index.ts" or "backend/index.js",mode:"api",routes:["/api/"]}. Define a global handleRequest(req) without export and call fetch("/api/...") from the frontend. Its optional SQLite seed is backend/schema.sql with databases:[{name:"app",engine:"sqlite",file:"app.db",persist:true,seedSql:"backend/schema.sql"}].',
  'Backend helpers in backend/src/*.ts or *.js must use the entry language. They run in filename order before the main handler, in one sandbox script without imports. Validate methods, fields and sizes, parameterize SQL, and return only public fields. Never echo HTTP headers, cookies, exception details or full requests.',
  'Bundle local html/css/js/mjs/ts/json/txt/csv/md/svg/xml sources, or add .base64 to a binary asset path like images/card.png.base64 and refer to images/card.png. Use only public sample data. No credentials, network permissions, external services, SSR or database images.',
].join('\n');

// Listing metadata is public. Catch accidental credentials before returning
// the name to Studio. Directory-side scanning still checks the complete ZIP.
const credential = /\bbearer\s+\S|-----BEGIN [^\r\n]*PRIVATE KEY-----|\b(?:password|secret|token|authorization|cookie|api[_ -]?key)\s*[:=]\s*\S|https?:\/\/[^/\s]+@/i;
function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && !!value && value === value.trim() && value.length <= max &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) && !credential.test(value);
}

export function appStarter(name: string) {
  if (!validText(name, 64)) throw Error('Choose a visible app name up to 64 characters.');
  const escaped = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  return new Map([
    ['manifest.json', JSON.stringify({...JSON.parse(manifestSource), name}, null, 2)],
    ['index.html', page.replaceAll('Work orders', () => escaped)],
    ['style.css', styles], ['orders.ts', frontend],
    ['backend/index.ts', handler], ['backend/schema.sql', schema],
  ]);
}

function object(input: unknown, keys: string[], path: string): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !keys.includes(k)))
    throw Error(path + ' only accepts ' + keys.join(', ') + '.');
  return input as Record<string, unknown>;
}

function checkBackend(data: Record<string, unknown>, agent: AgentManifest, files: Sources) {
  const containsBackend = [...files.keys()].some(path => path.startsWith('backend/'));
  if (!data.backend || !containsBackend || agent.backend !== 'temporary') {
    if (containsBackend || agent.backend || data.backend !== undefined || data.databases !== undefined)
      throw Error('A local API needs manifest.backend, its files and agent.backend set to "temporary".');
    return;
  }
  const api = object(data.backend, ['runtime', 'entry', 'mode', 'routes'], 'backend');
  const entry = api.runtime === 'typescript' ? 'backend/index.ts' : api.runtime === 'javascript' ? 'backend/index.js' : '';
  if (!entry || api.entry !== entry || !files.get(entry)?.trim() || api.mode !== 'api' ||
      !Array.isArray(api.routes) || api.routes.length !== 1 || api.routes[0] !== '/api/')
    throw Error('Use backend/index.ts or backend/index.js with its matching runtime, mode "api" and routes ["/api/"].');
  if (data.databases === undefined && !files.has('backend/schema.sql')) return entry;
  if (!Array.isArray(data.databases) || data.databases.length !== 1 || !files.get('backend/schema.sql')?.trim())
    throw Error('Declare one local app.db and supply backend/schema.sql, or omit both.');
  const db = object(data.databases[0], ['name', 'engine', 'file', 'persist', 'seedSql'], 'databases[0]');
  if (db.engine !== 'sqlite' || db.name !== 'app' || db.file !== 'app.db' || db.persist !== true || db.seedSql !== 'backend/schema.sql')
    throw Error('Use the starter SQLite declaration with app.db and a public seed in backend/schema.sql.');
  return entry;
}

function checkManifest(files: Sources) {
  const raw = files.get('manifest.json');
  if (!raw || strToU8(raw).length > 65536) throw Error('Provide manifest.json up to 64 KiB.');
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw Error('Invalid JSON in manifest.json.'); }
  const data = object(parsed, ['name','version','engine','main','theme','icon','thumbnail','description','agent','backend','databases'], 'manifest.json');
  const {name, version, main} = data;
  if (data.engine !== 2 || !validText(name, 64) || !validText(version, 32))
    throw Error('Use engine 2, a name up to 64 characters and a version up to 32 characters.');
  if ((data.theme !== undefined && data.theme !== 'light' && data.theme !== 'dark') ||
      (data.description !== undefined && data.description !== '' && !validText(data.description, 600)))
    throw Error('Use a light or dark theme and a description up to 600 characters.');
  if (typeof main !== 'string' || !main.endsWith('.html') || main.startsWith('backend/') || !files.get(main)?.trim())
    throw Error('Set main to an existing, nonempty HTML file outside backend/.');
  const {agent, reason} = inspectAgent(data.agent);
  if (!agent || agent.mode !== 'app' || !agent.fields?.length || agent.scopes.includes('simulate') ||
      agent.scopes.includes('act') !== Boolean(agent.actions.length))
    throw Error(reason ?? 'Declare app mode, public fields and observe scope. Include act for a nonempty action list. Reset is optional.');
  return {name, agent, data, entry:checkBackend(data, agent, files)};
}

const textFile = /\.(?:html|css|js|mjs|ts|json|txt|csv|md|svg|xml)$/;
const binaryFile = /\.(?:png|jpg|jpeg|webp|gif|ico|woff|woff2|mp3|wav|ogg|mp4|webm)$/;
const reserved = /(?:^|\/)(?:levels|server|private|db|database|migrations|__softn_generated__)\//i;
const privateFile = /(?:^|\/)(?:permission|studio-levels|studio-render|studio-edit|package|composer|seed|softn-edit-keys.*)\.json$/i;

function entryPath(key: string, entry: string | undefined) {
  if (reserved.test(key) || privateFile.test(key))
    throw Error('Use unique bundle-relative app paths, excluding private files, packages and Studio internals.');
  if (/^backend\//i.test(key)) {
    if (key !== 'backend/schema.sql' && key !== entry)
      throw Error('Use the declared API entry, matching backend/src script helpers and optional backend/schema.sql.');
    return key;
  }
  if (textFile.test(key)) return key;
  if (key.endsWith('.base64') && binaryFile.test(key.slice(0, -7))) return key.slice(0, -7);
  throw Error('Unsupported file ' + key + '. Append .base64 to binary asset names.');
}

function binary(source: string, path: string) {
  try {
    const decoded = atob(source);
    if (decoded.length && btoa(decoded) === source) return Uint8Array.from(decoded, c => c.charCodeAt(0));
  } catch { /* Report a file error without echoing its content. */ }
  throw Error('Use standard padded base64 without a data URL prefix in ' + path + '.');
}

// Treat all authored files as data. The trusted editor packages bytes only.
// The isolated ZIPP player loads scripts, resolves modules and runs the API.
export function compileApp(files: Sources): {name:string; bytes:Uint8Array; agent:AgentManifest} {
  checkedFiles(files);
  const {name, agent, data, entry} = checkManifest(files);
  const entries = new Map<string, Uint8Array>();
  const paths = new Map<string, string>();
  const helpers: string[] = [];
  for (const path of [...files.keys()].sort()) {
    const source = files.get(path)!;
    // ZIPP loads one backend script. Keep fragments editable in checkpoints
    // but send only the assembled script for testing and approval.
    if (entry && /^backend\/src\/[A-Za-z0-9_@-]+\.(?:js|ts)$/.test(path) && path.endsWith(entry.slice(-3))) {
      helpers.push(source);
      continue;
    }
    const file = entryPath(path, entry);
    if (paths.has(file)) throw Error('Repeated app path ' + file + '.');
    paths.set(file, '');
    entries.set(file, file === path ? strToU8(source) : binary(source, path));
  }
  if (entry && helpers.length) entries.set(entry, strToU8([...helpers, files.get(entry)!].join('\n;\n')));
  // A binary file named logo.png.base64 could alias a logo.png/ directory.
  checkedFiles(paths);
  for (const key of ['icon', 'thumbnail']) {
    const file = data[key];
    if (file !== undefined && (typeof file !== 'string' || !/\.(?:jpg|jpeg|webp|gif|png)$/.test(file) ||
        !entries.has(file) || !thumbnailMime(entries.get(file)!)))
      throw Error('Use a valid bundled PNG, JPEG, GIF or WebP for ' + key + '.');
  }
  // Both hosts must see exactly the declaration validated above.
  entries.set('manifest.json', strToU8(JSON.stringify(data, null, 2)));
  const validation = validateBundleEntries(entries);
  if (!validation.valid) throw Error(validation.errors[0].slice(0, 300));
  const bytes = zipSync(Object.fromEntries(entries), {level:6, mtime:new Date(2000,0,1)});
  if (bytes.length > 12 * 1024 * 1024) throw Error('Keep the compiled app below 12 MiB.');
  return {name, agent, bytes};
}
