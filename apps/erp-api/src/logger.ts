// Structured JSON logging (docs/02 §9, docs/11 §1) — @nexus/server-kit with service `erp-api`.
import { createLogger as kitLogger } from '@nexus/server-kit';
import type { DestinationStream, Logger } from 'pino';

export { REDACT_PATHS, REDACTED } from '@nexus/server-kit';

export interface LoggerOptions {
  logLevel: string;
  nodeEnv: string;
}

export function createLogger(options: LoggerOptions, destination?: DestinationStream): Logger {
  return kitLogger({ ...options, service: 'erp-api' }, destination);
}
