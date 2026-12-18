import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      'cloudflare:workers': path.resolve(process.cwd(), 'tests/helpers/cloudflare-mock.ts'),
      'astro:content': path.resolve(process.cwd(), 'tests/helpers/astro-content-mock.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
    },
  },
});
