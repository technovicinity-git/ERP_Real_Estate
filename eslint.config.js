// Shared ESLint flat config for the whole monorepo (docs/11-CODING-STANDARDS.md §1).
// ESLint 10 looks up the config from each linted file's directory, so `eslint .`
// inside any workspace package resolves to this file.
import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

/** Zustand stores live only in @nexus/stores, so every store is reviewed in one place
 *  and none can cache server data (docs/11 §3.4). */
const ZUSTAND_ONLY_IN_STORES = {
  paths: [{ name: 'zustand', message: 'Use a store from @nexus/stores (docs/11 §3.4).' }],
  patterns: [{ group: ['zustand/*'], message: 'Use a store from @nexus/stores (docs/11 §3.4).' }],
};

/** Next.js apps (App Router). */
const NEXT_APPS = ['apps/erp-web', 'apps/control-web'];

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/.turbo/**',
    '**/coverage/**',
    '**/.next/**',
    '**/next-env.d.ts',
    '**/test-results/**',
    '**/playwright-report/**',
    '**/storybook-static/**',
    // Deliberately bad code used by test/workspace.test.ts to prove rules fire.
    'test/fixtures/**',
  ]),

  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['test/fixtures/*.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'lucide-react',
              message: 'Use icons from @nexus/icons (AGENTS.md §2, docs/11 §3.5).',
            },
            ...ZUSTAND_ONLY_IN_STORES.paths,
          ],
          patterns: [
            {
              group: ['lucide-react/*'],
              message: 'Use icons from @nexus/icons (AGENTS.md §2, docs/11 §3.5).',
            },
            ...ZUSTAND_ONLY_IN_STORES.patterns,
          ],
        },
      ],
    },
  },

  // React: hooks rules and accessibility lint for every component (docs/14 §8).
  {
    files: ['**/*.tsx'],
    extends: [reactHooks.configs.flat['recommended-latest'], jsxA11y.flatConfigs.recommended],
  },

  // packages/ui is presentational (docs/11 §3.6): no API calls, no data fetching, no router.
  // Data and labels come in as props; links via `linkComponent`.
  {
    files: ['packages/ui/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lucide-react', message: 'Use icons from @nexus/icons (AGENTS.md §2).' },
            {
              name: '@nexus/api-client',
              message: 'packages/ui makes no API calls (docs/11 §3.6).',
            },
            { name: '@tanstack/react-query', message: 'packages/ui makes no API calls.' },
            { name: 'axios', message: 'packages/ui makes no API calls.' },
            {
              name: 'next',
              message: 'packages/ui is framework-agnostic; take a linkComponent prop.',
            },
            ...ZUSTAND_ONLY_IN_STORES.paths,
          ],
          patterns: [
            { group: ['lucide-react/*'], message: 'Use icons from @nexus/icons.' },
            {
              group: ['next/*', '@nexus/api-client/*', '@tanstack/*'],
              message: 'Not in packages/ui (docs/11 §3.6).',
            },
            ...ZUSTAND_ONLY_IN_STORES.patterns,
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: 'packages/ui makes no API calls (docs/11 §3.6); pass data in as props.',
        })),
      ],
    },
  },

  // packages/stores holds client state only (docs/11 §3.4): no server data, so no API
  // client, no fetching and no TanStack Query in its source. Zustand is allowed here.
  {
    files: ['packages/stores/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lucide-react', message: 'Use icons from @nexus/icons (AGENTS.md §2).' },
            { name: 'axios', message: 'Stores never fetch: server data lives in TanStack Query.' },
          ],
          patterns: [
            { group: ['lucide-react/*'], message: 'Use icons from @nexus/icons.' },
            { group: ['next', 'next/*'], message: 'Stores are framework-agnostic.' },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/stores/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'lucide-react', message: 'Use icons from @nexus/icons (AGENTS.md §2).' },
            { name: 'axios', message: 'Stores never fetch: server data lives in TanStack Query.' },
            {
              name: '@nexus/api-client',
              message: 'No server data in stores (docs/11 §3.4); use a TanStack Query hook.',
            },
          ],
          patterns: [
            { group: ['lucide-react/*'], message: 'Use icons from @nexus/icons.' },
            { group: ['next', 'next/*'], message: 'Stores are framework-agnostic.' },
            {
              group: ['@tanstack/*', '@nexus/api-client/*'],
              message: 'No server data in stores (docs/11 §3.4); use a TanStack Query hook.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
          name,
          message: 'Stores never fetch: server data lives in TanStack Query (docs/11 §3.4).',
        })),
      ],
    },
  },

  // No inline <svg> outside the design-system packages (AGENTS.md §2, docs/11 §3.5).
  {
    files: ['apps/**/*.tsx', 'modules/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXOpeningElement[name.name='svg']",
          message:
            'Use an icon from @nexus/icons (add one: docs/11 §3.5) — no inline <svg> in apps or modules.',
        },
      ],
    },
  },

  // Next.js rules (incl. Core Web Vitals) for the App Router apps.
  {
    files: NEXT_APPS.map((app) => `${app}/**/*.{ts,tsx}`),
    plugins: { '@next/next': nextPlugin },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
      // Pages Router only; these apps use the App Router (no pages/ directory).
      '@next/next/no-html-link-for-pages': 'off',
    },
  },

  // Plain JS config files are not part of a TS project: no type-aware rules.
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Must be last: turns off rules that conflict with Prettier.
  prettier,
);
