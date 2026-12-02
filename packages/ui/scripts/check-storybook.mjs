// Verifies a Storybook build contains the stories we rely on (CI, after build-storybook).
// Usage: node scripts/check-storybook.mjs  (from packages/ui)
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';

const REQUIRED = ['icons-gallery--all-icons', 'icons-gallery--accessibility'];

const index = JSON.parse(readFileSync(new URL('../storybook-static/index.json', import.meta.url)));
const missing = REQUIRED.filter((id) => !(id in index.entries));
if (missing.length > 0) {
  process.stderr.write(`Storybook build is missing stories: ${missing.join(', ')}\n`);
  process.exit(1);
}
process.stdout.write(`Storybook OK: ${Object.keys(index.entries).length} stories\n`);
