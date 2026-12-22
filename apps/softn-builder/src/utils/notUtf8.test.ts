/**
 * Text the Builder cannot read goes back as it came.
 *
 * Every text file was decoded as UTF-8 with whatever did not fit replaced by "�", and the export
 * wrote that text: an old site saved in Latin-1 lost each of its accented letters by being opened
 * and saved, in files nobody had looked at.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { unzipSync, zipSync } from 'fflate';
import { useFilesStore } from '../stores/filesStore';
import { useProjectStore } from '../stores/projectStore';
import { buildProjectBundle } from './buildProjectBundle';
import { loadBundle } from './bundleLoader';
import { captureSession, commitProjectSnapshot, prepareProjectSnapshot, prepareSessionSnapshot } from './openProject';

/** Text as Latin-1 writes it: "é" is one byte, and no UTF-8. */
const latin1 = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);

const site = {
  'manifest.json': utf8(JSON.stringify({ name: 'Café', version: '1.0.0', engine: 2, main: 'index.html' })),
  'index.html': latin1('<!doctype html><meta charset="iso-8859-1"><script src="main.js"></script><h1>Café</h1>'),
  'about.html': latin1('<h1>À propos</h1>'),
  'main.js': latin1('document.title = "Café";'),
  'styles.css': latin1('/* été */ body { color: red }'),
  'server/notes.txt': latin1('déjà vu'),
  'plain.css': utf8('/* été */'),
};
const app = {
  'manifest.json': utf8(JSON.stringify({ name: 'Notes', version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: ['logic/main.logic'], xdb: [], assets: [] } })),
  'ui/main.ui': latin1('<logic src="../logic/main.logic" />\n<App>\n  <Text>Café</Text>\n</App>\n'),
  'logic/main.logic': latin1('// été\nlet count = 0\n'),
};

async function open(files: Record<string, Uint8Array>): Promise<string[]> {
  const loaded = await loadBundle(zipSync(files));
  commitProjectSnapshot(prepareProjectSnapshot(loaded));
  return loaded.warnings;
}
const exported = async () => unzipSync(await buildProjectBundle());

beforeEach(() => {
  useProjectStore.getState().reset();
  useFilesStore.getState().reset();
});

describe('a bundle with text that is not UTF-8', () => {
  it.each([['a website', site], ['a SoftN app', app]])('goes back byte for byte from %s nobody edited', async (_what, files) => {
    await open(files);
    const out = await exported();
    for (const path of Object.keys(files).filter((one) => one !== 'manifest.json')) {
      expect(Array.from(out[path] ?? []), path).toEqual(Array.from(files[path as keyof typeof files]));
    }
    // And from the copy kept in the browser.
    commitProjectSnapshot(prepareSessionSnapshot(JSON.stringify(captureSession('design'))));
    const again = await exported();
    for (const path of Object.keys(files).filter((one) => one !== 'manifest.json')) {
      expect(Array.from(again[path] ?? []), path).toEqual(Array.from(files[path as keyof typeof files]));
    }
  });

  it('is said of each file that would have been opened, and of no other', async () => {
    const warnings = (await open(site)).filter((warning) => warning.includes('not UTF-8'));
    expect(warnings.map((warning) => warning.split(' ')[0]).sort()).toEqual(['about.html', 'index.html', 'main.js', 'styles.css']);
  });

  it('opens for editing only what it can write back, and the page the app starts with', async () => {
    await open(site);
    const files = useFilesStore.getState();
    expect([...files.uiFiles.values(), ...files.logicFiles.values()].map((file) => file.path).sort()).toEqual(['index.html', 'plain.css']);
    expect([...useProjectStore.getState().source.extraEntries.keys()].sort()).toEqual(['about.html', 'main.js', 'server/notes.txt', 'styles.css']);
  });

  it('writes an edited page as it reads now, and the bytes again once the edit is undone', async () => {
    await open(site);
    const page = [...useFilesStore.getState().uiFiles.values()][0];
    const read = page.originalSource!;
    useFilesStore.getState().updateRawUIFile(page.id, '<h1>Café</h1>');
    expect(new TextDecoder().decode((await exported())['index.html'])).toBe('<h1>Café</h1>');
    useFilesStore.getState().updateRawUIFile(page.id, read);
    expect(Array.from((await exported())['index.html'])).toEqual(Array.from(site['index.html']));
  });
});
