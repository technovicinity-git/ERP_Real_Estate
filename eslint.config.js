// Shared ESLint flat config for the whole monorepo (docs/11-CODING-STANDARDS.md §1).
// ESLint 10 looks up the config from each linted file's directory, so `eslint .`
// inside any workspace package resolves to this file.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/node_modules/**',
    '**/dist/**',
    '**/.turbo/**',
    '**/coverage/**',
    '**/.next/**',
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
          ],
          patterns: [
            {
              group: ['lucide-react/*'],
              message: 'Use icons from @nexus/icons (AGENTS.md §2, docs/11 §3.5).',
            },
          ],
        },
      ],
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
