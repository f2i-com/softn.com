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

    const handle = await mountSoftNContainer(host, {
      isolation: 'inline',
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
          function increment() {
            count = count + 1;
          }
          function addNote() {
            db.create("notes", { title: "New field note #" + (count + 1), status: "open" });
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
              <Button id="inc-btn" @click={increment}>Increment</Button>
              <Button id="add-note-btn" @click={addNote}>Add Note</Button>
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
    expect(handle.shadowRoot.querySelector('#app-title')?.textContent).toBe('Fieldnotes Lite');
    expect(handle.shadowRoot.querySelector('#counter-text')?.textContent).toContain('Count: 0');

    // Verify .xdb seed hydration
    const initialNotes = [...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent);
    expect(initialNotes).toContain('Inspect turbine');
    expect(initialNotes).toContain('Calibrate sensor');

    // Click interactive button and verify reactive re-render inside ZIPP WASM
    const incBtn = handle.shadowRoot.querySelector('#inc-btn') as HTMLButtonElement | null;
    expect(incBtn).not.toBeNull();
    incBtn!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(handle.shadowRoot.querySelector('#counter-text')?.textContent).toContain('Count: 1');

    // Mutate XDB collection via logic handler and verify live UI update
    const addBtn = handle.shadowRoot.querySelector('#add-note-btn') as HTMLButtonElement | null;
    expect(addBtn).not.toBeNull();
    addBtn!.click();
    await new Promise((r) => setTimeout(r, 30));
    const updatedNotes = [...handle.shadowRoot.querySelectorAll('.note-item')].map((el) => el.textContent);
    expect(updatedNotes).toContain('New field note #2');

    handle.dispose();
  });
});
