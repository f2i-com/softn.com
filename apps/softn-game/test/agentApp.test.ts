import { describe, expect, it } from 'vitest';
import { validateBundleBytes } from '@softn/bundle-format/validation';
import { strFromU8, unzipSync } from 'fflate';
import { appStarter, compileApp } from '../src/agentApp';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const agent = {version:1, mode:'app', scopes:['observe','act'], fields:['count'], actions:['counter.increment']};
function client(overrides = {}) {
  const manifest = {engine:2, main:'pages/home.html', name:'Count', version:'1.0.0', agent, ...overrides};
  return new Map([
    ['manifest.json', JSON.stringify(manifest)],
    ['pages/home.html', '<script type="module" src="./count.js"></script>'],
    ['pages/count.js', 'throw Error("Bundler must not execute user code");'],
  ]);
}

describe('Studio app authoring', () => {
  it('allows a read-only dashboard without granting act', () => {
    const dashboard = {...agent, actions:[], scopes:['observe']};
    expect(compileApp(client({agent:dashboard})).agent).toEqual(dashboard);
    expect(() => compileApp(client({agent:{...agent, scopes:['observe']}}))).toThrow();
  });
  it('builds a deterministic normal bundle from editable guest and server sources', () => {
    const files = appStarter('Maintenance');
    const {bytes, agent, name} = compileApp(files);
    expect(name).toBe('Maintenance');
    expect(agent.backend).toBe('temporary');
    expect(agent.actions).toContain('orders.add');
    expect(validateBundleBytes(bytes).valid).toBe(true);
    const archive = unzipSync(bytes);
    expect(Object.keys(archive).sort()).toEqual([...files.keys()].sort());
    for (const [path, source] of files) expect(strFromU8(archive[path])).toBe(source);
    expect(compileApp(new Map([...files].reverse())).bytes).toEqual(bytes);
    files.set('orders.ts', files.get('orders.ts')!.replace('Add a work order', 'Record a job'));
    const result = compileApp(files);
    expect(strFromU8(unzipSync(result.bytes)['orders.ts'])).toContain('Record a job');
  });

  it('escapes authored titles in the starter HTML and preserves the original name in JSON', () => {
    const name = '"><script>$&';
    const files = appStarter(name);
    expect(files.get('index.html')).toContain('&quot;&gt;&lt;script&gt;$&amp;');
    expect(compileApp(files).name).toBe(name);
    expect(() => appStarter('  ')).toThrow();
    expect(() => appStarter('https://demo:pass@example.invalid/orders')).toThrow();
    expect(() => compileApp(client({description:'Authorization: Bearer demo'}))).toThrow();
  });

  it('packages local JS, TS, styles, data and binary assets without a backend', () => {
    const files = client({thumbnail:'images/card.png', icon:'images/card.png'});
    files.set('images/card.png.base64', png);
    files.set('pages/paint.ts', 'export const n:number=2;');
    files.set('pages/ui.css', 'body { color: navy; }');
    files.set('pages/items.json', '["n"]');
    const result = compileApp(files);
    const archive = unzipSync(result.bytes);
    expect(result.agent).toEqual(agent);
    expect(archive['images/card.png.base64']).toBeUndefined();
    expect(archive['images/card.png']).toEqual(Uint8Array.from(atob(png), c => c.charCodeAt(0)));
    expect(strFromU8(archive['pages/count.js'])).toBe(files.get('pages/count.js'));
    expect(validateBundleBytes(result.bytes).valid).toBe(true);
    files.set('IMAGES/card.png/child.txt', 'oops');
    expect(() => compileApp(files)).toThrow(/directory/);
  });

  it('supports a database-free JavaScript API and optional reset', () => {
    const files = client({
      backend:{runtime:'javascript', entry:'backend/index.js', mode:'api', routes:['/api/']},
      agent:{...agent, scopes:[...agent.scopes,'reset'], backend:'temporary'},
    });
    files.set('backend/index.js', 'function handleRequest() { return {json:{count:0}}; }');
    expect(validateBundleBytes(compileApp(files).bytes).valid).toBe(true);
  });

  it('assembles one ordered API from same-language source fragments', () => {
    const files = appStarter('Helpers');
    files.set('backend/src/b.ts', 'const b:number = a + 1;');
    files.set('backend/src/a.ts', 'const a:number = 1; // seed');
    const archive = unzipSync(compileApp(files).bytes);
    expect(archive['backend/src/a.ts']).toBeUndefined();
    expect(strFromU8(archive['backend/index.ts'])).toBe(
      'const a:number = 1; // seed\n;\nconst b:number = a + 1;\n;\n' + files.get('backend/index.ts'));
    expect(() => compileApp(files.set('backend/src/c.js','throw Error()'))).toThrow(/matching/);
  });

  it('rejects unsupported files, private data and ambiguous paths', () => {
    for (const path of ['permission.json','studio-levels.json','levels/page.html','node_modules/test.js',
      '../secret.json','backend/.env','backend/demo.php','backend/index.html','private/log.txt',
      'server/index.js','db/initial.json','pages/package.json','credentials.json','app.db','file.softn',
      'https://example.org/p.js','assets/%2e%2e/app.js','PAGES/home.html','images/picture.png','style.css.base64']) {
      expect(() => compileApp(client().set(path, 'x')), path).toThrow();
    }
    expect(() => compileApp(client().set('image.png.base64','not base64'))).toThrow(/base64/);
    expect(() => compileApp(client({thumbnail:'missing.jpg'}))).toThrow(/thumbnail/);
    expect(() => compileApp(client({icon:'image.png'}).set('image.png.base64','eA=='))).toThrow(/icon/);
    expect(() => compileApp(client().set('manifest.json','{'))).toThrow(/JSON/);
  });

  it('rejects changes outside the closed manifest, agent and API contracts', () => {
    for (const patch of [{permissions:{}}, {backendRouting:{}}, {ssrEntry:'pages/count.js'}, {main:'missing.html'},
      {engine:1}, {agent:undefined}, {agent:{...agent, actions:[]}}, {agent:{...agent, fields:[]}},
      {agent:{...agent, backend:'temporary'}}, {agent:{...agent, mode:'headless'}},
      {agent:{...agent, scopes:['observe','act','simulate']}}, {agent:{...agent, version:2}}]) {
      expect(() => compileApp(client(patch)), JSON.stringify(patch)).toThrow();
    }
    const files = appStarter('Repairs');
    const original = JSON.parse(files.get('manifest.json')!);
    for (const patch of [{agent}, {backend:undefined}, {databases:[]},
      {databases:[{...original.databases[0], file:'shared.db'}]},
      ...[{env:{}}, {mode:'ssr'}, {runtime:'javascript'}, {routes:['/']}, {interceptOrigins:['*']}]
        .map(change => ({backend:{...original.backend,...change}}))]) {
      files.set('manifest.json', JSON.stringify({...original,...patch}));
      expect(() => compileApp(files), JSON.stringify(patch)).toThrow();
    }
    expect(() => compileApp(appStarter('Jobs').set('backend/index.ts',' '))).toThrow();
    expect(() => compileApp(appStarter('Jobs').set('backend/schema.sql',''))).toThrow();
  });
});
