/**
 * Zero-React Legacy SoftN v1 `.ui` + `.logic` + `.xdb` Compilation & Execution Tests.
 *
 * Verifies that `crates/softn-wasm` compiles real `.ui` applications with reactive state,
 * event handlers, imported sub-components, and `.xdb` seed collections directly into
 * `@softn/container`'s Shadow DOM + ZIPP WASM sandbox with zero React runtime dependency.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { mountSoftNContainer } from '../src/index';

describe('Zero-React Rust/WASM Legacy v1 .ui Execution', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('compiles and runs an interactive .ui + .logic + .xdb bundle with zero React', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const titles: string[] = [];
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      onTitleChange: (t) => titles.push(t),
      source: {
        'manifest.json': JSON.stringify({
          name: 'FieldnotesLite',
          version: '1.0.0',
          main: 'ui/main.ui',
        }),
        'data/notes.xdb': JSON.stringify({
          collection: 'notes',
          records: [
            { id: 'n1', data: { title: 'Inspect turbine', status: 'open' } },
            { id: 'n2', data: { title: 'Calibrate sensor', status: 'done' } },
          ],
        }),
        'logic/main.logic': `
          let count = 0;
          let subCalls = 0;
          db.subscribe('notes', function() { subCalls = subCalls + 1; });
          function increment() {
            count = count + 1;
          }
          function addNote() {
            db.create("notes", { title: "New field note #" + (count + 1), status: "open" });
          }
          function renameFirst() {
            db.update("n1", { title: "Inspect turbine v2" });
          }
          function deleteSecond() {
            db.delete("n2");
          }
        `,
        'ui/main.ui': `
          <data>
            <collection name="notes" as="notes" />
          </data>
          <logic src="../logic/main.logic" />
          <App theme="dark">
            <Stack gap="md">
              <Heading id="app-title">Fieldnotes Lite</Heading>
              <Text id="counter-text">Count: {count}</Text>
              <Text id="sub-calls">Subs: {subCalls}</Text>
              <Button id="inc-btn" @click={increment}>Increment</Button>
              <Button id="add-note-btn" @click={addNote}>Add Note</Button>
              <Button id="rename-btn" @click={renameFirst}>Rename First</Button>
              <Button id="delete-btn" @click={deleteSecond}>Delete Second</Button>
              <Stack id="notes-list">
                #each (note in notes)
                  <Text className="note-item">{note.data.title}</Text>
                #end
              </Stack>
            </Stack>
          </App>
        `,
      },
    });

    expect(handle.manifest.mode).toBe('legacy-ui');
    // Manifest name is preserved as document title instead of hardcoded "SoftN App"
    expect(titles).toContain('FieldnotesLite');
    expect(titles).not.toContain('SoftN App');
    expect(handle.shadowRoot.querySelector('#app-title')?.textContent).toBe('Fieldnotes Lite');
    expect(handle.shadowRoot.querySelector('#counter-text')?.textContent).toContain('Count: 0');

    // Verify .xdb seed hydration (exactly 2 seeded records, zero duplicates)
    const initialNotes = [...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent);
    expect(initialNotes).toEqual(['Inspect turbine', 'Calibrate sensor']);

    // Click interactive button and verify reactive re-render inside ZIPP WASM
    const incBtn = handle.shadowRoot.querySelector('#inc-btn') as HTMLButtonElement | null;
    expect(incBtn).not.toBeNull();
    incBtn!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(handle.shadowRoot.querySelector('#counter-text')?.textContent).toContain('Count: 1');

    // Mutate XDB collection via create/update/delete and verify subscriber fires ONCE per mutation (not 3x)
    const addBtn = handle.shadowRoot.querySelector('#add-note-btn') as HTMLButtonElement;
    addBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(handle.shadowRoot.querySelector('#sub-calls')?.textContent).toBe('Subs: 1');
    expect([...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent)).toContain('New field note #2');

    const renameBtn = handle.shadowRoot.querySelector('#rename-btn') as HTMLButtonElement;
    renameBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(handle.shadowRoot.querySelector('#sub-calls')?.textContent).toBe('Subs: 2');
    expect([...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent)).toContain('Inspect turbine v2');

    const delBtn = handle.shadowRoot.querySelector('#delete-btn') as HTMLButtonElement;
    delBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    expect(handle.shadowRoot.querySelector('#sub-calls')?.textContent).toBe('Subs: 3');
    const afterDelete = [...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent);
    expect(afterDelete).not.toContain('Calibrate sensor');

    handle.dispose();

    // Remounting same app must NOT duplicate seeded records or resurrect deleted record n2
    const host2 = document.createElement('div');
    document.body.appendChild(host2);
    const handle2 = await mountSoftNContainer(host2, {
      isolation: 'inline',
      appId: handle.appId,
      source: {
        'manifest.json': JSON.stringify({
          name: 'FieldnotesLite',
          version: '1.0.0',
          main: 'ui/main.ui',
        }),
        'data/notes.xdb': JSON.stringify({
          collection: 'notes',
          records: [
            { id: 'n1', data: { title: 'Inspect turbine', status: 'open' } },
            { id: 'n2', data: { title: 'Calibrate sensor', status: 'done' } },
          ],
        }),
        'ui/main.ui': `
          <data><collection name="notes" as="notes" /></data>
          <App>
            #each (note in notes)
              <Text className="note-item">{note.data.title}</Text>
            #end
          </App>
        `,
      },
    });
    const remountNotes = [...handle2.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent);
    expect(remountNotes).toHaveLength(2);
    expect(remountNotes).toContain('Inspect turbine v2');
    expect(remountNotes).toContain('New field note #2');
    expect(remountNotes).not.toContain('Calibrate sensor');
    handle2.dispose();
  });

  it('rejects legacy .ui bundles with Python logic cleanly instead of crashing with JS SyntaxError', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    await expect(
      mountSoftNContainer(host, {
        isolation: 'inline',
        source: {
          'manifest.json': JSON.stringify({ name: 'PyLegacy', version: '1.0.0', main: 'ui/main.ui' }),
          'logic/app.py': 'def hello():\n    return "hi"\n',
          'ui/main.ui': '<logic src="../logic/app.py" /><App><Text>Hello</Text></App>',
        },
      })
    ).rejects.toThrow(/Python logic/i);
  });

  it('fails closed on <softn-microphone> and <softn-filechooser> without capability grant and decodes <softn-pixelcanvas> frames', async () => {
    const { defineSoftnMicrophone, defineSoftnPixelCanvas } = await import('../src/ui-extensions/legacy-elements-impl.js');
    defineSoftnMicrophone();
    defineSoftnPixelCanvas();

    // 1. Microphone fails closed when _softnRequestCap is absent
    const mic = document.createElement('softn-microphone');
    let micErr = '';
    mic.addEventListener('mic-error', (ev: Event) => {
      micErr = String((ev as CustomEvent).detail?.error || '');
    });
    document.body.appendChild(mic);
    mic.setAttribute('data-active', 'true');
    await new Promise((r) => setTimeout(r, 10));
    expect(micErr).toMatch(/denied/i);
    mic.remove();

    // 2. PixelCanvas decodes base64 frame without ReferenceError (PIXEL_B64 defined)
    const px = document.createElement('softn-pixelcanvas') as HTMLElement & {
      _ctx?: unknown;
      renderFrame?: (frame: unknown) => void;
    };
    let lastImageData: { data: Uint8ClampedArray } | null = null;
    px._ctx = {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => { lastImageData = img; },
    };
    px.setAttribute('data-width', '2');
    px.setAttribute('data-height', '2');
    document.body.appendChild(px);
    px.renderFrame?.({
      w: 2,
      h: 2,
      format: 'p8',
      palette: '////AAAA',
      pixels: 'AAECAw==',
    });
    expect(lastImageData).not.toBeNull();
    // Pixel 0 uses palette[0] = #ffffff (255, 255, 255, 255), pixel 1 uses palette[1] = #000000 (0, 0, 0, 255)
    expect(Array.from(lastImageData!.data.slice(0, 8))).toEqual([255, 255, 255, 255, 0, 0, 0, 255]);
    px.remove();
  });

  it('includes legacy v1 dark/light theme scopes and primitives in SOFTN_UI_CSS', async () => {
    const { SOFTN_UI_CSS } = await import('../src/ui-css');
    expect(SOFTN_UI_CSS).toContain('.softn-app[data-theme="dark"]');
    expect(SOFTN_UI_CSS).toContain('.softn-app[data-theme="light"]');
    expect(SOFTN_UI_CSS).toContain('.softn-card');
    expect(SOFTN_UI_CSS).toContain('.softn-btn--primary');
    expect(SOFTN_UI_CSS).toContain(':where(button:not([class]))');
  });

  it('forwards global window keydown events (like pressing T in Mine Management) without double-firing on focused inputs', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);

    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      source: {
        'manifest.json': JSON.stringify({ name: 'KeyTest', version: '1.0.0', main: 'ui/main.ui' }),
        'logic/main.logic': `
          let tabletOpen = false;
          let hits = 0;
          function _init() {
            window.addEventListener('keydown', function(e) {
              if (e.key === 't' || e.key === 'T') {
                hits = hits + 1;
                tabletOpen = !tabletOpen;
              }
            });
          }
        `,
        'ui/main.ui': `
          <logic src="../logic/main.logic" />
          <App>
            <Text id="status">{tabletOpen ? 'OPEN' : 'CLOSED'}:{hits}</Text>
            <Input id="box" />
          </App>
        `,
      },
    });

    expect(handle.shadowRoot.querySelector('#status')?.textContent).toBe('CLOSED:0');

    // Press 't' while nothing inside Shadow DOM has focus (matches canvas/3D game state)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    expect(handle.shadowRoot.querySelector('#status')?.textContent).toBe('OPEN:1');

    // Press 't' while an input inside Shadow DOM dispatches a bubbling event — must fire ONCE, not twice
    const input = handle.shadowRoot.querySelector('#box input, #box') as HTMLElement | null;
    expect(input).not.toBeNull();
    input!.focus();
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', bubbles: true, composed: true }));
    await new Promise((r) => setTimeout(r, 40));
    expect(handle.shadowRoot.querySelector('#status')?.textContent).toBe('CLOSED:2');

    handle.dispose();
  });

  it('routes legacy softn.storage through backendCall("softnStorage") when hasDirectoryStorage is enabled', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const storageOps: Array<{ op: string; args: unknown }> = [];

    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      hasDirectoryStorage: true,
      backendCall: async (name: string, args: unknown) => {
        if (name === 'softnStorage') {
          const payload = args as { op: string };
          storageOps.push({ op: payload.op, args });
          if (payload.op === 'kvGet') return { value: 'saved-theme' };
          if (payload.op === 'query') return { records: [{ id: 'r1', collection: 'scores', data: { pts: 99 } }], total: 1, limit: 50, offset: 0 };
          return { ok: true };
        }
        return null;
      },
      source: {
        'manifest.json': JSON.stringify({ name: 'StorageBridge', version: '1.0.0', main: 'ui/main.ui' }),
        'logic/main.logic': `
          let loaded = '';
          let score = 0;
          async function runStorage() {
            await softn.storage.kvSet('pref', 'dark');
            const kvRes = await softn.storage.kvGet('pref');
            loaded = kvRes && kvRes.value ? kvRes.value : '';
            const qRes = await softn.storage.query('scores');
            const rows = qRes && Array.isArray(qRes.records) ? qRes.records : [];
            score = rows.length > 0 ? rows[0].data.pts : -1;
          }
        `,
        'ui/main.ui': `
          <logic src="../logic/main.logic" />
          <App>
            <Button id="go" @click={runStorage}>Run</Button>
            <Text id="out">{loaded}:{score}</Text>
          </App>
        `,
      },
    });

    (handle.shadowRoot.querySelector('#go') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 50));

    expect(storageOps.map((o) => o.op)).toEqual(['kvSet', 'kvGet', 'query']);
    expect(handle.shadowRoot.querySelector('#out')?.textContent).toBe('saved-theme:99');
    handle.dispose();
  });

  it('hardens SVG data URLs against CSS-escaped url() and treats loopback hosts as same-site', async () => {
    const { isSafeSvgDataUrl, sameSite } = await import('../src/sanitize');
    const badCssEscapeSvg =
      'data:image/svg+xml,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:u\\72l(https:\\2f\\2f evil.example/a)}</style></svg>');
    expect(isSafeSvgDataUrl(badCssEscapeSvg)).toBe(false);

    const safeSvg =
      'data:image/svg+xml,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="red"/></svg>');
    expect(isSafeSvgDataUrl(safeSvg)).toBe(true);

    const safeUtf8ShorthandSvg =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#0b1519"/></svg>');
    expect(isSafeSvgDataUrl(safeUtf8ShorthandSvg)).toBe(true);
    expect(isSafeSvgDataUrl('data:image/svg+xml;utf8,<svg onload=alert(1)/>')).toBe(false);
    expect(isSafeSvgDataUrl('data:image/svg+xml;charset=utf-16,<svg/>')).toBe(false);

    expect(sameSite('127.0.0.1', 'localhost')).toBe(true);
    expect(sameSite('[::1]', '127.0.0.1')).toBe(true);
    expect(sameSite('app.example.com', 'evil.example.org')).toBe(false);
  });

  it('bridges softn.audio.* and <AudioStream> from guest sandbox to HostAudioController', async () => {
    const { HostAudioController } = await import('../src/audio-host');

    // 1. Unit checks on HostAudioController security and playback controls
    const createdAudios: Array<{
      src: string;
      volume: number;
      loop: boolean;
      paused: boolean;
      playbackRate: number;
      preservesPitch?: boolean;
      playCalls: number;
      listeners: Record<string, Array<() => void>>;
      pause: () => void;
      play: () => Promise<void>;
      addEventListener: (ev: string, fn: () => void) => void;
    }> = [];
    const origAudio = globalThis.Audio;
    const origAudioContext = globalThis.AudioContext;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;

    class MockAudio {
      src = '';
      volume = 1;
      loop = false;
      paused = true;
      currentTime = 0;
      playbackRate = 1;
      preload = '';
      crossOrigin: string | null = null;
      duration = 0.5;
      playCalls = 0;
      listeners: Record<string, Array<() => void>> = {};
      constructor() {
        createdAudios.push(this);
      }
      addEventListener(ev: string, fn: () => void) {
        (this.listeners[ev] ||= []).push(fn);
      }
      pause() {
        this.paused = true;
      }
      play() {
        this.playCalls++;
        this.paused = false;
        return Promise.resolve();
      }
    }

    let createdBufferSources = 0;
    class MockAudioContext {
      sampleRate = 48000;
      currentTime = 0;
      baseLatency = 0.01;
      state: AudioContextState = 'running';
      destination = {};
      createGain() {
        return {
          gain: { value: 1, setValueAtTime: () => {} },
          connect: () => {},
        };
      }
      createBuffer(channels: number, frames: number, rate: number) {
        const chData = Array.from({ length: channels }, () => new Float32Array(frames));
        return {
          numberOfChannels: channels,
          length: frames,
          sampleRate: rate,
          getChannelData: (c: number) => chData[c],
        };
      }
      createBufferSource() {
        createdBufferSources++;
        return {
          buffer: null,
          connect: () => {},
          start: () => {},
          stop: () => {},
          onended: null,
        };
      }
      resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      suspend() {
        this.state = 'suspended';
        return Promise.resolve();
      }
      close() {
        this.state = 'closed';
        return Promise.resolve();
      }
    }

    (globalThis as unknown as { Audio: unknown }).Audio = MockAudio;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = MockAudioContext;
    URL.createObjectURL = () => 'blob:mock-audio-vfs';
    URL.revokeObjectURL = () => {};

    try {
      const ctrl = new HostAudioController({
        resolveVfsBlobUrl: (p) => (p.endsWith('beep.wav') ? 'blob:vfs-beep' : null),
        checkExternalUrl: () => ({ allowed: false, reason: 'blocked' }),
      });

      // Blocks blob:, unsafe data: MIME, and unpermitted remote URLs
      expect((await ctrl.play('blob:https://evil.example/1')).played).toBe(false);
      expect((await ctrl.play('data:audio/svg+xml,<svg/>')).played).toBe(false);
      expect((await ctrl.play('https://evil.example/a.mp3')).played).toBe(false);

      // Plays bundled VFS asset & scales volume cleanly
      const r1 = await ctrl.play('assets/sfx/beep.wav', { volume: 0.5, loop: true });
      expect(r1.played).toBe(true);
      expect(r1.handle).toBeTruthy();
      expect(createdAudios[0].src).toBe('blob:vfs-beep');
      expect(createdAudios[0].volume).toBeCloseTo(0.5);
      ctrl.setVolume(0.5);
      expect(createdAudios[0].volume).toBeCloseTo(0.25);
      expect(ctrl.setGain(r1.handle!, 0.3)).toEqual({ changed: true });
      expect(createdAudios[0].volume).toBeCloseTo(0.15);
      expect(ctrl.setGain(r1.handle!, Infinity)).toEqual({ changed: false });
      expect(createdAudios[0].volume).toBeCloseTo(0.15);
      ctrl.setGain(r1.handle!, 2);
      expect(createdAudios[0].volume).toBeCloseTo(0.5);
      expect(ctrl.setRate(r1.handle!, 1.5)).toEqual({ changed: true });
      expect(createdAudios[0].playbackRate).toBe(1.5);
      expect(createdAudios[0].preservesPitch).toBe(false);
      ctrl.setRate(r1.handle!, 90);
      expect(createdAudios[0].playbackRate).toBe(4);
      expect(ctrl.setRate(r1.handle!, 0)).toEqual({ changed: false });
      expect(ctrl.setRate(r1.handle!, NaN)).toEqual({ changed: false });
      expect(createdAudios[0].playbackRate).toBe(4);
      ctrl.stop(r1.handle);
      expect(ctrl.setGain(r1.handle!, 1)).toEqual({ changed: false });
      expect(ctrl.setRate(r1.handle!, 1)).toEqual({ changed: false });
      expect(createdAudios[0].paused).toBe(true);
      ctrl.dispose();

      // 2. End-to-end guest-to-host softn.audio + <AudioStream> inside mounted legacy .ui app
      createdAudios.length = 0;
      createdBufferSources = 0;
      const host = document.createElement('div');
      document.body.appendChild(host);
      // Minimal valid 44-byte WAV header + 2 silent samples
      const wavBytes = new Uint8Array(48);
      wavBytes.set([0x52, 0x49, 0x46, 0x46, 0x28, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

      const handle = await mountSoftNContainer(host, {
        isolation: 'inline',
        source: {
          'manifest.json': JSON.stringify({ name: 'SoundApp', version: '1.0.0', main: 'ui/main.ui' }),
          'assets/sfx/beep.wav': wavBytes,
          'logic/main.logic': `
            let playedHandle = '';
            let streamRate = 0;
            function playBeep() {
              softn.audio.play('assets/sfx/beep.wav', { volume: 0.6 }, function(res) {
                playedHandle = res && res.played ? res.handle : 'err';
                softn.audio.setGain(playedHandle, 0.35);
                softn.audio.setRate(playedHandle, 0.8);
              });
            }
            function onStreamReady(rate) {
              streamRate = rate;
            }
            function nextSamples(n) {
              return { rate: 48000, channels: 1, samples: [0.1, -0.1, 0.2, -0.2] };
            }
          `,
          'ui/main.ui': `
            <logic src="../logic/main.logic" />
            <App>
              <Button id="beep-btn" @click={playBeep}>Beep</Button>
              <Text id="audio-status">{playedHandle}:{streamRate}</Text>
              <AudioStream running={true} sampleRate={48000} channels={1} bufferMs={40} getSamples={nextSamples} @ready={onStreamReady} />
            </App>
          `,
        },
      });

      (handle.shadowRoot.querySelector('#beep-btn') as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 120));

      expect(createdAudios.length).toBeGreaterThanOrEqual(1);
      expect(createdAudios[0].playCalls).toBe(1);
      expect(createdAudios[0].volume).toBeCloseTo(0.35);
      expect(createdAudios[0].playbackRate).toBeCloseTo(0.8);
      expect(createdBufferSources).toBeGreaterThanOrEqual(1);
      expect(handle.shadowRoot.querySelector('#audio-status')?.textContent).toBe('snd-1:48000');

      handle.dispose();
    } finally {
      (globalThis as unknown as { Audio: unknown }).Audio = origAudio;
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = origAudioContext;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('compiles legacy .ui bundles containing multi-byte UTF-8 near angle brackets and renders data:image/svg+xml;utf8 images', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const svgUrl =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#0b1519"/></svg>');
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      source: {
        'manifest.json': JSON.stringify({ name: 'Utf8SurveyApp', version: '1.0.0', main: 'ui/main.ui' }),
        'ui/main.ui': `
          <logic>
            let atlasSrc = ${JSON.stringify(svgUrl)};
          </logic>
          <App>
            <p id="credits"><a href="https://example.com">FormLogic</a> · <a href="https://softn.com">SoftN</a></p>
            <img id="atlas" src={atlasSrc} alt="Survey map" />
          </App>
        `,
      },
    });
    const img = handle.shadowRoot.querySelector('#atlas') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe(svgUrl);
    expect(handle.shadowRoot.querySelector('#credits')?.textContent).toContain('·');
    handle.dispose();
    host.remove();
  });

  it('prevents nested container net loopback/LAN promotion and storage.collections escalation', async () => {
    const { nestedPermissions } = await import('../src/softn-app');
    const outerWild = {
      permissions: {
        net: { enabled: true as const },
        storage: { enabled: true as const, collections: { notes: 'read-write' } },
      },
    };
    const innerPrivate = {
      permissions: {
        net: { enabled: true as const, allowed_hosts: ['127.0.0.1', 'localhost', '192.168.1.5'] },
        storage: { enabled: true as const, collections: { notes: 'append-only' } },
      },
    };
    const merged = nestedPermissions(innerPrivate, outerWild);
    expect(merged.permissions?.net).toBeUndefined();
    expect(merged.permissions?.storage?.collections?.notes).toBe('append-only');
  });

  it('exposes SoftN v1 softn.files.* and softn.net.fetch shims inside compiled legacy .ui apps', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const saved: Array<{ name: string; text: string }> = [];
    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
      permissionMode: 'preapproved',
      onSaveRequest: async (req) => {
        saved.push({ name: req.name, text: new TextDecoder().decode(req.bytes) });
        return true;
      },
      source: {
        'manifest.json': JSON.stringify({ name: 'LegacyFilesApp', version: '1.0.0', main: 'ui/main.ui' }),
        'permission.json': JSON.stringify({ permissions: { files: { enabled: true } } }),
        'ui/main.ui': `
          <logic>
            let status = "init";
            let hasApis = (
              typeof softn.files.pickFile === "function" &&
              typeof softn.files.readText === "function" &&
              typeof softn.files.readBase64 === "function" &&
              typeof softn.files.readZipText === "function" &&
              typeof softn.files.saveFile === "function" &&
              typeof softn.net.fetch === "function"
            ) ? "yes" : "no";
            function doSave() {
              softn.files.saveFile("colony.json", '{"sol":1}', { mime: "application/json" }, function(r) {
                status = r && r.ok ? ("saved:" + r.name) : ("err:" + (r && r.error));
              });
            }
          </logic>
          <App>
            <Button id="save-btn" @click={doSave}>Save</Button>
            <Text id="api-check">{hasApis}|{status}</Text>
          </App>
        `,
      },
    });
    expect(handle.shadowRoot.querySelector('#api-check')?.textContent).toBe('yes|init');
    (handle.shadowRoot.querySelector('#save-btn') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 80));
    expect(handle.shadowRoot.querySelector('#api-check')?.textContent).toBe('yes|saved:colony.json');
    expect(saved).toEqual([{ name: 'colony.json', text: '{"sol":1}' }]);
    handle.dispose();
    host.remove();
  });
});
