/** A sound held where it is and gone on with, by the app's own word: what a game does with its music in a pause. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostAudioController } from '../src/audio-host';
import { mountSoftNContainer } from '../src/index';

const ENGINES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'runtime', 'engines');
const TUNE = 'data:audio/wav;base64,AAAA';

/** An <audio> element that keeps its place, and refuses to begin while the page may not make a sound. */
let made: FakeAudio[], locked = false;
class FakeAudio extends EventTarget {
  src = '';
  volume = 1;
  loop = false;
  paused = true;
  currentTime = 0;
  constructor() { super(); made.push(this); }
  pause() { this.paused = true; }
  play() {
    if (locked) return Promise.reject(Object.assign(new Error('No gesture yet.'), { name: 'NotAllowedError' }));
    this.paused = false;
    return Promise.resolve();
  }
}
beforeEach(() => { made = []; locked = false; vi.stubGlobal('Audio', FakeAudio); });
afterEach(() => { vi.unstubAllGlobals(); });

const touch = () => window.dispatchEvent(new Event('pointerdown'));

it('holds one sound at its place and goes on from there', async () => {
  const audio = new HostAudioController(), tune = (await audio.play(TUNE, { loop: true })).handle!, other = (await audio.play(TUNE)).handle!;
  made[0].currentTime = 12;
  expect(audio.pause(tune)).toEqual({ changed: true });
  expect([made[0].paused, made[0].currentTime, made[1].paused]).toEqual([true, 12, false]);
  expect([audio.pause(tune), audio.resume(other), audio.pause('snd-99'), audio.resume('snd-99')]).toEqual(Array(4).fill({ changed: false }));
  expect(audio.resume(tune)).toEqual({ changed: true });
  expect([made[0].paused, made[0].currentTime]).toEqual([false, 12]);
  audio.pause(tune);
  audio.stop(tune);
  expect(audio.resume(tune)).toEqual({ changed: false });
  expect(made[0].paused).toBe(true);
  audio.dispose();
});

it('keeps it held through a pause of the container, which holds one that the app lets go of meanwhile', async () => {
  const audio = new HostAudioController(), tune = (await audio.play(TUNE, { loop: true })).handle!;
  audio.pause(tune);
  audio.setPaused(true);
  audio.setPaused(false);
  expect(made[0].paused).toBe(true);
  audio.setPaused(true);
  audio.resume(tune);
  expect(made[0].paused).toBe(true);
  audio.setPaused(false);
  expect(made[0].paused).toBe(false);
  // Held after the container had already paused it.
  audio.setPaused(true);
  audio.pause(tune);
  audio.setPaused(false);
  expect(made[0].paused).toBe(true);
  audio.dispose();
});

it('begins a held sound neither at the first gesture nor twice', async () => {
  locked = true;
  const audio = new HostAudioController(), tune = await audio.play(TUNE, { loop: true });
  expect(tune).toMatchObject({ pending: true });
  audio.pause(tune.handle!);
  audio.resume(tune.handle!);
  audio.pause(tune.handle!);
  locked = false;
  touch();
  expect(made[0].paused).toBe(true);
  audio.resume(tune.handle!);
  expect(made[0].paused).toBe(false);
  // Let go of before any gesture, it waits for one as before.
  locked = true;
  const second = await audio.play(TUNE, { loop: true });
  audio.pause(second.handle!);
  audio.resume(second.handle!);
  locked = false;
  expect(made[1].paused).toBe(true);
  touch();
  expect(made[1].paused).toBe(false);
  audio.dispose();
});

it('is softn.audio.pause and softn.audio.resume in an app', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const handle = await mountSoftNContainer(host, {
    isolation: 'inline', permissionMode: 'deny',
    engineWasm: { lite: path.join(ENGINES, 'zipp-javascript-lite.wasm'), javascript: path.join(ENGINES, 'zipp-javascript.wasm') },
    source: { 'index.html': `<!doctype html><html><body><p id="out"></p><script>
      softn.audio.play('${TUNE}', { loop: true }).then(async function (tune) {
        var held = await softn.audio.pause(tune.handle);
        document.getElementById('out').textContent = 'held ' + held.changed;
        addEventListener('keydown', function () { softn.audio.resume(tune.handle); });
      });
    </script></body></html>` },
  });
  await vi.waitFor(() => expect(handle.shadowRoot.querySelector('#out')!.textContent).toBe('held true'));
  expect(made.map(({ paused }) => paused)).toEqual([true]);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
  await vi.waitFor(() => expect(made[0].paused).toBe(false));
  handle.dispose();
  host.remove();
});
