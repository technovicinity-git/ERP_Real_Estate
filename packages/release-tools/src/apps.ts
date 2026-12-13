// What a release ships per app (docs/05 §2.1, 10 §3; P9-01): the compiled entry points bundled
// into one CommonJS file each, the packages kept outside the bundle (native or with their own
// files at run time), and whether the app needs the modules' migrations next to it.

export interface AppSpec {
  /** The workspace folder of the app (its `dist/` is the tsc output that is bundled). */
  dir: string;
  /** Output name → entry file under the app folder. */
  entries: Record<string, string>;
  /** Installed into the image's node_modules instead of bundled. */
  external: string[];
  /** Copy every package's `migrations/` folder next to the bundle. */
  migrations: boolean;
  /** Package files the code reads at run time (copied into the release's node_modules). */
  assets: { pkg: string; files: string[] }[];
}

/** Native packages: installed for the image's platform (Linux) instead of bundled. */
const NATIVE = ['@node-rs/argon2'];

/**
 * Optional packages libraries try to load, left out of the bundle and not installed: native
 * helpers (pure-JS fallbacks are used without them) and features we never call (unzipper's S3
 * reader asks for the AWS SDK; exceljs only uses unzipper's stream parser).
 */
export const OPTIONAL_NATIVE = [
  'pg-native',
  'bufferutil',
  'utf-8-validate',
  'msgpackr-extract',
  'cpu-features',
  '@aws-sdk/client-s3',
];

/** Fonts embedded into printed PDFs (core-print reads them from the font packages). */
const FONTS = [
  { pkg: '@fontsource/inter', files: ['files/*.woff2'] },
  { pkg: '@fontsource/noto-sans-bengali', files: ['files/*.woff2'] },
];

export const APPS: Record<string, AppSpec> = {
  'erp-api': {
    dir: 'apps/erp-api',
    entries: {
      server: 'dist/server.js',
      'db-migrate': 'dist/cli/db-migrate.js',
      'db-seed': 'dist/cli/db-seed.js',
    },
    external: [...NATIVE, ...OPTIONAL_NATIVE, 'playwright', 'playwright-core'],
    migrations: true,
    assets: FONTS,
  },
  'erp-worker': {
    dir: 'apps/erp-worker',
    entries: { worker: 'dist/index.js' },
    // Chromium for PDFs comes with the image (Playwright); the driver stays a package.
    external: [...NATIVE, ...OPTIONAL_NATIVE, 'playwright', 'playwright-core'],
    migrations: false,
    assets: FONTS,
  },
  agent: {
    dir: 'apps/agent',
    entries: { agent: 'dist/main.js' },
    external: [...NATIVE, ...OPTIONAL_NATIVE, 'playwright', 'playwright-core'],
    // Config packages may add custom fields (DDL) and the module migrations run on updates.
    migrations: true,
    assets: [],
  },
  // The server tool (P9-05): one file, no packages outside it — the Dockerfile `installer` target
  // turns it into a Linux single executable (Node SEA).
  installer: {
    dir: 'apps/installer',
    entries: { nexus: 'dist/cli.js' },
    external: [],
    migrations: false,
    assets: [],
  },
};

/**
 * Workspace files that get the strongest obfuscation (docs/05 §2.1): the license checks, the
 * metadata merger and the package verifier. Matched on the path below the repository root.
 */
export const HIGH_PROTECTION = [
  /^packages\/licensing\/dist\//,
  /^packages\/core-metadata\/dist\/merge\.js$/,
  /^packages\/engine\/dist\/metadata-apply\.js$/,
];
