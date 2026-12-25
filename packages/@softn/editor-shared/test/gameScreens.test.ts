import { describe, expect, it } from 'vitest';
import { isScreensFile, makeScreens, ScreenError, screensLine, screensScript, screensStyles, withScreens } from '../src/gameScreens';
import { webArchiveEntries, webPreviewEntries } from '../src/prepareWebSource';

const files: Record<string, string | Uint8Array> = {
  'index.html': '<!doctype html>', 'game.js': 'export {}',
  'ui/main.ui': '<logic src="../logic/main.logic" />\n<style>.menu{color:red}</style>\n<div class="menu"><button onClick={start}>Lives {lives}</button></div>\n',
  'logic/main.logic': "import './rules.logic';\nlet lives = 3;\nfunction start() { lives = lives - 1; }\n",
  'logic/rules.logic': 'const mostLives = 9;\n',
  'art/hero.png': new Uint8Array([137, 80, 78, 71]),
};

describe('the screens of a game', () => {
  it('makes the script and styles again only when their files changed', async () => {
    const made = await makeScreens(files);
    expect(made[screensStyles]).toContain('.menu{color:red}');
    expect(made[screensScript]).toContain('let lives = 3;');
    expect(isScreensFile(screensScript, made) && isScreensFile(screensStyles, made)).toBe(true);
    expect(await withScreens(made)).toBe(made);
    const changed: Record<string, string | Uint8Array> = { ...made, 'logic/main.logic': String(files['logic/main.logic']).replace('3', '5') };
    const again = await withScreens(changed);
    expect(again[screensScript]).toContain('let lives = 5;');
    expect(await withScreens(again)).toBe(again);
  });

  it('leaves a script of your own and apps without one alone', async () => {
    expect(await withScreens(files)).toBe(files);
    const own = { ...files, [screensScript]: 'console.log("mine")' };
    expect(await withScreens(own)).toBe(own);
    expect(isScreensFile(screensScript, own)).toBe(false);
  });

  it('puts a preview and an archive together with the screens as they are now', async () => {
    const encode = (all: Record<string, string | Uint8Array>) => Object.fromEntries(Object.entries(all)
      .map(([name, file]) => [name, typeof file === 'string' ? new TextEncoder().encode(file) : file]));
    const changed = { ...await makeScreens(files), 'ui/main.ui': String(files['ui/main.ui']).replace('Lives', 'Hearts') };
    expect((await webPreviewEntries(changed))[screensScript]).toContain('Hearts');
    const archive = await webArchiveEntries(encode(changed));
    expect(new TextDecoder().decode(archive[screensScript])).toContain('Hearts');
    expect(archive['art/hero.png']).toEqual(files['art/hero.png']);
  });

  it('says where a screen cannot be read', async () => {
    const broken = { ...await makeScreens(files), 'ui/main.ui': '<div>\n  <p>{lives +}</p>\n</div>\n' };
    const error = await withScreens(broken).then(() => undefined, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(ScreenError);
    expect(error).toMatchObject({ file: 'ui/main.ui', line: 2 });
  });

  it('leads from a line of the script to the logic it came from', async () => {
    const made = await makeScreens(files), rows = made[screensScript as keyof typeof made].toString().split('\n');
    const line = rows.findIndex(row => row.startsWith('function start()')) + 1;
    expect(screensLine(made, line)).toEqual({ file: 'logic/main.logic', line: 3 });
    expect(screensLine(made, rows.length + 9)).toBeUndefined();
  });
});
