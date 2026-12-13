// Starts a throwaway PostgreSQL for integration tests, configured like the dev stack:
// same image, and the same role init script (infra/dev/postgres/init/20-app-role.sh).
import { fileURLToPath } from 'node:url';

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

const IMAGE = 'postgres:16.16';
const APP_PASSWORD = 'app_test_password';
const ROLE_INIT_SCRIPT = fileURLToPath(
  new URL('../../../../infra/dev/postgres/init/20-app-role.sh', import.meta.url),
);

export interface TestDatabase {
  container: StartedPostgreSqlContainer;
  /** Owner/superuser — migrations and test setup. Bypasses RLS. */
  ownerUrl: string;
  /** `nexus_api` — what the app uses. Subject to RLS. */
  appUrl: string;
  stop(): Promise<void>;
}

export async function startTestDatabase(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer(IMAGE)
    .withDatabase('nexus')
    .withUsername('nexus')
    .withPassword('owner_test_password')
    .withEnvironment({ APP_DB_PASSWORD: APP_PASSWORD })
    .withCopyFilesToContainer([
      { source: ROLE_INIT_SCRIPT, target: '/docker-entrypoint-initdb.d/20-app-role.sh' },
    ])
    .start();

  const ownerUrl = container.getConnectionUri();
  const app = new URL(ownerUrl);
  app.username = 'nexus_api';
  app.password = APP_PASSWORD;

  return {
    container,
    ownerUrl,
    appUrl: app.toString(),
    stop: async () => {
      await container.stop();
    },
  };
}

/** Walks an error's `cause` chain (drizzle wraps pg errors) to find the SQLSTATE code. */
export function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let i = 0; i < 5 && current; i++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
