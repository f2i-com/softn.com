// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { openBundleArchive } from '@softn/bundle-format';
import { containerRuntimeNeeds } from '@softn/container/runtime-needs';
import { createGameBackend, createProject } from '@softn/game';
import { readLocalBundle } from '../src/lib/localBundle';

function open(text: string) {
  const bytes = new TextEncoder().encode(text);
  return readLocalBundle({
    name: 'Island.game.json',
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer,
  } as File);
}

describe('local Game Studio project playback', () => {
  it('keeps hooks and private backend code inert and produces the same archive on reopen', async () => {
    const backend = createGameBackend();
    const code = 'throw new Error("Game scripts must not run on the host");';
    const source = JSON.stringify({ ...createProject('Island'), code, backend });
    const first = await open(source);
    const second = await open(source);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
    const archive = openBundleArchive(first);
    const read = (name: string) => new TextDecoder().decode(archive.read(name));
    expect(JSON.parse(read('manifest.json'))).toMatchObject({
      engine: 2, main: 'index.html', backend: { entry: 'backend/index.js', mode: 'api' },
      databases: [{ file: 'game.db', persist: true }],
    });
    expect(read('game.js')).toBe(code);
    expect(read('backend/index.js')).toBe(backend.code);
    expect(read('backend/schema.sql')).toBe(backend.schema);
    expect(JSON.parse(read('scene.json'))).not.toHaveProperty('backend');
    expect(await containerRuntimeNeeds(first)).toMatchObject({
      three: true, sqlite: true, backendTier: 'javascript', workerFeatures: expect.arrayContaining(['webgpu']),
    });
  });

  it('refuses malformed, unsupported and invalid projects before opening a tab', async () => {
    await expect(open('{')).rejects.toThrow('valid JSON');
    await expect(open('{"version":3}')).rejects.toThrow('Game Studio');
    await expect(open(JSON.stringify({ ...createProject('Bench'), backend: { language: 'html' } }))).rejects.toThrow('backend');
  });
});
