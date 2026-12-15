import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Use core's source directly, so tests don't need `core` to be built first.
export default defineConfig({
  test: { exclude: ['dist/**', 'node_modules/**'] },
  resolve: {
    alias: {
      '@pip/sync': fileURLToPath(new URL('../../packages/sync/src/index.ts', import.meta.url)),
      '@pip/pip': fileURLToPath(new URL('../../packages/pip/src/index.ts', import.meta.url)),
      '@pip/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)),
    },
  },
});
