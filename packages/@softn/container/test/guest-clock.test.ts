/** An app's `Date` goes by the person's clock, as in a browser (src/guest-clock.ts). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clockSource, zoneOf, type Zone } from '../src/guest-clock';

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_WASM = path.join(PKG_ROOT, 'dist', 'runtime', 'engines', 'zipp-javascript.wasm');
const minute = (...at: [number, number, number, number?, number?]) => Date.UTC(...at) / 60_000;

describe('the table of a clock’s changes', () => {
  it('has each change to the minute, and is none for UTC', () => {
    // Sydney's in 2026, and a clock put back and forward again a month apart.
    const changes = [
      [minute(2026, 3, 4, 16), 600],
      [minute(2026, 9, 3, 16), 660],
      [minute(2027, 1, 7, 2, 1), 600],
      [minute(2027, 2, 14, 2), 660],
    ];
    const ahead = (at: number) => changes.reduce((now, [from, then]) => (at >= from ? then : now), 660);
    expect(zoneOf(ahead, 'x')).toEqual({ name: 'x', from: [minute(1900, 0, 1), 660, ...changes.flat()] });
    expect(zoneOf(() => 0, 'UTC')).toBeNull();
    expect(clockSource(null)).toBe('');
  });
});

describe('Date in an app', () => {
  const was = process.env.TZ;
  beforeAll(() => { process.env.TZ = 'Australia/Sydney'; });
  afterAll(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });

  /** The app's program: each line an expression, read by the engine and by this process, whose clock is the same. */
  const LINES = [
    'new Date(Date.UTC(2026, 11, 28, 14, 30)).getDate()',
    'new Date(Date.UTC(2026, 11, 28, 14, 30)).getTimezoneOffset()',
    'new Date(2026, 11, 29).toISOString()',
    'new Date("2026-12-29").toISOString()',
    'new Date("2026-12-29T00:00").toISOString()',
    'new Date("2026-12-29T00:00:00Z").getHours()',
    // Skipped, and shown twice.
    'new Date(2026, 9, 4, 2, 30).toISOString()',
    'new Date(2026, 3, 5, 2, 30).toISOString()',
    '(function () { var d = new Date(2026, 9, 3, 12); d.setDate(4); return d.toISOString() + d.getHours(); })()',
    '(function () { var d = new Date(2026, 5, 30, 9); d.setHours(0, 0, 0, 0); return d.toISOString(); })()',
    'new Date(2026, 11, 29, 1, 54).toDateString()',
    'String(new Date(2026, 11, 29, 1, 54)).slice(0, 33)',
    'String(new Date(NaN))',
    'new Date(2026, 11, 29, 1, 54).toLocaleString("en-US")',
    'new Date(2026, 11, 29, 1, 54).toLocaleString("en-US", { timeZone: "UTC" })',
    'new Intl.DateTimeFormat("en-US").format(new Date(2026, 11, 29))',
    'Intl.DateTimeFormat().resolvedOptions().timeZone',
    'JSON.stringify([new Date(0) instanceof Date, new Date(0).constructor === Date, Object.prototype.toString.call(new Date(0)), typeof Date(), Date.length])',
    '(function () { class Day extends Date { next() { return this.getDate() + 1; } } var d = new Day(2026, 11, 29); return [d.next(), d instanceof Day, d instanceof Date].join(); })()',
  ];
  const tidy = (text: string) => text.replace(/\u202f/g, ' ');

  it('answers as the browser’s does, where the clock is put forward and back too', async () => {
    const { mountSoftNContainer } = await import('../src/index');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      engineWasm: { javascript: ENGINE_WASM, lite: ENGINE_WASM },
      permissionMode: 'deny',
      source: {
        'index.html': `<!doctype html><html><body><pre id="out"></pre><script>document.getElementById('out').textContent = JSON.stringify([${LINES.join(',\n')}]);</script></body></html>`,
      },
    });
    const text = () => handle.shadowRoot.querySelector('#out')?.textContent ?? '';
    await expect.poll(text, { timeout: 10_000 }).not.toBe('');
    // eslint-disable-next-line no-eval
    const want = LINES.map((line) => (0, eval)(line) as unknown);
    expect(want[0]).toBe(29);
    const got = JSON.parse(text()) as unknown[];
    LINES.forEach((line, i) => expect([line, tidy(String(got[i]))]).toEqual([line, tidy(String(want[i]))]));
    handle.dispose();
  });

  it('is left as it is where the clock is UTC', () => {
    const utc: Zone | null = zoneOf(() => 0, 'Etc/UTC');
    expect(clockSource(utc)).toBe('');
  });
});
