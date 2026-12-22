/** What an app does with sounds before the part that plays them has arrived (audio-host.ts, fetched by softn-app.ts). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const lite = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), 'dist/runtime/engines/zipp-javascript-lite.wasm');
let heard: string[];
let arrive: () => void;
let handle: { dispose(): void; setActive(active: boolean): void; shadowRoot: ShadowRoot } | null = null;

beforeEach(() => {
  heard = [];
  vi.resetModules();
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  vi.doMock('../src/audio-host', async () => {
    await arrived;
    return {
      HostAudioController: class {
        constructor() { heard.push('made'); }
        async play(src: string) { heard.push('play ' + src); return { played: true, handle: src }; }
        stopAll() { heard.push('stopAll'); return { stopped: 1 }; }
        setPaused(paused: boolean) { heard.push('paused ' + paused); }
        silence() { heard.push('silence'); }
        dispose() { heard.push('dispose'); }
      },
    };
  });
});
afterEach(() => {
  handle?.dispose();
  handle = null;
  vi.doUnmock('../src/audio-host');
});

async function open(script: string, pages: Record<string, string> = {}) {
  const { mountSoftNContainer } = await import('../src/index');
  handle = await mountSoftNContainer(document.createElement('div'), {
    source: { 'index.html': `<p id="out">open</p><script>${script}</script>`, ...pages },
    isolation: 'inline', permissionMode: 'deny', engineWasm: { lite },
  });
}
const out = () => handle!.shadowRoot.querySelector('#out')?.textContent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

it('are done in the order they were asked, once it is here', async () => {
  await open(`
    softn.audio.play('one.wav', {}, function (res) { document.getElementById('out').textContent = res.handle; });
    softn.audio.stopAll();
    softn.audio.play('two.wav');`);
  await settle();
  expect(heard).toEqual([]);
  expect(out()).toBe('open');
  arrive();
  await vi.waitFor(() => expect(out()).toBe('one.wav'));
  expect(heard).toEqual(['made', 'play one.wav', 'stopAll', 'play two.wav']);
});

it('are not begun for a page that has been left', async () => {
  await open(`softn.audio.play('first.wav'); setTimeout(function () { location.href = 'next.html'; }, 0);`, { 'next.html': '<p id="out">next</p>' });
  await vi.waitFor(() => expect(out()).toBe('next'));
  arrive();
  await settle();
  expect(heard).toEqual(['made']);
});

it('stay silent in an app that was put away meanwhile', async () => {
  await open(`softn.audio.play('one.wav');`);
  handle!.setActive(false);
  arrive();
  await vi.waitFor(() => expect(heard).toContain('play one.wav'));
  expect(heard.slice(0, 2)).toEqual(['made', 'paused true']);
});

it('are never begun for an app that was closed', async () => {
  await open(`softn.audio.play('one.wav');`);
  handle!.dispose();
  arrive();
  await settle();
  expect(heard.filter((what) => what.startsWith('play'))).toEqual([]);
});
