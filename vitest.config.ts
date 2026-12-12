import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@aeroshuttle/shared': path.resolve(__dirname, 'shared/src/index.ts'),
      '@aeroshuttle/server': path.resolve(__dirname, 'server/src/index.ts'),
    },
  },
  test: {
    include: ['shared/src/**/*.test.ts', 'client/src/**/*.test.ts', 'server/src/**/*.test.ts'],
    environment: 'node',
  },
});
