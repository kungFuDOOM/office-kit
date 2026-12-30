import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Set VITE_BASE to serve the game from a sub folder.
  base: process.env.VITE_BASE ?? '/',
  build: {
    target: 'es2022',
    // Art lives in public/assets, so keep the generated bundle in its own folder.
    assetsDir: 'build',
  },
  test: {
    // Tests run against a sample team, so changing office.config.json never breaks them.
    alias: [{
      find: /^(\.\.\/)+office\.config\.json$/,
      replacement: fileURLToPath(new URL('./tests/fixtures/office.config.json', import.meta.url)),
    }],
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
