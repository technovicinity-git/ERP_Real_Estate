// drizzle-kit config for the core schema. Generate with `pnpm --filter @nexus/db db:generate`,
// review the SQL, then commit it (docs/06-DATABASE-SCHEMA.md §1.1).
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  strict: true,
  verbose: true,
});
