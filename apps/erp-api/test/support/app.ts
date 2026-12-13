// Builds an isolated app for API tests, with logs captured in memory.
import { type ErrorCode, ErrorResponseSchema } from '@nexus/contracts';
import type { Router } from 'express';
import type { Response } from 'supertest';
import { expect } from 'vitest';

import { createApp } from '../../src/app.js';
import { Readiness } from '../../src/health.js';
import { createLogger } from '../../src/logger.js';

export type LogLine = Record<string, unknown> & { level: number; msg?: string };

export interface TestAppOptions {
  registerRoutes?: (router: Router) => void;
  readiness?: Readiness;
}

export function buildTestApp(options: TestAppOptions = {}) {
  const logs: LogLine[] = [];
  const logger = createLogger(
    { logLevel: 'trace', nodeEnv: 'test' },
    { write: (line: string) => void logs.push(JSON.parse(line) as LogLine) },
  );
  const readiness = options.readiness ?? new Readiness();
  const app = createApp({
    logger,
    readiness,
    ...(options.registerRoutes ? { registerRoutes: options.registerRoutes } : {}),
  });
  return { app, logs, readiness };
}

/**
 * Asserts a response is a valid 07 §2 error: right status and code, a body matching
 * ErrorResponseSchema, and a requestId equal to the X-Request-Id header.
 */
export function expectError(res: Response, status: number, code: ErrorCode) {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/application\/json/);
  const body = ErrorResponseSchema.parse(res.body);
  expect(body.error.code).toBe(code);
  expect(body.error.requestId).toBe(res.headers['x-request-id']);
  return body.error;
}
