import { useContext, useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, Code2, Copy, Database, Download, LoaderCircle, Plus, RotateCcw, Send, Server, Trash2 } from 'lucide-react';
import { createGameBackend, gameBackendFiles, gameBackendSourceLimit, gameScoreHook,
  type GameBackend, type GameProject } from '@softn/game';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { starterCode } from './projectFile';
import { download, PreviewId, previewStorage } from './projectState';
import { SourceEditor } from './SourceEditor';
import './backend.css';

const scoreScript = starterCode.replace(/export function win\(game\) \{[\s\S]*$/, gameScoreHook);

const example = `fetch('/api/scores', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    name: 'Player',
    score: game.totalScore
  })
})`;

function CopyButton({ value }: { value: string }) {
  const [state, setState] = useState<'Copy' | 'Copied' | 'Select text to copy'>('Copy');
  useEffect(() => {
    if (state === 'Copy') return;
    const timer = window.setTimeout(() => setState('Copy'), 2200);
    return () => window.clearTimeout(timer);
  }, [state]);
  return <button type="button" className="backend-copy" aria-live="polite" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      setState('Copied');
    } catch { setState('Select text to copy'); }
  }}>{state === 'Copied' ? <Check/> : <Copy/>}{state}</button>;
}

function Language({ value, select }: { value: GameBackend['language']; select: (lang: GameBackend['language']) => void }) {
  return <select aria-label="Backend language" value={value} onChange={e => select(e.target.value as GameBackend['language'])}>
    <option value="js">JavaScript</option>
    <option value="ts">TypeScript</option>
  </select>;
}

export function BackendEditor({ project, change, showScript }: {
  project: GameProject;
  change: (data: Partial<GameProject>, group?: string) => void;
  showScript: () => void;
}) {
  const [language, select] = useState<GameBackend['language']>('js');
  const [scores, setScores] = useState(true);
  const [tab, setTab] = useState<'code' | 'schema'>('code');
  const [testing, setTesting] = useState(false);
  const { backend } = project;
  const starter = project.code === undefined || project.code === starterCode;
  useEffect(() => {
    if (!testing) return;
    const narrow = window.matchMedia('(max-width: 800px)');
    const resize = () => { if (!narrow.matches) setTesting(false); };
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  }, [testing]);

  if (project.manifest?.backend) return <section className="game-backend backend-intro" aria-labelledby="backend-heading">
    <div className="backend-title"><Server/><div><h1 id="backend-heading">This game has a backend of its own</h1>
      <p>It is kept as it came. Edit <code>{String((project.manifest.backend as { entry?: string }).entry ?? 'its handler')}</code> among the files of the game.</p></div></div>
    <button className="play" onClick={showScript}>Show the files</button>
  </section>;
  if (!backend) return <section className="game-backend backend-intro" aria-labelledby="backend-heading">
    <form onSubmit={event => {
      event.preventDefault();
      setTab('code');
      setTesting(false);
      change({ backend: createGameBackend(language), ...(starter && scores ? { code: scoreScript } : {}) });
    }}>
      <div className="backend-title">
        <Server aria-hidden/>
        <h1 id="backend-heading">Add a game backend</h1>
      </div>
      <p>Start with a leaderboard that saves each player’s best score. Customise the API and database to store progress, items or other game data.</p>
      <div className="backend-setup">
        <label>
          <Code2 aria-hidden/>
          <span>API handler <code>backend/index.{language}</code></span>
          <Language value={language} select={select}/>
        </label>
        <div>
          <Database aria-hidden/>
          <span>XDB SQLite <code>backend/schema.sql</code></span>
          <code>game.db</code>
        </div>
      </div>
      {starter ? <label className="backend-wins">
        <input type="checkbox" checked={scores} onChange={e => setScores(e.target.checked)}/>
        Record wins in game.{project.language ?? 'js'}
      </label> : <p>Keep your existing script and call <code>{"fetch('/api/scores')"}</code> to read the leaderboard.</p>}
      <button type="submit" className="play"><Plus/>Add backend</button>
      <p className="backend-note">ZIPP runs the API locally in Play. Your .softn export includes the code and schema. Test scores stay on this device.</p>
    </form>
  </section>;

  function remove() {
    if (window.confirm('Remove the handler and XDB schema from this project? Custom game scripts may still call the API. You can undo this edit.')) {
      change({ backend: undefined, ...(project.code === scoreScript ? { code: undefined } : {}) });
    }
  }
  return <section className="game-backend backend-workspace" aria-label="Game backend" data-testing={testing}>
    <div className="backend-toolbar">
      <div role="group" aria-label="Backend files and tools" className="backend-files">
        <button aria-pressed={tab === 'code' && !testing} onClick={() => { setTab('code'); setTesting(false); }}><Code2/>index.{backend.language}</button>
        <button aria-pressed={tab === 'schema' && !testing} onClick={() => { setTab('schema'); setTesting(false); }}><Database/>schema.sql</button>
        <button className="backend-tester-tab" aria-pressed={testing} onClick={() => setTesting(true)}><Server/>Test API</button>
      </div>
      <div className="backend-settings">
        <label>Language
          <Language value={backend.language} select={language => {
            const code = backend.code === createGameBackend(backend.language).code ? createGameBackend(language).code : backend.code;
            change({ backend: { ...backend, code, language } });
          }}/>
        </label>
        <button className="icon" title="Remove backend" aria-label="Remove backend" onClick={remove}><Trash2/></button>
      </div>
    </div>
    <div className="script">
      <SourceEditor key={tab} language={tab === 'schema' ? 'sql' : backend.language} label={tab === 'code' ? 'Backend handler' : 'XDB schema'} value={backend[tab]}
        maxLength={gameBackendSourceLimit} onChange={value => change({ backend: { ...backend, [tab]: value } }, 'backend-' + tab)}/>
      <details className="backend-reference">
        <summary><BookOpen/>{tab === 'code' ? 'Backend API' : 'XDB SQLite · game.db'}<ChevronDown/></summary>
        {tab === 'code' ? <>
          <p>Return <code>{'{ status: 200, json: data }'}</code> from <code>handleRequest(req)</code>. Use
            {' '}<code>{"sqlite.open('game.db')"}</code> for parameterised queries.</p>
          <p>Anyone with the exported file can inspect its source. Keep secrets out of the bundle.</p>
        </> : <p>The schema seeds a new database. Use Reset test data to try a changed seed locally. Existing player databases keep their own data.</p>}
      </details>
    </div>
    <aside aria-label="Backend testing">
      <ApiTester backend={backend}/>
      <div className="backend-help">
        <div className="backend-title">
          <h2><Code2/>Connect your game</h2>
          <CopyButton value={example}/>
        </div>
        <p>Call the starter API from your game’s <code>win</code> hook.</p>
        <pre tabIndex={0}>{example}</pre>
        <button onClick={showScript}>Open game script</button>
      </div>
    </aside>
  </section>;
}

/** Exercise the same worker and saved XDB as Play, without starting the game
 * or parsing API responses as HTML. Never send a test request to the network. */
function ApiTester({ backend }: { backend: GameBackend }) {
  const previewId = useContext(PreviewId);
  const node = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController>();
  const [path, setPath] = useState('/api/scores');
  const [method, setMethod] = useState('GET');
  const [body, setBody] = useState('{\n  "name": "Player",\n  "score": 42\n}');
  const [output, setOutput] = useState<{ text: string; status?: number; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setOutput(undefined);
    setBusy(false);
    return () => active.current?.abort();
  }, [backend]);

  async function run(action: 'request' | 'download' | 'reset') {
    if (busy) return;
    if (action === 'reset' && !window.confirm('Clear this project’s local test database and preview storage? This cannot be undone. Exported games are unaffected.')) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(true);
    setOutput({ text: action === 'reset' ? 'Clearing test data…' : 'Starting ZIPP…' });
    try {
      const storage = previewStorage(previewId);
      if (action === 'reset') {
        const { clearBackendPersistedBlobs } = await import('@softn/container/backend');
        if (signal.aborted) return;
        await clearBackendPersistedBlobs(storage.storagePrefix);
        if (!signal.aborted) setOutput({ text: 'Test data cleared. The next request will use the current schema.' });
        return;
      }
      const endpoint = action === 'request' ? path.trim() : '/api/';
      const route = new URL(endpoint, 'https://game.invalid');
      if (!endpoint.startsWith('/api/') || !route.pathname.startsWith('/api/')) {
        throw new Error('Use a local route starting with /api/.');
      }
      const source = gameBackendFiles(backend);
      const { mountSoftNContainer } = await import('@softn/container/mount');
      if (signal.aborted) return;
      const handle = await mountSoftNContainer(node.current!, {
        ...hostedContainerOptions(), ...storage, isolation: 'worker', signal,
        permissionMode: 'deny', frames: 'deny', nestedApps: 'deny', downloads: 'deny',
        source: {
          ...source.files,
          'manifest.json': JSON.stringify({ name: 'Test API', version: '1.0.0', engine: 2, main: 'index.html', ...source.manifest }),
          'index.html': '<!doctype html><html><body></body></html>',
        },
      });
      try {
        if (signal.aborted) return;
        if (action === 'download') {
          const bytes = await handle.exportDatabase('game.db');
          if (!bytes) throw new Error('The test database is unavailable.');
          if (!signal.aborted) {
            download('game.db', bytes);
            setOutput({ text: 'Downloaded game.db' });
          }
          return;
        }
        if (!handle.backendTransport) throw new Error('The game backend is unavailable.');
        const response = await handle.backendTransport.fetch({
          path: route.pathname, query: route.search.slice(1), method,
          ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body }),
        });
        const saved = await handle.flushDatabase('game.db');
        if (signal.aborted) return;
        const limit = 16384;
        let result = new TextDecoder().decode(response.body.subarray(0, limit));
        if (response.body.length > limit) result += '\n… truncated';
        else {
          try { result = JSON.stringify(JSON.parse(result), null, 2); } catch { /* Plain text. */ }
        }
        const warning = saved && saved.state !== 'saved' ? (saved.error || saved.state) + '\n' : '';
        setOutput({ status: response.status, text: warning + (result || 'Empty response'), error: response.status >= 400 || !!warning });
      } finally {
        handle.dispose();
      }
    } catch (error) {
      if (!signal.aborted) setOutput({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <div className="api-tester">
    <div hidden ref={node}/>
    <div className="backend-title">
      <h2><Server/>Test API</h2>
      <span>Local · ZIPP</span>
    </div>
    <form className="backend-request" onSubmit={e => { e.preventDefault(); void run('request'); }}>
      <div>
        <select aria-label="Request method" disabled={busy} value={method} onChange={e => {
          setMethod(e.target.value);
          setOutput(undefined);
        }}>
          {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => <option key={m}>{m}</option>)}
        </select>
        <input aria-label="Request path" placeholder="/api/…" value={path} readOnly={busy} spellCheck={false}
          autoComplete="off" autoCapitalize="none" maxLength={2048}
          onChange={e => { setPath(e.target.value); setOutput(undefined); }}/>
      </div>
      {method !== 'GET' && <label>Request body · JSON
        <textarea aria-label="Request body" readOnly={busy} value={body} maxLength={65536} spellCheck={false} rows={4}
          aria-keyshortcuts="Control+Enter Meta+Enter" title="Send with Ctrl + Enter or ⌘ + Enter"
          onChange={e => { setBody(e.target.value); setOutput(undefined); }}
          onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void run('request');
            }
          }}/>
      </label>}
      <button disabled={busy} className="play" type="submit">{busy ? <LoaderCircle/> : <Send/>}Send request</button>
    </form>
    <div className="backend-result" role="status" data-error={output?.error} aria-atomic="true">
      {output && <>
        {output.status !== undefined && <strong>HTTP {output.status}</strong>}
        <pre tabIndex={0}>{output.text}</pre>
      </>}
    </div>
    <div className="backend-title">
      <h2><Database/>Test database</h2>
      <span>XDB SQLite</span>
    </div>
    <p>Play and the API tester share this project’s local data. Export includes the schema and code only.</p>
    <div className="actions">
      <button disabled={busy} onClick={() => run('download')}><Download/>Save game.db</button>
      <button disabled={busy} className="backend-reset" onClick={() => run('reset')}><RotateCcw/>Reset test data</button>
    </div>
  </div>;
}
