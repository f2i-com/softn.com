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
      const compile = agent => build({
        absWorkingDir: root,
        entryPoints: ['apps/softn-game/src/guest.ts'], write: false, bundle: true,
        format: 'esm', target: 'es2020', external: ['three'], alias: { '@softn/game': gameSdk },
        define: { __SOFTN_GAME_GUEST__: 'true', __SOFTN_GAME_AGENT__: String(agent) }, metafile: true,
        // Every exported game carries this file. Names stay, so an error in a game can still be read.
        minifyWhitespace: true, minifySyntax: true,
      });
      // Leave the manual clock and guest adapter out of ordinary exports.
      // Keep one copy of the shared SDK source in the editor's JS chunk.
      const [normal, agent] = await Promise.all([compile(false), compile(true)]);
      for (const input of Object.keys(agent.metafile.inputs)) this.addWatchFile(resolve(root, input));
      const main = normal.outputFiles[0].text;
      const extra = agent.outputFiles[0].text;
      let shared = 0;
      while (shared < main.length && main[shared] === extra[shared]) shared++;
      // A plain string concatenation gets constant-folded into two copies
      // of the entire SDK by the production minifier.
      return 'const shared = ' + JSON.stringify(main.slice(0, shared)) +
        '; export default [shared,' + JSON.stringify(main.slice(shared)) + '].join("")' +
        '; let agentSDK; export function agentRuntime() { return agentSDK ??= [shared,' +
        JSON.stringify(extra.slice(shared)) + '].join(""); }';
    },
  };
}
