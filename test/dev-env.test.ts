// Dev environment contract tests (P0-02). Static checks on compose.yaml and .env.example —
// no Docker needed. The live "all services healthy" check is `pnpm dev:up`
// (docker compose up --wait), run locally and by the CI `dev-stack` job.
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { docImage, parseEnvFile, readText } from './helpers.js';

type Service = {
  image?: string;
  ports?: string[];
  healthcheck?: { test?: unknown };
  restart?: string;
  profiles?: string[];
};
type Compose = { name?: string; services: Record<string, Service> };

const composeText = readText('compose.yaml');
const compose = parse(composeText) as Compose;
const env = parseEnvFile('.env.example');

const envValue = (key: string): string => {
  const value = env.get(key);
  if (value === undefined) throw new Error(`.env.example has no ${key}`);
  return value;
};

/** Service → docs/11 §7 row that pins its image. */
const IMAGE_ROWS: Record<string, string> = {
  postgres: 'PostgreSQL',
  valkey: 'Valkey',
  mailpit: 'Mailpit (dev only)',
  s3: 'RustFS (dev only)',
  's3-init': 'AWS CLI (dev only)',
  clamav: 'ClamAV (optional)',
};
const ONE_SHOT = new Set(['s3-init']);

describe('compose.yaml services (docs/10 §1.1)', () => {
  it('defines exactly the dev services', () => {
    expect(Object.keys(compose.services).sort()).toEqual(Object.keys(IMAGE_ROWS).sort());
  });

  it.each(Object.entries(IMAGE_ROWS))('%s uses the image pinned in docs/11 §7 (%s)', (svc, row) => {
    expect(compose.services[svc]?.image).toBe(docImage(row));
  });

  it('publishes ports on 127.0.0.1 only', () => {
    for (const [name, svc] of Object.entries(compose.services)) {
      for (const port of svc.ports ?? []) {
        expect(port, `${name}: ${port}`).toMatch(/^127\.0\.0\.1:/);
      }
    }
  });

  it('gives every long-running service a healthcheck', () => {
    for (const [name, svc] of Object.entries(compose.services)) {
      if (!ONE_SHOT.has(name)) expect(svc.healthcheck?.test, name).toBeDefined();
    }
  });

  // `docker compose up --wait` fails when any container exits, even with code 0, so
  // one-shot services must not start with the default profile (`pnpm dev:up` runs them).
  it('keeps one-shot services out of the default profile', () => {
    for (const name of ONE_SHOT) {
      expect(compose.services[name]?.restart, name).toBe('no');
      expect(compose.services[name]?.profiles, name).toEqual(['setup']);
    }
  });
});

describe('compose.yaml ↔ .env.example', () => {
  // ${VAR} or ${VAR:-default}; `$${...}` is a literal escape for the container shell.
  const refs = [...composeText.matchAll(/(?<!\$)\$\{([A-Z0-9_]+)(?::-([^}]*))?\}/g)];

  it('references at least one variable', () => {
    expect(refs.length).toBeGreaterThan(0);
  });

  it('defines every compose variable in .env.example with the same default', () => {
    for (const [, key = '', fallback] of refs) {
      expect(env.has(key), `${key} missing from .env.example`).toBe(true);
      if (fallback !== undefined) expect(fallback, key).toBe(env.get(key));
    }
  });
});

describe('.env.example connection URLs agree with the compose settings', () => {
  it('DATABASE_URL uses the RLS-bound app role, never the owner (docs/06 §1)', () => {
    const url = new URL(envValue('DATABASE_URL'));
    expect(url.username).toBe('nexus_api');
    expect(url.username).not.toBe(envValue('POSTGRES_USER'));
    expect(url.password).toBe(envValue('APP_DB_PASSWORD'));
    expect(url.port).toBe(envValue('POSTGRES_PORT'));
    expect(url.pathname).toBe(`/${envValue('POSTGRES_DB')}`);
    expect(readText('infra/dev/postgres/init/20-app-role.sh')).toContain(
      `CREATE ROLE ${url.username} LOGIN`,
    );
  });

  it('MIGRATION_DATABASE_URL uses the owner on the runtime database', () => {
    const url = new URL(envValue('MIGRATION_DATABASE_URL'));
    expect(url.username).toBe(envValue('POSTGRES_USER'));
    expect(url.password).toBe(envValue('POSTGRES_PASSWORD'));
    expect(url.port).toBe(envValue('POSTGRES_PORT'));
    expect(url.pathname).toBe(`/${envValue('POSTGRES_DB')}`);
  });

  it('CONTROL_DATABASE_URL points at the database created by the init script, as the app role', () => {
    const url = new URL(envValue('CONTROL_DATABASE_URL'));
    const dbName = url.pathname.slice(1);
    expect(url.username).toBe(new URL(envValue('DATABASE_URL')).username);
    expect(url.username).not.toBe(envValue('POSTGRES_USER'));
    expect(url.password).toBe(envValue('APP_DB_PASSWORD'));
    expect(url.port).toBe(envValue('POSTGRES_PORT'));
    expect(dbName).not.toBe(envValue('POSTGRES_DB'));
    expect(readText('infra/dev/postgres/init/10-create-databases.sql')).toContain(
      `CREATE DATABASE ${dbName};`,
    );
  });

  it('CONTROL_MIGRATION_DATABASE_URL uses the owner on the control database', () => {
    const url = new URL(envValue('CONTROL_MIGRATION_DATABASE_URL'));
    expect(url.username).toBe(envValue('POSTGRES_USER'));
    expect(url.pathname).toBe(new URL(envValue('CONTROL_DATABASE_URL')).pathname);
  });

  it('VALKEY_URL uses the Valkey password and port', () => {
    const url = new URL(envValue('VALKEY_URL'));
    expect(url.protocol).toBe('redis:');
    expect(url.password).toBe(envValue('VALKEY_PASSWORD'));
    expect(url.port).toBe(envValue('VALKEY_PORT'));
  });

  it('SMTP and S3 endpoints use the published ports', () => {
    expect(envValue('SMTP_PORT')).toBe(envValue('MAILPIT_SMTP_PORT'));
    expect(new URL(envValue('S3_ENDPOINT')).port).toBe(envValue('S3_PORT'));
  });
});

describe('secrets hygiene (AGENTS.md §3 rule 9)', () => {
  it('ignores .env but keeps .env.example tracked', () => {
    const ignore = readText('.gitignore')
      .split('\n')
      .map((l) => l.trim());
    expect(ignore).toContain('.env');
    expect(ignore).toContain('!.env.example');
  });
});
