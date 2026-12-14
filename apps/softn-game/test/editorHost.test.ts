import { expect, it } from 'vitest';
import { editorHost } from '../src/editorHost';

it.each([
  ['studio', 'Agent', '1423', '1422'],
  ['builder', 'Builder', '1422', '1423'],
])('limits the %s bridge to its parent origin or its own sibling Vite app', (query, name, port, other) => {
  const url = new URL('http://localhost:1425/game/?' + query + '&origin=https://unrelated.test');
  const hosted = editorHost(url, false)!;
  expect(hosted.name).toBe(name);
  expect(hosted.accepts(url.origin)).toBe(true);
  expect(hosted.accepts('http://localhost:' + port)).toBe(false);
  expect(hosted.accepts('https://unrelated.test')).toBe(false);
  const dev = editorHost(url, true)!;
  expect(dev.accepts(url.origin)).toBe(true);
  expect(dev.accepts('http://localhost:' + port)).toBe(true);
  expect(dev.accepts('http://localhost:' + other)).toBe(false);
  expect(dev.accepts('https://localhost:' + port)).toBe(false);
  expect(dev.accepts('http://127.0.0.1:' + port)).toBe(false);
  expect(dev.accepts('null')).toBe(false);
});

it('recognises only a single editor mode and never accepts opaque origins', () => {
  for (const query of ['', '?example=maple-shrine', '?builder&studio']) {
    expect(editorHost(new URL('https://softn.test/game/' + query), false)).toBeUndefined();
  }
  expect(editorHost(new URL('file:///game/?builder'), false)).toBeUndefined();
});
