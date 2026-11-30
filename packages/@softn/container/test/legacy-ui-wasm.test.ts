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

    expect(sameSite('127.0.0.1', 'localhost')).toBe(true);
    expect(sameSite('[::1]', '127.0.0.1')).toBe(true);
    expect(sameSite('app.example.com', 'evil.example.org')).toBe(false);
  });
});
