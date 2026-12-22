import { afterEach, expect, it, vi } from 'vitest';

const failure = vi.hoisted(() => ({ cause: null as Error | null }));
vi.mock('../src/webSourceCompiler', () => ({
  get prepareWebSourceFiles() { throw failure.cause; },
}));
import { webArchiveEntries, webPreviewEntries } from '../src/prepareWebSource';

afterEach(() => vi.unstubAllGlobals());

// The preview of a React app opened with no connection read "Failed to fetch dynamically
// imported module" and the address of a file.
it('says to go online once when the compiler was never downloaded', async () => {
  failure.cause = new TypeError('Failed to fetch dynamically imported module: http://softn.test/assets/webSourceCompiler-abc.js');
  vi.stubGlobal('navigator', { onLine: false });
  await expect(webPreviewEntries({ 'main.jsx': 'export default 1;' })).rejects.toThrow(/^Go online once to download what this app needs\.$/);
  await expect(webArchiveEntries({ 'main.jsx': new TextEncoder().encode('export default 1;') })).rejects.toThrow(/^Go online once/);
});

it('asks for a reload when the page is online and its files have moved', async () => {
  failure.cause = new TypeError('error loading dynamically imported module: http://softn.test/assets/webSourceCompiler-abc.js');
  vi.stubGlobal('navigator', { onLine: true });
  await expect(webPreviewEntries({ 'main.jsx': 'export default 1;' })).rejects.toThrow(/reload this page/);
});

it('leaves a mistake in the source as the compiler worded it', async () => {
  failure.cause = new SyntaxError('main.jsx: Unexpected token (3:4)');
  vi.stubGlobal('navigator', { onLine: false });
  await expect(webPreviewEntries({ 'main.jsx': '<' })).rejects.toThrow('main.jsx: Unexpected token (3:4)');
});
