// Export through the actual editor serializer and guest compiler without
// starting an HTTP server or evaluating project scripts on the host.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { gameRuntimePlugin, gameSdk } from '../../../scripts/build/game-runtime.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const [source = resolve(root, 'examples/game-studio/sinder/Sinder.game.json'),
  out = resolve(root, '.cache/agent-check/Sinder.softn')] = process.argv.slice(2);
if (!/\.softn$/i.test(out)) throw new Error('Expected a .softn output file.');
const server = await createServer({
  root: resolve(root, 'apps/softn-game'), configFile: false, envDir: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [gameRuntimePlugin()], resolve: { alias: { '@softn/game': gameSdk } },
});
try {
  const { bundleGame } = await server.ssrLoadModule('/src/bundle.ts');
  const { parseGameProject, projectFromBundle } = await server.ssrLoadModule('/src/restore.ts');
  const project = parseGameProject(await readFile(source));
  if (!project.agent) throw new Error('Enable agent simulation in the Game Studio project first.');
  const bytes = bundleGame(project);
  if (!projectFromBundle(bytes).agent) throw new Error('The export cannot run in an isolated agent session.');
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, bytes);
  console.log(out, bytes.length, 'bytes, SHA-256', createHash('sha256').update(bytes).digest('hex'));
} finally {
  await server.close();
}
