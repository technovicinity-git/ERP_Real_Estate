// `pnpm --filter @nexus/icons icons:import` — copies the Tabler artwork named in
// icons.manifest.json into svg/<our-name>.svg. Run only when adding or changing icons;
// svg/ is the committed source of truth (docs/11 §3.5). Hand-drawn files in svg/ that
// are not in the manifest are never touched.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { readManifest, SVG_DIR } from './manifest.ts';

const require = createRequire(import.meta.url);
const tablerDir = path.dirname(require.resolve('@tabler/icons/package.json'));
const tablerVersion = (
  JSON.parse(readFileSync(path.join(tablerDir, 'package.json'), 'utf8')) as { version: string }
).version;
const outlineDir = path.join(tablerDir, 'icons', 'outline');

const manifest = readManifest();
const missing = Object.entries(manifest).filter(
  ([, tabler]) => !existsSync(path.join(outlineDir, `${tabler}.svg`)),
);
if (missing.length > 0) {
  for (const [name, tabler] of missing) {
    process.stderr.write(`Unknown Tabler icon "${tabler}" (for "${name}")\n`);
  }
  process.exit(1);
}

mkdirSync(SVG_DIR, { recursive: true });
for (const [name, tabler] of Object.entries(manifest)) {
  copyFileSync(path.join(outlineDir, `${tabler}.svg`), path.join(SVG_DIR, `${name}.svg`));
}

// The MIT licence requires keeping the copyright notice with copied artwork.
const licence = readFileSync(path.join(tablerDir, 'LICENSE'), 'utf8');
writeFileSync(
  path.join(SVG_DIR, 'LICENSE-tabler.txt'),
  `Icons in this folder are derived from Tabler Icons v${tablerVersion} (https://tabler.io/icons).\n\n${licence}`,
);

process.stdout.write(
  `Imported ${Object.keys(manifest).length} icons from Tabler v${tablerVersion}\n`,
);
