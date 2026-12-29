// @vitest-environment jsdom
/** The developer panel: what it shows of an app, when it looks, and what leaves it in a report. */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContainerDiagnostics, RequestTrace } from '@softn/container';
import { AppLog } from '../src/appLog';
import DeveloperPanel from '../src/DeveloperPanel';
import { useDeveloperTools } from '../src/useDeveloperTools';
import { developerReport, redactText, type ReportPart } from '../src/developerReport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saved: RequestTrace = {
  id: 1, method: 'POST', path: '/invoices', query: ['draft'], at: 0, status: 201, ms: 14, engineMs: 12, sqlMs: 4, more: 0, wrote: ['app.db'],
  statements: [{ dbKey: 'app.db', text: 'INSERT INTO invoices (total) VALUES (?)', ms: 4, rows: 1 }],
  saves: [{ dbKey: 'app.db', state: 'saved', revision: 3, byteLength: 2_097_152, ms: 31 }],
};
const refused: RequestTrace = { ...saved, id: 2, path: '/invoices/9', query: [], status: 500, statements: [{ dbKey: 'app.db', text: 'SELECT nothing FROM invoices', ms: 1, error: 1 }], saves: [{ dbKey: 'app.db', state: 'unsaved-changes', code: 'revision-conflict', ms: 2 }] };

function fakeApp(over: Partial<ContainerDiagnostics> = {}) {
  let requests: readonly RequestTrace[] = [];
  let tell: (() => void) | null = null;
  const app: ContainerDiagnostics = {
    versions: { softn: '1.2.3', zipp: '4.5.6', xdb: '7.8.9', pageEngine: 'lite', backend: 'php' },
    local: true,
    record: vi.fn((changed: () => void) => { tell = changed; return () => { tell = null; requests = []; }; }),
    requests: () => requests,
    databases: () => ({ 'app.db': { dbKey: 'app.db', state: 'saved', revision: 3, byteLength: 2_097_152, error: 'of Ada' } }),
    schema: vi.fn(async () => ({
      tables: [{ name: 'invoices', type: 'table', sql: "CREATE TABLE invoices (owner TEXT DEFAULT 'Ada Lovelace')", columns: [{ cid: 0, name: 'owner', type: 'TEXT', notNull: false, defaultValue: 'Ada Lovelace', primaryKey: 0 }], foreignKeys: [] }],
      indexes: [{ name: 'by_owner', table: 'invoices', unique: false, columns: ['owner'], sql: null }], views: [], triggers: [], pageSize: 4096, pageCount: 1, userVersion: 0, schemaVersion: 1,
    } as never)),
    read: vi.fn(async () => ({ columns: ['owner'], rows: [['Ada'], [null]], cut: false })),
    plan: vi.fn(async () => ['SEARCH invoices USING INDEX by_owner (owner=?)']),
    permissions: () => ({ asked: ['net', 'files'], allowed: ['net'] }),
    files: (folder) => (folder ? [{ name: 'index.php', path: 'backend/index.php', urlPath: '/backend/index.php', kind: 'file', navigable: true }] : [{ name: 'backend', path: 'backend', urlPath: '/backend/', kind: 'dir', navigable: true }]),
    ...over,
  };
  return { app, isRecording: () => tell !== null, said: (now: readonly RequestTrace[]) => { requests = now; tell?.(); } };
}

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { queueMicrotask(run); return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});
const draw = (ui: React.ReactElement) => act(async () => { root.render(ui); });
const button = (name: string): HTMLButtonElement => {
  const found = [...box.querySelectorAll('button')].find((one) => one.textContent === name);
  if (!found) throw new Error(`no button "${name}" in: ${box.textContent}`);
  return found;
};
const press = (name: string) => act(async () => button(name).click());

describe('the panel', () => {
  it('records while it is open, and lets go of the app when it is closed', async () => {
    const { app, isRecording, said } = fakeApp();
    await draw(<DeveloperPanel name="Invoices" app={app} />);
    expect(isRecording()).toBe(true);
    await act(async () => said([saved, refused]));
    const rows = [...box.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent));
    expect(rows).toEqual([
      ['POST /invoices/9', '500', '8.0 ms', '4.0 ms', 'Not saved (revision-conflict)', ''],
      ['POST /invoices?draft', '201', '8.0 ms', '4.0 ms', 'Saved after 31 ms', ''],
    ]);
    await press('POST /invoices?draft');
    expect(box.textContent).toContain('INSERT INTO invoices (total) VALUES (?) 4.0 ms, 1 row');
    expect(box.textContent).toContain('an image of 2.0 MB was given');
    await press('Hold still');
    await act(async () => said([saved]));
    expect(box.textContent).toContain('/invoices/9');
    await press('Record');
    expect(box.textContent).not.toContain('/invoices/9');
    await draw(<></>);
    expect(isRecording()).toBe(false);
  });

  it('follows the app when it starts again, and says what is not measured', async () => {
    const first = fakeApp(), second = fakeApp({ local: false });
    await draw(<DeveloperPanel name="Invoices" app={null} />);
    expect(box.textContent).toContain('nothing to look at yet');
    await draw(<DeveloperPanel name="Invoices" app={first.app} />);
    await act(async () => first.said([saved]));
    await draw(<DeveloperPanel name="Invoices" app={second.app} />);
    expect([first.isRecording(), box.textContent!.includes('/invoices')]).toEqual([false, false]);
    expect(box.textContent).toContain('Requests it makes to other sites are not recorded');
    await press('App');
    expect(box.textContent).toMatch(/SoftN1\.2\.3.*4\.5\.6.*7\.8\.9.*php, on a server.*net, files \(not allowed\).*Not measured/s);
    await press('backend/');
    expect(box.textContent).toContain('index.php');
  });

  it('reads a database and shows a plan, through what only reads', async () => {
    const { app } = fakeApp();
    await draw(<DeveloperPanel name="Invoices" app={app} />);
    await press('Databases');
    expect(box.textContent).toMatch(/app\.db.*Saved.*2\.0 MB.*3 times.*invoices.*owner TEXT.*by_owner \(owner\)/s);
    const area = box.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'SELECT owner FROM invoices');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Read');
    expect(app.read).toHaveBeenCalledWith('app.db', 'SELECT owner FROM invoices');
    expect([...box.querySelectorAll('[role="status"] td')].map((cell) => cell.textContent)).toEqual(['Ada', 'NULL']);
    await press('Show its plan');
    expect(box.textContent).toContain('USING INDEX by_owner');
    vi.mocked(app.read).mockRejectedValueOnce(new Error('attempt to write a readonly database'));
    await press('Read');
    expect(box.textContent).toContain('attempt to write a readonly database');
  });

  it('has the app’s console, unless its host shows that', async () => {
    const log = new AppLog();
    await draw(<DeveloperPanel name="Invoices" app={null} log={log} />);
    await press('Console');
    await act(async () => { log.add('error', { text: 'no such customer' }); log.add('error', { text: 'no such customer' }); });
    expect(box.querySelector('ol')!.textContent).toBe('Error: no such customer (2 times)');
    await press('Clear');
    expect(box.textContent).toContain('printed nothing yet');
    await draw(<DeveloperPanel key="other" name="Invoices" app={null} />);
    expect([...box.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(['Requests', 'Databases', 'App']);
  });

  it('begins with nothing of the project before', async () => {
    let tools: ReturnType<typeof useDeveloperTools>;
    function Editor({ project }: { project: string }) { tools = useDeveloperTools('Invoices', project); return tools.panel; }
    await draw(<Editor project="one" />);
    await act(async () => tools.log.add('error', { text: 'Ada owes 40' }));
    await draw(<Editor project="one" />);
    expect(tools!.log.entries()).toHaveLength(1);
    await draw(<Editor project="two" />);
    expect(tools!.log.entries()).toEqual([]);
  });

  it('goes from tab to tab by the arrow keys', async () => {
    await draw(<DeveloperPanel name="Invoices" app={null} log={new AppLog()} />);
    const list = box.querySelector('[role="tablist"]')!;
    await act(async () => list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect([document.activeElement?.textContent, box.querySelector('[aria-selected="true"]')?.textContent]).toEqual(['App', 'App']);
  });

  it('saves what was ticked, and that only', async () => {
    const { app, said } = fakeApp();
    let file: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { file = blob; return 'blob:x'; }, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await draw(<DeveloperPanel name="Invoices" app={app} log={new AppLog()} />);
    await act(async () => said([saved]));
    await press('Save a report');
    const ticks = [...box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(ticks.map((tick) => tick.checked)).toEqual([true, false, false, false, false, false]);
    await act(async () => { ticks[0].click(); ticks[1].click(); });
    await press('Save the report');
    const text = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(file!); });
    expect(Object.keys(JSON.parse(text))).toEqual(['format', 'formatVersion', 'app', 'madeAt', 'parts', 'requests']);
    expect(JSON.parse(text).requests).toEqual([saved]);
  });
});

describe('a report', () => {
  const log = [{ id: 1, level: 'error' as const, count: 1, text: 'Ada <ada@example.com> could not log in with token=abc123' }];

  it('has each part when it is asked for', async () => {
    const { app } = fakeApp();
    const all = await developerReport('Invoices', ['console', 'permissions', 'schema', 'databases', 'requests', 'versions'], { app, log });
    expect(all.parts).toEqual(['versions', 'requests', 'databases', 'schema', 'console', 'permissions']);
    expect(all.console).toEqual([{ level: 'error', count: 1, text: 'Ada <…> could not log in with token=…' }]);
    expect(all.schema).toEqual({ 'app.db': [{ name: 'invoices', columns: [{ name: 'owner', type: 'TEXT', notNull: false, primaryKey: 0 }] }] });
    expect(JSON.stringify([all.databases, all.schema])).not.toContain('Ada');
    expect(await developerReport('Invoices', [], { app, log })).toEqual({ format: 'softn-developer-report', formatVersion: 1, app: 'Invoices', madeAt: expect.any(String), parts: [] });
  });

  it('is made of an app that has not started', async () => {
    const parts: ReportPart[] = ['versions', 'console'];
    expect(await developerReport('Invoices', parts, { app: null, log })).toMatchObject({ parts: ['versions', 'console'], console: [{}] });
  });

  it('takes out what may be somebody’s, and leaves what a mistake is found by', () => {
    for (const [text, without] of [
      ['Bearer sk-live-0123456789abcdef', '…'],
      ['password: "hunter 2", next', 'password: …, next'],
      ['call +61 400 123 456 now', 'call … now'],
      ['GET https://example.com/a/b?key=1&who=ada failed', 'GET https://example.com/a/b?… failed'],
      ['id 9f799fc155dd25a0035d6d6b7859483a', 'id …'],
      ['zoë.o@bücher.example wrote', '… wrote'],
      ['Call 0412 345 678.', 'Call ….'],
      ['card 4111 1111 1111 1111. Paid', 'card …. Paid'],
      ['ring (02) 9123.4567', 'ring (…'],
      ['tel 0412.345.678', 'tel …'],
      ['password: correct horse battery\nthen more', 'password: …\nthen more'],
      ['pwd=hunter2', 'pwd=…'],
      ['passcode: 4471', 'passcode: …'],
      ['{"secretKey":"abc def","id":3}', '{"secretKey":…,"id":3}'],
      ['secret_access_key=abc123def; next', 'secret_access_key=…; next'],
      ['access_key=abc123', 'access_key=…'],
      ['user {"password":"hun ter"}', 'user {"password":…}'],
    ]) expect(redactText(text), text).toBe(without);
    for (const text of ['TypeError: x is undefined at main.js:120:14', 'no such column: total', 'took 1234.5 ms at 2026-12-29', '3.141592653589793', 'shipping: free', 'mapping: a to b', 'SQLITE_CONSTRAINT_FOREIGNKEY in customers']) expect(redactText(text)).toBe(text);
  });
});
