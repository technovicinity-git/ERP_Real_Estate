// Entry point of `pnpm --filter @nexus/erp-api db:seed` (logic in seed.ts, which tests import).
import { main } from './seed.js';

void main().then((code) => {
  process.exitCode = code;
});
