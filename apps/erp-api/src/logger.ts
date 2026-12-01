// Structured JSON logging (docs/02 §9, docs/11 §1).
import { type DestinationStream, type Logger, pino } from 'pino';

/** Field names that are never logged in clear text (11 §1: passwords, tokens, NID). */
const SENSITIVE_KEYS = ['password', 'newPassword', 'currentPassword', 'token', 'secret', 'nid'];
const MAX_DEPTH = 4;

/** `password`, `*.password`, `*.*.password` … up to MAX_DEPTH levels deep. */
function sensitivePaths(): string[] {
  const paths: string[] = [];
  for (const key of SENSITIVE_KEYS) {
    for (let depth = 0; depth < MAX_DEPTH; depth++)
      paths.push([...Array.from({ length: depth }, () => '*'), key].join('.'));
  }
  return paths;
}

export const REDACTED = '[Redacted]';

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  ...sensitivePaths(),
];

export interface LoggerOptions {
  logLevel: string;
  nodeEnv: string;
}

export function createLogger(options: LoggerOptions, destination?: DestinationStream): Logger {
  const config = {
    level: options.logLevel,
    base: { service: 'erp-api', env: options.nodeEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: REDACTED },
  };
  return destination ? pino(config, destination) : pino(config);
}
