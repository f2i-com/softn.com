// Build apps/formlogic-host, then run node apps/formlogic-host/test/web-frame.smoke.mjs [chromium|firefox|webkit].
// FORMLOGIC_REPO runs the guest's request against the checkout's real SQLite service.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

const engines = { chromium, firefox, webkit };
const browserName = process.argv[2] ?? 'chromium';
assert.ok(Object.hasOwn(engines, browserName), 'Choose chromium, firefox or webkit.');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const server = createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (pathname === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><body></body>'); return; }
  const file = path.resolve(dist, pathname.replace(/^\/hosted-runtime\//, ''));
  if (!file.startsWith(dist)) { response.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(file);
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' })[path.extname(file)] ?? 'application/octet-stream');
    response.end(bytes);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
let temporary;
try {
  browser = await engines[browserName].launch();
  const page = await browser.newPage();
  await keepTestRoots(page);
  const requested = [];
  page.on('request', request => requested.push(new URL(request.url()).pathname));
  await page.goto('http://127.0.0.1:' + server.address().port);
  let client = {
    'manifest.json': JSON.stringify({ engine: 2, main: 'index.html' }),
    'index.html': '<main id="notes">Opening</main><script type="module" src="./client.js"></script>',
    'client.js': `
      import { db } from 'softn:db';
      import { api } from 'softn:api';
      async function run() {
        const response = await api.fetch('/api/notes', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Browser note' })
        });
        const note = await response.json();
        db.create('notes', { title: note.title });
        document.querySelector('#notes').textContent = note.title + ' ' + db.query('notes').length;
      }
      run();
    `,
  };
  if (process.env.FORMLOGIC_REPO) {
    temporary = await mkdtemp(path.join(tmpdir(), 'softn-formlogic-browser-'));
    const backend = path.resolve(process.env.FORMLOGIC_REPO, 'formlogic/backend');
    const invoke = (operation, input) => JSON.parse(execFileSync('php', ['-r', `
      require $argv[1] . '/vendor/autoload.php';
      $service = new FormLogic\\Services\\NativeAppService($argv[2], $argv[1] . '/resources/softn-native', $argv[3]);
      $input = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
      if ($argv[4] === 'install') {
        $service->install('notes', $input, 0);
        $out = FormLogic\\Services\\NativeAppService::clientFiles($service->get('notes'));
      } else {
        $out = $service->request('notes', $input);
      }
      echo json_encode($out, JSON_THROW_ON_ERROR);
    `, backend, temporary, process.execPath, operation], { input: JSON.stringify(input), encoding: 'utf8' }));
    client = invoke('install', { access: 'application', assets: {}, files: { ...client,
      'manifest.json': JSON.stringify({ ...JSON.parse(client['manifest.json']), id: 'fixture.notes', version: '1.0.0', server: {
        entry: 'server/main.logic', requires: { apiVersion: 1, capabilities: ['sql'] },
        database: { kind: 'private-sqlite', migrations: ['server/migrations/001.sql'] },
        routes: [{ method: 'POST', path: '/api/notes', handler: 'createNote', authorization: 'anonymous', transaction: 'write' }],
      } }),
      'server/migrations/001.sql': 'CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT NOT NULL);',
      'server/main.logic': 'function createNote(req) { softn.sql.execute("INSERT INTO notes(title) VALUES (?)", [req.body.title]); return {status:201, body:softn.sql.first("SELECT id,title FROM notes ORDER BY id DESC LIMIT 1", [])}; }',
    } });
    await page.exposeFunction('runBackend', ({ url, options }) => {
      const result = invoke('request', { path: url, method: options.method, body: options.body, client_ip: '127.0.0.1' });
      assert.equal(result.status, 201);
      assert.deepEqual(result.body, { id: 1, title: 'Browser note' });
      return result;
    });
  }
  await page.evaluate(client => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    window.events = [];
    window.addEventListener('message', event => {
      if (event.source !== frame.contentWindow || event.data.type !== 'formlogic:ready') return;
      const channel = new MessageChannel();
      channel.port1.onmessage = async ({ data }) => {
        window.events.push(data);
        if (data.type !== 'call') return;
        if (data.action === 'nativeRequest') {
          const result = window.runBackend ? await window.runBackend(data.input) : { status: 201, body: data.input.options.body };
          channel.port1.postMessage({ id: data.id, result: { result } });
        } else if (data.action === 'nativeStorage') {
          channel.port1.postMessage({ id: data.id, result: { result: { ok: true } } });
        }
      };
      frame.contentWindow.postMessage({ type: 'formlogic:init', client, native: true, engine: 'web-container',
        appId: 'notes', storage: {}, assets: {} }, '*', [channel.port2]);
    });
    frame.src = '/hosted-runtime/index.html?format=web';
    document.body.appendChild(frame);
  }, client);
  await page.waitForFunction(() => window.events.some(event => event.type === 'error' || event.action === 'nativeStorage'));
  const events = await page.evaluate(() => window.events);
  assert.ok(!events.some(event => event.type === 'error'), JSON.stringify(events));
  const request = events.find(event => event.action === 'nativeRequest');
  assert.deepEqual(request.input, { url: '/api/notes', options: { method: 'POST', headers: { 'content-type': 'application/json' }, body: { title: 'Browser note' } } });
  const frame = page.frames()[1];
  await frame.waitForFunction(() => window.testRoots.some(root => root.querySelector('#notes')?.textContent === 'Browser note 1'));
  assert.deepEqual(requested.filter(path => path.endsWith('.wasm')).map(path => path.split('/').pop()), ['zipp-javascript-lite.wasm']);
  assert.deepEqual(requested.filter(path => /\/assets\/(?:main|react|jsx-runtime)-[\w-]+\.js$/.test(path)), [],
    'The vanilla web frame must open without fetching the classic renderer or React.');
  console.log(`The ${browserName} frame rendered the backend response and saved the record using the lite engine.`);
  await checkWebPages(browser, page.url());
  await checkHostContainerBackend(browser, page.url());
  await checkNarratorFrame(browser, page.url());
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  if (temporary) {
    assert.equal(path.dirname(path.resolve(temporary)), path.resolve(tmpdir()));
    assert.match(path.basename(temporary), /^softn-formlogic-browser-[a-zA-Z0-9]+$/);
    await rm(temporary, { recursive: true, force: true });
  }
}

/** The operator's init flag enables speech RPC and a separate guest for generated pages. */
async function checkNarratorFrame(browser, origin) {
  const page = await browser.newPage();
  try {
    await keepTestRoots(page);
    await page.addInitScript(() => {
      const failedProbe = 'softn:narrator-check-t_21234567890123456789';
      window.Worker = class extends Worker {
        constructor(url, options) {
          super(url, options);
          this.failing = options?.name === failedProbe;
        }
        postMessage(message, ...rest) {
          if (this.failing && message.type === 'init') {
            this.dispatchEvent(new ErrorEvent('error', {message: 'Worker startup failed'}));
          } else super.postMessage(message, ...rest);
        }
        terminate() {
          if (this.failing) window.failedProbeTerminated = true;
          super.terminate();
        }
      };
    });
    for (const enabled of [false, true]) {
      await page.goto(origin);
      await page.evaluate(enabled => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        window.calls = [];
        window.addEventListener('message', event => {
          if (event.source !== frame.contentWindow || event.data?.type !== 'formlogic:ready') return;
          if (event.data.narratorHost !== 1) throw new Error('Missing workspace bridge.');
          const channel = new MessageChannel();
          const generated = `<button id="increment">0</button><p id="inner-backend"></p>
            <script type="module">
              import {backend} from 'softn:backend';
              document.getElementById('increment').onclick = function () { this.textContent = '1'; };
              backend.call('echo', {}).then(reply => {
                document.getElementById('inner-backend').textContent = reply.error || 'connected';
              });
            </script>`;
          channel.port1.onmessage = ({ data }) => {
            if (data.type !== 'call') return;
            window.calls.push(data);
            let result;
            switch (data.action) {
              case 'narratorCapabilities': result = { speech: true, dictation: true }; break;
              case 'narratorListen': result = { state: 'asking' }; break;
              case 'narratorListenStatus': result = { state: 'listening', level: 0.2 }; break;
              case 'narratorFinish': result = { text: 'hello' }; break;
              case 'narratorSpeak': result = { id: 7, speaking: true }; break;
              case 'narratorSpeechStatus': result = { speaking: false }; break;
              case 'narratorStudioOpen':
              case 'narratorStudioSave': result = { open: true, projectId: data.input.projectId, ready: true }; break;
              case 'narratorStudioLayout': result = true; break;
              case 'narratorCompanionLayout': result = data.input.layout !== null; break;
              case 'nativeRequest': {
                const candidate = data.input.url.endsWith('t_11234567890123456789')
                  ? '<script>throw new Error("Missing counter");</script>' : generated;
                const payload = data.input.url.startsWith('/api/turn?')
                  ? { turn: { stage: 'try', candidate: { html: candidate } } }
                  : { kind: 'page', files: { 'manifest.json': '{"engine":2,"name":"Preview","main":"views/index.html"}', 'views/index.html': generated } };
                result = { status: 200, body: { ok: true, data: payload } };
                break;
              }
              default: throw new Error('Unexpected host call ' + data.action);
            }
            channel.port1.postMessage({ id: data.id, result: { result } });
          };
          frame.contentWindow.postMessage({ type: 'formlogic:init', native: true, engine: 'web-container', appId: 'test-workspace',
            ...(enabled ? { narratorHost: 1 } : {}),
            client: {
              'manifest.json': '{"engine":2,"main":"index.html"}',
              'index.html': '<div style="width:140px;height:40px;overflow:hidden"><div id="narrator-studio-slot" data-project-id="p_01234567890123456789" style="width:200px;height:70px"></div></div><span id="narrator-companion-slot" data-companion="aria" data-mode="thinking" style="display:block;width:38px;height:38px"></span><main id="stage"></main><p id="result"></p><script type="module" src="./app.js"></script>',
              'app.js': `import { backend } from 'softn:backend';
                async function run() {
                  const result = document.getElementById('result');
                  const caps = await backend.call('narratorCapabilities', {});
                  if (caps.error) { result.textContent = 'unavailable'; return; }
                  if (!caps.result.preview || !caps.result.speech) throw new Error('Missing capabilities.');
                  const heard = await backend.call('narratorListen', {});
                  const words = await backend.call('narratorFinish', {});
                  const spoken = await backend.call('narratorSpeak', {text:'hello', companion:'custom',
                    settings:{preset:'soft', tuning:JSON.stringify({expressiveness:1.1}), unrelated:'ignored'}});
                  const trial = await backend.call('narratorTryPage', {turnId:'t_01234567890123456789'});
                  const broken = await backend.call('narratorTryPage', {turnId:'t_11234567890123456789'});
                  if (broken.result.ok || !broken.result.problem.includes('Missing counter')) throw new Error('A broken page passed its startup check.');
                  const crashed = await backend.call('narratorTryPage', {turnId:'t_21234567890123456789'});
                  if (crashed.result.ok || !crashed.result.problem.includes('Worker startup failed')) throw new Error('A failed worker passed its startup check.');
                  const shown = await backend.call('narratorPreview', {projectId:'p_01234567890123456789'});
                  const projectId = 'p_01234567890123456789';
                  const editor = await backend.call('narratorStudioOpen', {projectId,layout:{width:9999}});
                  const save = await backend.call('narratorStudioSave', {projectId});
                  const spoof = await backend.call('narratorStudioLayout', {projectId,layout:{width:9999}});
                  const portrait = await backend.call('narratorCompanionLayout', {companion:'aria',layout:{width:9999}});
                  if (!portrait.error) throw new Error('Only the host may measure the companion slot.');
                  if (!editor.result.open || !save.result.ready || !spoof.error) throw new Error('Inline designer commands failed.');
                  if (!heard.result.active || words.result.text !== 'hello' || !spoken.result || !trial.result.ok || !shown.result) throw new Error('Host integration failed.');
                  result.textContent = 'complete';
                }
                run().catch(err => {document.getElementById('result').textContent = err.message;});`,
            },
          }, '*', [channel.port2]);
        });
        frame.src = '/hosted-runtime/index.html?format=web';
        document.body.appendChild(frame);
      }, enabled);
      const frame = page.frames()[1];
      await frame.waitForFunction(() => window.testRoots?.some(root => root.querySelector('#result')?.textContent));
      const state = await frame.evaluate(() => window.testRoots.map(root => root.querySelector('#result')?.textContent).find(Boolean));
      assert.equal(state, enabled ? 'complete' : 'unavailable');
      const calls = await page.evaluate(() => window.calls);
      if (enabled) {
        assert.deepEqual(calls.find(c => c.action === 'narratorSpeak')?.input, {
          text: 'hello', companion: 'custom', settings: { preset: 'soft', tuning: JSON.stringify({expressiveness: 1.1}) },
        });
        const companion = calls.find(c => c.action === 'narratorCompanionLayout')?.input;
        assert.equal(companion?.layout.width, 38);
        assert.equal(companion?.mode, 'thinking');
        assert.equal(companion?.companion, 'aria');
        const changePortrait = dataset => frame.evaluate(data => {
          const slot = window.testRoots.map(r => r.querySelector('#narrator-companion-slot')).find(Boolean);
          Object.assign(slot.dataset, data);
        }, dataset);
        const avatar = JSON.stringify({ hairStyle: 'pixie', eyeSize: 1.05 });
        await changePortrait({ companion: 'custom', avatar, seed: '' });
        await page.waitForFunction(value => window.calls.some(c => c.action === 'narratorCompanionLayout' &&
          c.input.companion === 'custom' && c.input.avatar === value && !c.input.seed), avatar);
        const seed = '12345678-1234-1234-1234-123456789abc';
        await changePortrait({ seed });
        await page.waitForFunction(() => window.calls.filter(c => c.action === 'narratorCompanionLayout').at(-1)?.input.layout === null);
        await changePortrait({ avatar: '' });
        await page.waitForFunction(value => window.calls.some(c => c.action === 'narratorCompanionLayout' &&
          c.input.companion === 'custom' && c.input.seed === value && !c.input.avatar), seed);
        const geometry = calls.find(c => c.action === 'narratorStudioOpen').input.layout;
        assert.equal(geometry.width, 200);
        assert.equal(geometry.height, 70);
        assert.equal(geometry.clipRight, 60);
        assert.equal(geometry.clipBottom, 30);
        await frame.evaluate(() => {
          const slot = window.testRoots.map(r => r.querySelector('#narrator-studio-slot')).find(Boolean);
          slot.dataset.studioObscured = 'true';
        });
        await page.waitForFunction(() => window.calls.some(c => c.action === 'narratorStudioLayout' && c.input.layout === null));
        await frame.evaluate(() => {
          const slot = window.testRoots.map(r => r.querySelector('#narrator-studio-slot')).find(Boolean);
          delete slot.dataset.studioObscured;
        });
        await page.waitForFunction(() => window.calls.some(c => c.action === 'narratorStudioLayout' && c.input.layout?.width === 200));
        assert.deepEqual(calls.filter(c => c.action === 'nativeRequest').map(c => c.input.url),
          ['/api/turn?id=t_01234567890123456789', '/api/turn?id=t_11234567890123456789', '/api/turn?id=t_21234567890123456789', '/api/files?id=p_01234567890123456789']);
        assert.ok(await frame.evaluate(() => window.failedProbeTerminated), 'A failed preview worker should be released.');
        const button = await frame.waitForFunction(() => window.testRoots.map(root => root.querySelector('#increment')).find(node => node?.isConnected));
        await button.asElement().click();
        await frame.waitForFunction(() => window.testRoots.some(root => root.querySelector('#increment')?.textContent === '1'));
        await frame.waitForFunction(() => window.testRoots.some(root => {
          const node = root.querySelector('#inner-backend');
          return node?.isConnected && node.textContent.includes('no connected backend');
        }));
      } else assert.equal(calls.length, 0);
    }
    console.log('Narrator opt-in, speech actions, candidate check and interactive generated preview passed.');
  } finally { await page.close(); }
}

/** Keep the host's closed roots in the test so Playwright can select a file and click links. */
function keepTestRoots(page) {
  return page.addInitScript(() => {
    const attach = Element.prototype.attachShadow;
    window.testRoots = [];
    Element.prototype.attachShadow = function (options) {
      const root = attach.call(this, options);
      window.testRoots.push(root);
      return root;
    };
  });
}

/** Use the public handshake a FormLogic parent uses to reopen an app at its last page. */
async function checkWebPages(browser, origin) {
  const page = await browser.newPage();
  try {
    await keepTestRoots(page);
    const open = async (place, allowFiles) => {
      await page.goto(origin);
      await page.evaluate(({ place, allowFiles }) => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        window.events = [];
        window.addEventListener('message', event => {
          if (event.source !== frame.contentWindow || event.data?.type !== 'formlogic:ready') return;
          const channel = new MessageChannel();
          channel.port1.onmessage = ({ data }) => window.events.push(data);
          const client = {
            'manifest.json': JSON.stringify({ engine: 2, main: 'index.html' }),
            'index.html': '<h1>Home page</h1><a id="details" href="pages/details.html">Open details</a>',
            'pages/details.html': `<h1>Details</h1><a id="site" href="https://example.org/help">Help</a>
              <input id="pick" type="file"><p id="picked"></p><script>
                document.getElementById('pick').onchange = async function () {
                  var f = this.files[0];
                  document.getElementById('picked').textContent = f ? await f.text() : 'No file available';
                };
              </script>`,
          };
          frame.contentWindow.postMessage({ type: 'formlogic:init', native: true, engine: 'web-container',
            appId: 'page-fixture', client, ...(event.data.places === 1 ? { place } : {}),
            permissions: { files: allowFiles } }, '*', [channel.port2]);
        });
        frame.src = '/hosted-runtime/index.html?format=web';
        document.body.appendChild(frame);
      }, { place, allowFiles });
      await page.waitForFunction(() => window.events.some(e => e.type === 'shown' || e.type === 'error'));
      assert.ok(!await page.evaluate(() => window.events.some(e => e.type === 'error')));
      return page.frames()[1];
    };
    const element = async (frame, selector) => {
      const found = await frame.waitForFunction(s => window.testRoots.map(root => root.querySelector(s)).find(Boolean), selector);
      return found.asElement();
    };
    const places = () => page.evaluate(() => window.events.filter(e => e.type === 'place').map(e => e.place));
    const home = await open('/removed.html', false);
    assert.deepEqual(await places(), ['/']);
    await (await element(home, '#details')).click();
    await page.waitForFunction(() => window.events.some(e => e.type === 'place' && e.place === '/pages/details.html'));
    const lastPlace = (await places()).at(-1);
    for (const allowed of [false, true]) {
      const frame = await open(lastPlace, allowed);
      assert.deepEqual(await places(), [lastPlace]);
      await (await element(frame, '#site')).click();
      await page.waitForFunction(() => window.events.some(e => e.type === 'link' && e.href === 'https://example.org/help'));
      await (await element(frame, '#pick')).setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Picked note') });
      await frame.waitForFunction(text => window.testRoots.some(root => root.querySelector('#picked')?.textContent === text),
        allowed ? 'Picked note' : 'No file available');
    }
    console.log('Hosted HTML navigation, a restored page, a removed page, external links and both file grant settings passed.');
  } finally { await page.close(); }
}

/** Verify full-stack containerBackend:'host' routes fetch('/api/*') over MessagePort containerHttp without booting local PHP/SQLite WASM. */
async function checkHostContainerBackend(browser, origin) {
  const page = await browser.newPage();
  try {
    await keepTestRoots(page);
    const requested = [];
    page.on('request', req => requested.push(new URL(req.url()).pathname));
    await page.goto(origin);
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      window.events = [];
      window.readyMsg = null;
      window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow || event.data?.type !== 'formlogic:ready') return;
        window.readyMsg = event.data;
        const channel = new MessageChannel();
        channel.port1.onmessage = ({ data }) => {
          window.events.push(data);
          if (data.type === 'call' && data.action === 'containerHttp') {
            const payload = data.input.bodyBase64 ? JSON.parse(atob(data.input.bodyBase64)) : {};
            const replyBody = JSON.stringify({ ok: true, method: data.input.method, path: data.input.path, echo: payload.name || null });
            channel.port1.postMessage({
              id: data.id,
              result: { result: { status: 201, headers: [['Content-Type', 'application/json']], bodyBase64: btoa(replyBody) } },
            });
          } else if (data.type === 'call' && data.action === 'nativeStorage') {
            channel.port1.postMessage({ id: data.id, result: { result: { ok: true } } });
          }
        };
        const client = {
          'manifest.json': JSON.stringify({
            engine: 2,
            main: 'public/index.html',
            frontendRoot: 'public',
            backend: { runtime: 'php', entry: 'backend/index.php', mode: 'api', routes: ['/api/'] },
            databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: true }],
          }),
          'public/index.html': '<div id="out">loading</div><script type="module" src="./app.js"></script>',
          'public/app.js': `
            const r = await fetch('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Latte' }) });
            const d = await r.json();
            document.getElementById('out').textContent = r.status + ':' + d.method + ':' + d.path + ':' + d.echo;
          `,
        };
        frame.contentWindow.postMessage({
          type: 'formlogic:init',
          native: true,
          engine: 'web-container',
          containerBackend: 'host',
          appId: 'hosted-php-app',
          client,
          storage: {},
          assets: {},
        }, '*', [channel.port2]);
      });
      frame.src = '/hosted-runtime/index.html?format=web';
      document.body.appendChild(frame);
    });
    await page.waitForFunction(() => window.events.some(e => e.type === 'error' || e.action === 'containerHttp'));
    const readyMsg = await page.evaluate(() => window.readyMsg);
    assert.equal(readyMsg.containerBackend, 1);
    const frame = page.frames()[1];
    await frame.waitForFunction(() => window.testRoots.some(r => r.querySelector('#out')?.textContent === '201:POST:/api/orders:Latte'));
    const fetchedWasms = requested.filter(p => p.endsWith('.wasm')).map(p => p.split('/').pop());
    assert.deepEqual(fetchedWasms, ['zipp-javascript-lite.wasm'], 'Hosted container backend must not download local zipp-php.wasm or xdb-wasm.wasm into the browser');
    console.log('Full-stack containerBackend:host routed fetch("/api/orders") over MessagePort containerHttp with zero local backend WASM.');
  } finally { await page.close(); }
}
