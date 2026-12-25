import { defineWorkspaceTest } from '../../vitest.base.mjs';
import { gameRuntimePlugin, gameSdk } from '../../scripts/build/game-runtime.mjs';
import { starterVendorsPlugin } from '../../scripts/build/starter-vendors.mjs';
import path from 'node:path';

export default defineWorkspaceTest({
  plugins: [starterVendorsPlugin(), gameRuntimePlugin()],
  resolve: {
    alias: {
      '@softn/game': gameSdk,
      '@softn/core/parser': path.resolve(import.meta.dirname, '../../packages/@softn/core/src/parser/index.ts'),
      '@softn/core/authoring': path.resolve(import.meta.dirname, '../../packages/@softn/core/src/authoring.ts'),
      '@softn/core/web-host': path.resolve(import.meta.dirname, '../../packages/@softn/core/src/web-host.ts'),
      '@softn/core/renderer': path.resolve(import.meta.dirname, '../../packages/@softn/core/src/renderer/index.ts'),
      '@softn/core': path.resolve(import.meta.dirname, '../../packages/@softn/core/src/index.ts'),
    },
  },
  // The tests live beside the sources.
  test: { include: ['src/**/*.test.ts'] },
});
