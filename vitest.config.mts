import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    {
      // The same as esbuild's text loader: importing a prompt gives its text.
      name: 'markdown-as-text',
      transform: (code, id) =>
        id.endsWith('.md') ? `export default ${JSON.stringify(code)};` : null,
    },
  ],
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // The first ESLint run in lintRules.test.ts is slow on a cold cache.
    testTimeout: 30_000,
    coverage: {
      // The safety modules must stay at 95% or more.
      include: ['src/core/safety/**'],
      reporter: ['text'],
      thresholds: {
        perFile: true,
        statements: 95,
        branches: 95,
        functions: 95,
        lines: 95,
      },
    },
  },
});
