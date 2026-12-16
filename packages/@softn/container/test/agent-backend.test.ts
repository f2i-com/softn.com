import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountAgent } from '../src/agent';
import { BackendWorkerSession, type HostToBackendMsg, type BackendToHostMsg } from '../src/backend-runtime';
import { mountSoftNContainer } from '../src/softn-app';
import { ContainerWorkerSession } from '../src/worker-runtime';
import type { HostToWorkerMsg, WorkerToHostMsg } from '../src/types';
import { loadXdbWasm, XdbSqlManager } from '../src/xdb-sql-bridge';

const engine = (file: string) => fileURLToPath(new URL('../dist/runtime/engines/' + file, import.meta.url));
const workers: TestWorker[] = [];

/** jsdom has no Worker. Only replace its message transport. Both worker
 * sessions run the actual ZIPP engines, guest agent bootstrap and XDB. */
class TestWorker extends EventTarget {
  readonly backend: boolean;
  readonly session: ContainerWorkerSession | BackendWorkerSession;
  readonly received: (HostToWorkerMsg | HostToBackendMsg)[] = [];
  readonly sent: string[] = [];
  terminated = false;
  constructor(url: string) {
    super();
    workers.push(this);
    this.backend = url.endsWith('backend-worker.js');
    this.session = this.backend ? new BackendWorkerSession(this.send) : new ContainerWorkerSession(this.send);
  }
  send = (data: WorkerToHostMsg | BackendToHostMsg) => {
    this.sent.push(data.type);
    queueMicrotask(() => {
      if (!this.terminated) this.dispatchEvent(new MessageEvent('message', { data }));
    });
  };
  postMessage(data: HostToWorkerMsg | HostToBackendMsg) {
    this.received.push(data);
    queueMicrotask(() => {
      if (this.terminated) return;
      if (this.session instanceof BackendWorkerSession) {
        if (data.type === 'init') Object.assign(data, { xdbGlueUrl: engine('xdb-wasm.glue.js') });
        void this.session.handleMessage(data as HostToBackendMsg);
      } else {
        void this.session.handleMessage(data as HostToWorkerMsg);
      }
    });
  }
  terminate() {
    this.terminated = true;
    this.session.dispose();
  }
}

const granted = ['observe', 'act', 'reset'] as const;
const config = {
  name: 'Visitor book', id: 'visitor-book', version: '1', main: 'index.html',
  backend: { runtime: 'typescript', entry: 'backend/server.ts', mode: 'api', routes: ['/visits/'] },
  databases: [{ name: 'book', file: 'book.db', seedSql: 'db/schema.sql', persist: true }],
  agent: { version: 1, backend: 'temporary', actions: ['visit'], fields: ['count', 'returning', 'local'], scopes: granted },
};

function bundle(manifest: object, extra: Record<string, Uint8Array> = {}) {
  return zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest)),
    'db/schema.sql': strToU8('CREATE TABLE visits(n INTEGER); INSERT INTO visits VALUES (7);'),
    'backend/server.ts': strToU8(`
      globalThis.handleRequest = function(req) {
        var db = sqlite.open("book.db");
        if (req.method === "POST") db.execute("UPDATE visits SET n=n+1");
        var n = db.first("SELECT n FROM visits").n;
        db.close();
        return {headers: {"Set-Cookie": "seen=yes; Path=/; HttpOnly"},
          json: {count:n, returning:req.headers.cookie === "seen=yes"}};
      };
    `),
    'index.html': strToU8(`<!doctype html><html><body><script>
      var model;
      function visit(method) {
        return fetch('/visits/count', {method:method}).then(function(r) { return r.json(); }).then(function(body) {
          model = { count:body.count, returning:body.returning, local:localStorage.getItem('visited') || '' };
          localStorage.setItem('visited','yes');
        });
      }
      if (softn.agent) visit('GET').then(function() {
        softn.agent.register({observe:function(){return model;},actions:{visit:function(){return visit('POST');}}});
      },function(){softn.agent.fail('NOT_READY');});
    </script></body></html>`),
    ...extra,
  });
}

function prepare() {
  vi.stubGlobal('Worker', TestWorker);
  const fetchEngine = vi.fn(async (url: string) => {
    if (!url.endsWith('/engines/xdb-wasm.wasm')) throw Error('Unexpected network request');
    return new Response(readFileSync(engine('xdb-wasm.wasm')));
  });
  vi.stubGlobal('fetch', fetchEngine);
  const controller = new AbortController();
  const host = document.body.appendChild(document.createElement('div'));
  const boot = (bytes: Uint8Array) => mountAgent(host, bytes, {
    granted: [...granted], signal: controller.signal,
    engineWasm: { typescript: readFileSync(engine('zipp-typescript.wasm')), javascript: readFileSync(engine('zipp-javascript.wasm')) },
  });
  return { boot, controller, fetchEngine };
}

afterEach(() => {
  for (const worker of workers.splice(0)) if (!worker.terminated) worker.terminate();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

describe('isolated agent API', () => {
  it.each(['app','headless'])('runs the %s frontend with a disposable SQLite backend', async mode => {
    const { boot, controller, fetchEngine } = prepare();
    const open = vi.fn(), lock = vi.fn();
    vi.stubGlobal('indexedDB', { open });
    vi.stubGlobal('navigator', { locks: {request:lock} });
    localStorage.setItem('visited', 'human');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const enumerate = vi.spyOn(Storage.prototype, 'key');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const runtime = mode === 'app' ? 'typescript' : 'javascript';
    const bytes = bundle({ ...config, backend: {...config.backend, runtime}, agent: {...config.agent, mode} });
    const session = await boot(bytes);
    const initial = { count: 7, returning: false, local: '' };
    expect(await session.dispatch('observe')).toMatchObject({ok:true, state:initial});
    const request = (requestId: string) => ({ requestId, mount:session.mount, expectedRevision:session.revision });
    const visit = {...request('add'), action:'visit', args:{}};
    const result = await session.dispatch('perform', visit);
    expect(result).toMatchObject({ok:true, state:{count:8, returning:true, local:'yes'}});
    expect(await session.dispatch('perform', visit)).toEqual(result);
    workers[1].send({ type:'storage-write', op:'clear' });
    await Promise.resolve();
    expect(enumerate).not.toHaveBeenCalled();
    expect(await session.dispatch('reset', request('reset'))).toMatchObject({ok:true, state:initial});
    expect(workers.map(w => w.terminated)).toEqual([true,true,false,false]);
    controller.abort();
    expect(workers.every(w => w.terminated)).toBe(true);
    expect(workers.some(w => w.sent.includes('sqlite-persist'))).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(lock).not.toHaveBeenCalled();
    expect(fetchEngine.mock.calls.every(([url]) => url.endsWith('/engines/xdb-wasm.wasm'))).toBe(true);
    expect(localStorage.getItem('visited')).toBe('human');
  });

  it('leaves one backend alive while switching headless levels and ignores child backend declarations', async () => {
    const { boot, controller } = prepare();
    const bytes = bundle({...config, agent:{...config.agent, mode:'headless'}}, {
      'studio-levels.json': strToU8(JSON.stringify({version:1,levels:[{id:'island'}]})),
      'level-game.js': strToU8('// Local level launcher'),
      'scene.json': strToU8('{}'),
      'sdk.js': strToU8('// Local SDK'),
      'levels/island.softn': zipSync({
        'manifest.json': strToU8(JSON.stringify({engine:2, backend:{runtime:'php',entry:'index.php'}})),
        'index.php': strToU8('<?php exit;'),
        'book.db': strToU8('invalid image'),
        'scene.json': strToU8('{"version":1,"nodes":[]}'),
        'game.js': strToU8('// New level'),
        'sdk.js': strToU8('// Child SDK'),
      }),
    });
    const session = await boot(bytes);
    const visit = (requestId: string) => session.dispatch('perform', {
      action:'visit', args:{}, mount:session.mount, requestId, expectedRevision:session.revision,
    });
    expect(await visit('before')).toMatchObject({ok:true, state:{count:8}});
    workers[1].send({type:'host-request',requestId:501,kind:'apps.op',payload:{op:'studio_level',args:['island','{}']}});
    await vi.waitFor(() => expect(workers[2]?.sent).toContain('agent-report'));
    expect(workers.map(w => w.terminated)).toEqual([false,true,false]);
    expect(workers.filter(w => w.backend)).toHaveLength(1);
    expect(workers[2].received[0]).toMatchObject({type:'init',textFiles:{'game.js':'// New level'}});
    expect(await visit('after')).toMatchObject({ok:true, state:{count:9, returning:true}});
    controller.abort();
    expect(workers.every(w => w.terminated)).toBe(true);
  });

  it('leaves a human save and cookie intact under the identical application digest', async () => {
    const source = bundle(config);
    const human = () => mountSoftNContainer(document.createElement('div'), {
      source, isolation:'inline', permissionMode:'deny',
      engineWasm:{typescript:engine('zipp-typescript.wasm')},
      xdbWasm:engine('xdb-wasm.wasm'), xdbGlueUrl:engine('xdb-wasm.glue.js'),
    });
    const visit = async (page: Awaited<ReturnType<typeof human>>, method: string) => {
      const result = await page.backendTransport!.fetch({method,path:'/visits/count',headers:{}});
      return JSON.parse(new TextDecoder().decode(result.body));
    };
    const original = await human();
    try {
      expect(await visit(original,'POST')).toEqual({count:8,returning:false});
      await original.flushDatabase();
    } finally {
      original.dispose();
    }
    const { boot, controller } = prepare();
    const session = await boot(source);
    expect(await session.dispatch('observe')).toMatchObject({ok:true,state:{count:7,returning:false}});
    for (const count of [8,9]) {
      expect(await session.dispatch('perform', {
        requestId:String(count), mount:session.mount, expectedRevision:session.revision, action:'visit', args:{},
      })).toMatchObject({ok:true,state:{count}});
    }
    controller.abort();
    const restored = await human();
    try {
      expect(await visit(restored,'GET')).toEqual({count:8,returning:true});
    } finally {
      restored.dispose();
    }
  });

  it('tears down a failed seed without starting a frontend or falling back to a saved database', async () => {
    const { boot } = prepare();
    const source = bundle(config, {'db/schema.sql':strToU8('invalid sqlite schema')});
    await expect(boot(source)).rejects.toMatchObject({code:'NOT_READY'});
    expect(workers).toHaveLength(1);
    expect(workers[0]).toMatchObject({backend:true,terminated:true});
  });

  it('refuses unsupported or undeclared backends and database images before spawning workers', async () => {
    const { boot } = prepare();
    const backend = config.backend;
    for (const override of [
      {agent:{...config.agent, backend:undefined}}, {backend:undefined},
      {backend:{...backend, runtime:'php'}}, {backend:{...backend, mode:'ssr'}},
      {backend:{...backend, env:{APP_ENV:'test'}}}, {backendRouting:{mode:'api'}},
      {backend:{...backend, interceptOrigins:['https://example.org']}},
    ]) {
      await expect(boot(bundle({...config,...override}))).rejects.toMatchObject({code:'DENIED'});
    }
    for (const file of ['book.db','backup.SQLITE3-wal','unrelated.sqlite','data/renamed.bin']) {
      await expect(boot(bundle({...config,databases:[{name:'book',file:'data/renamed.bin'}]},
        {[file]:strToU8('snapshot')}))).rejects.toMatchObject({code:'DENIED'});
    }
    expect(workers).toHaveLength(0);
  });

  it('denies other host capabilities and paths even for forged frontend worker messages', async () => {
    const { boot, controller } = prepare();
    await boot(bundle(config));
    const [backend, guest] = workers;
    let id = 900;
    for (const kind of ['backend.call','backend.ws.open','net.fetch','apps.op','sqlite.op','files.op']) {
      guest.send({type:'host-request', requestId:id++, kind, payload:{path:'/visits/', op:'import_bytes'}});
    }
    for (const path of ['/other','//outside.invalid/visits/', '/visits/../admin', '/visits/%2e%2e/admin', '/visits/a?b']) {
      guest.send({type:'host-request',requestId:id++,kind:'backend.fetch',payload:{path}});
    }
    await vi.waitFor(() => expect(guest.received.filter(m => m.type === 'host-reply' && m.requestId >= 900 && !m.ok && m.error === 'DENIED')).toHaveLength(id - 900));
    expect(backend.received.map(m => m.type)).toEqual(['init','fetch']);
    controller.abort();
  });

  it('never opens an imported, persisted or bundled image, even with an unrecognized filename', async () => {
    const bindings = await loadXdbWasm({explicitSource:engine('xdb-wasm.wasm'),glueUrl:engine('xdb-wasm.glue.js')});
    const saved = new XdbSqlManager({bindings});
    const db = saved.open('saved.db');
    if ('error' in db) throw Error(db.error);
    saved.execute(db.id, 'CREATE TABLE human (name TEXT);');
    const image = saved.exportBytes('saved.db')!;
    saved.dispose();
    const onPersist = vi.fn();
    const temporary = new XdbSqlManager({
      seedOnly:true, bindings, onPersist,
      initialPersistedDbs:{'saved.db':image},
      binaryFiles:{'renamed.bin':image},
      textFiles:{'db/schema.sql':'CREATE TABLE clean(n INTEGER); INSERT INTO clean VALUES (42);'},
      databases:['saved.db','renamed.bin'].map(file => ({file,name:file,seedSql:'db/schema.sql'})),
    });
    try {
      temporary.preseedConfiguredDatabases();
      for (const name of ['saved.db','renamed.bin']) {
        const opened = temporary.open(name);
        if ('error' in opened) throw Error(opened.error);
        expect(temporary.query(opened.id,'SELECT * FROM human')).toHaveProperty('error');
        expect(temporary.query(opened.id,'SELECT n FROM clean')).toMatchObject({rows:[[42]]});
      }
      expect(temporary.importBytes(image)).toHaveProperty('error');
      expect(temporary.flushDirty()).toEqual([]);
    } finally {
      temporary.dispose();
    }
    expect(onPersist).not.toHaveBeenCalled();
  });
});
