// drizzle-kit config for the Control Plane schema (its own database, docs/04 §2). Generate with
// `pnpm --filter @nexus/control-api db:generate`, review the SQL, then commit it.
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './migrations',
  strict: true,
  verbose: true,
});
