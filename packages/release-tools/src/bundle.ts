// The release bundle of an app (docs/05 §2.1 steps 1–2, 5; P9-01): the app's tsc output and the
// workspace packages it uses go into ONE minified CommonJS file per entry (bytenode needs CJS),
// tree-shaken, no source maps, no comments. Our own code (apps, packages, modules) is obfuscated
// file by file before bundling — the licence checks, the metadata merger and the package
// verifier with the strongest profile; third-party libraries are only minified (speed). Files
// the code reads at run time are laid out next to the bundle: each package's migrations in
// `migrations/<package>/`, and the print fonts in `node_modules/`.
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { build, type Plugin } from 'esbuild';

import { APPS, type AppSpec, HIGH_PROTECTION, OPTIONAL_NATIVE } from './apps.js';
import { embedKeys, type ReleaseKeys } from './keys.js';
import { obfuscate, type Profile } from './obfuscate.js';

export interface BundleOptions {
  /** The repository root. */
  root: string;
  /** Where the release goes (`<out>/<app>/`). */
  out: string;
  /** `off` for a quick local check; releases use `on`. */
  obfuscation: 'on' | 'off';
  /** Public keys compiled in (release builds); none = the source build's empty sets. */
  keys?: ReleaseKeys | undefined;
}

export interface BundleResult {
  app: string;
  dir: string;
  files: string[];
  /** Workspace files obfuscated, by profile. */
  obfuscated: Record<Profile, number>;
  /** Which key sets went in (`license`, `image`) — only if the app uses them. */
  embedded: string[];
}

const MIGRATIONS_URL = /new URL\(\s*['"]\.\.\/migrations['"]\s*,\s*import\.meta\.url\s*\)/g;
const SHIM_NAME = '__nexusImportMetaUrl';

/** The folder name a package's migrations get in the release (`@nexus/module-sales` → `module-sales`). */
export const migrationsName = (pkg: string) =>
  pkg.replace(/^@nexus\//, '').replace(/[^a-z0-9-]/gi, '-');

/** The package.json above a file (its name and folder). */
function packageOf(file: string): { name: string; dir: string } | null {
  let dir = path.dirname(file);
  for (;;) {
    const pj = path.join(dir, 'package.json');
    if (existsSync(pj)) {
      const name = (JSON.parse(readFileSync(pj, 'utf8')) as { name?: string }).name;
      if (name) return { name, dir };
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Our own files: obfuscated (when on) and their `import.meta.url` / migrations folder rewritten
 * for a CommonJS bundle that lives in the release folder.
 */
function workspacePlugin(
  root: string,
  opts: BundleOptions,
  counts: Record<Profile, number>,
  migrations: Set<string>,
  embedded: Set<string>,
): Plugin {
  const rel = (f: string) => path.relative(root, f).split(path.sep).join('/');
  return {
    name: 'nexus-workspace',
    setup(b) {
      b.onLoad({ filter: /\.(c|m)?js$/ }, (args) => {
        const file = args.path;
        if (file.includes(`${path.sep}node_modules${path.sep}`)) {
          // Libraries: only `import.meta.url` (rare in CJS output) is shimmed.
          const src = readFileSync(file, 'utf8');
          if (!src.includes('import.meta.url')) return undefined;
          return { contents: src.replaceAll('import.meta.url', SHIM_NAME), loader: 'js' };
        }
        const r = rel(file);
        let src = readFileSync(file, 'utf8');
        if (MIGRATIONS_URL.test(src)) {
          const pkg = packageOf(file);
          if (!pkg) throw new Error(`${r}: no package.json above it`);
          const name = migrationsName(pkg.name);
          migrations.add(`${pkg.dir}\u0000${name}`);
          src = src.replace(MIGRATIONS_URL, `new URL('./migrations/${name}/', ${SHIM_NAME})`);
        }
        src = src.replaceAll('import.meta.url', SHIM_NAME);
        if (opts.keys && r.startsWith('packages/licensing/')) {
          const k = embedKeys(src, opts.keys);
          src = k.src;
          for (const e of k.embedded) embedded.add(e);
        }
        if (opts.obfuscation === 'on') {
          const profile: Profile = HIGH_PROTECTION.some((re) => re.test(r)) ? 'high' : 'medium';
          src = obfuscate(src, profile, r);
          counts[profile] += 1;
        }
        return { contents: src, loader: 'js' };
      });
    },
  };
}

/** RUNTIME_VERSION of the engine (what heartbeats report), for the release files. */
function runtimeVersion(root: string): string {
  const src = readFileSync(path.join(root, 'packages', 'engine', 'src', 'version.ts'), 'utf8');
  return /RUNTIME_VERSION\s*=\s*'([^']+)'/.exec(src)?.[1] ?? '0.0.0';
}

/** Bundles one app into `<out>/<app>/`. */
export async function bundleApp(name: string, opts: BundleOptions): Promise<BundleResult> {
  const spec: AppSpec | undefined = APPS[name];
  if (!spec) throw new Error(`Unknown app ${name} (one of ${Object.keys(APPS).join(', ')})`);
  const appDir = path.join(opts.root, spec.dir);
  const outDir = path.join(opts.out, name);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const counts: Record<Profile, number> = { high: 0, medium: 0 };
  const migrations = new Set<string>();
  const embedded = new Set<string>();
  const entryPoints = Object.fromEntries(
    Object.entries(spec.entries).map(([out, file]) => {
      const full = path.join(appDir, file);
      if (!existsSync(full))
        throw new Error(`${name}: ${file} is missing — run \`pnpm build\` first`);
      return [out, full];
    }),
  );
  const shim = path.join(outDir, '.import-meta-shim.js');
  writeFileSync(
    shim,
    `export const ${SHIM_NAME} = require('node:url').pathToFileURL(__filename).href;\n`,
  );
  const result = await build({
    entryPoints,
    outdir: outDir,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    minify: true,
    sourcemap: false,
    legalComments: 'none',
    treeShaking: true,
    external: spec.external,
    inject: [shim],
    logLevel: 'warning',
    plugins: [workspacePlugin(opts.root, opts, counts, migrations, embedded)],
    metafile: true,
  });
  rmSync(shim, { force: true });
  if (result.errors.length) throw new Error(`${name}: esbuild failed`);
  if (spec.migrations)
    for (const entry of migrations) {
      const [dir, mname] = entry.split('\u0000') as [string, string];
      cpSync(path.join(dir, 'migrations'), path.join(outDir, 'migrations', mname), {
        recursive: true,
      });
    }
  // Package files read at run time (fonts): copied with their package.json so require.resolve finds them.
  const req = createRequire(path.join(opts.root, 'packages', 'core-print', 'package.json'));
  for (const asset of spec.assets) {
    const pkgJson = req.resolve(`${asset.pkg}/package.json`);
    const pkgDir = path.dirname(pkgJson);
    const target = path.join(outDir, 'node_modules', ...asset.pkg.split('/'));
    mkdirSync(target, { recursive: true });
    cpSync(pkgJson, path.join(target, 'package.json'));
    for (const pattern of asset.files)
      for (const f of globSync(pattern, { cwd: pkgDir })) {
        mkdirSync(path.dirname(path.join(target, f)), { recursive: true });
        cpSync(path.join(pkgDir, f), path.join(target, f));
      }
  }
  // The external packages the bundle loads, at the workspace's exact versions: the image build
  // installs them for its own platform (`npm install --omit=dev` next to the bundle).
  // Resolved from the file that imports them (pnpm keeps each package's own dependencies).
  const dependencies: Record<string, string> = {
    // The bytecode loader (docs/05 §2.1 step 3).
    bytenode: (
      JSON.parse(
        readFileSync(createRequire(import.meta.url).resolve('bytenode/package.json'), 'utf8'),
      ) as { version: string }
    ).version,
  };
  for (const [input, info] of Object.entries(result.metafile.inputs)) {
    for (const imp of info.imports) {
      if (!imp.external || imp.path.startsWith('node:')) continue;
      const pkg = imp.path.startsWith('@')
        ? imp.path.split('/').slice(0, 2).join('/')
        : imp.path.split('/')[0]!;
      if (!spec.external.includes(pkg) || OPTIONAL_NATIVE.includes(pkg) || dependencies[pkg])
        continue;
      try {
        const from = createRequire(path.resolve(opts.root, input));
        const pj = JSON.parse(readFileSync(from.resolve(`${pkg}/package.json`), 'utf8')) as {
          version: string;
        };
        dependencies[pkg] = pj.version;
      } catch {
        // An optional helper that isn't installed: the library works without it.
      }
    }
  }
  writeFileSync(
    path.join(outDir, 'package.json'),
    `${JSON.stringify({ name: `nexus-${name}`, private: true, dependencies }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(outDir, 'release.json'),
    `${JSON.stringify({ app: name, version: runtimeVersion(opts.root), entries: Object.keys(spec.entries), external: spec.external }, null, 2)}\n`,
  );
  return {
    app: name,
    dir: outDir,
    files: Object.keys(spec.entries).map((e) => `${e}.js`),
    obfuscated: counts,
    embedded: [...embedded].sort(),
  };
}
