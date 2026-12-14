import { defineWorkspaceTest } from '../../vitest.base.mjs';
import { gameRuntimePlugin, gameSdk } from '../../scripts/build/game-runtime.mjs';

export default defineWorkspaceTest({
  plugins: [gameRuntimePlugin()],
  resolve: { alias: { '@softn/game': gameSdk } },
});
