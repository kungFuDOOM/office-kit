import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = [
  'README.md', 'SETUP.md', 'UPDATE.md', 'CHARACTERS.md', '.env.example', 'kit-version.json', 'index.html', 'vercel.json', 'vite.config.ts', 'public/assets/world.json',
  ...['src', 'api', 'scripts', 'tests'].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:ts|mjs|css)$/.test(entry.name))
      .map((entry) => join(entry.parentPath, entry.name).slice(root.length)),
  ),
];

it.each(files)('%s has no long dashes', (file) => {
  expect(readFileSync(join(root, file), 'utf8')).not.toMatch(/[\u2012-\u2015]/);
});
