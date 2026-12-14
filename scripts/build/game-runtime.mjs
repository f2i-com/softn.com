import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const gameSdk = resolve(root, 'packages/@softn/game/src/index.ts');

// Both authoring apps and the player's editable-project importer must produce
// the same guest. Resolve against the repo, independent of the Vite app's cwd.
export function gameRuntimePlugin() {
  const name = 'virtual:game-runtime';
  return {
    name: 'softn-game-runtime',
    resolveId(id) { if (id === name) return '\0' + name; },
    async load(id) {
      if (id !== '\0' + name) return;
      const result = await build({
        absWorkingDir: root,
        entryPoints: ['apps/softn-game/src/guest.ts'], write: false, bundle: true,
        format: 'esm', target: 'es2020', external: ['three'], alias: { '@softn/game': gameSdk },
        define: { __SOFTN_GAME_GUEST__: 'true' }, metafile: true,
      });
      for (const input of Object.keys(result.metafile.inputs)) this.addWatchFile(resolve(root, input));
      return 'export default ' + JSON.stringify(result.outputFiles[0].text);
    },
  };
}
