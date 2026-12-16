import { describe, expect, it } from 'vitest';
import { LocalBackendTransport } from '@softn/container/backend';
import { ContainerArchive } from '@softn/container/archive';
import { archiveScene, createGameBackend, createProject, gameBackendFiles, validateProject } from '@softn/game';
import { bundleGame } from '../src/bundle';

describe('Game Studio container backend', () => {
  it('leaves standard games alone and keeps the handler out of the guest scene', () => {
    const backend = createGameBackend();
    const project = { ...createProject(), backend };
    expect(gameBackendFiles()).toEqual({ manifest: {}, files: {} });
    expect(archiveScene(project)).toEqual(archiveScene(createProject()));
    expect(project.backend).toBe(backend);
    for (const bad of [null, { ...backend, language: '../ts' }, { ...backend, schema: 'x'.repeat(100001) }, { ...backend, code: 3 }]) {
      expect(() => validateProject({ ...project, backend: bad })).toThrow(/backend/);
    }
    // Clearing an editor must be possible without being able to ship an empty file.
    const draft = validateProject({ ...project, backend: { ...backend, schema: '' } });
    expect(() => gameBackendFiles(draft.backend)).toThrow(/schema/);
  });

  it.each([['js', false], ['ts', false], ['js', true], ['ts', true]] as const)(
    'runs the %s leaderboard on ZIPP and XDB SQLite with agent support %s', async (language, agent) => {
    const backend = createGameBackend(language);
    const archive = await ContainerArchive.open(bundleGame({ ...createProject(), backend, agent }));
    const { manifest } = archive;
    expect(manifest.databases?.[0].persist).toBe(true);
    expect(manifest.raw?.agent).toEqual(agent ? expect.objectContaining({backend:'temporary'}) : undefined);
    expect(archive.resolveFrontendExistingPath('backend/index.' + language)).toBeNull();
    expect(archive.resolveFrontendExistingPath('backend/schema.sql')).toBeNull();
    expect(archive.readText('scene.json')).not.toContain('handleRequest');
    expect(archive.readText('scene.json')).not.toContain('CREATE TABLE');
    expect(archive.exportBackendVfs().textFiles['backend/schema.sql']).toBe(backend.schema);
    const api = new LocalBackendTransport({
      backend: manifest.backend, databases: manifest.databases, ...archive.exportBackendVfs(), runtimeUrl: '/runtime/',
      appId: 'game-test', storagePrefix: 'game-test:', persistStorage: false, isolation: 'inline',
    });
    async function request(body?: string, path = '/api/scores') {
      const response = await api.fetch({ path, method: body === undefined ? 'GET' : 'POST', body });
      const text = new TextDecoder().decode(response.body);
      expect(response.status, text).toBeLessThan(500);
      return { status: response.status, ...JSON.parse(text) };
    }
    try {
      await api.ready;
      expect(await request()).toEqual({ status: 200, scores: [] });
      expect((await request(undefined, '/api/missing')).status).toBe(404);
      expect((await request('{')).status).toBe(400);
      expect((await request('null')).status).toBe(422);
      expect((await request('{"name":"Kai","score":-1}')).status).toBe(422);
      const player = { name: "O'Neil", score: 3 };
      expect((await request(JSON.stringify(player))).scores).toEqual([player]);
      await request(JSON.stringify({ ...player, score: 2 }));
      await request('{"name":"Acton","score":42}');
      expect((await request()).scores).toEqual([{ name: 'Acton', score: 42 }, player]);
      const bytes = await api.exportDatabase('game.db');
      expect(new TextDecoder().decode(bytes?.slice(0, 15))).toBe('SQLite format 3');
    } finally {
      api.dispose();
      archive.dispose();
    }
  }, 30000);
});
