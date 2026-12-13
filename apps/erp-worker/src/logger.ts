// Structured JSON logging (docs/02 §9, 11 §1), like erp-api's.
import { type Logger, pino } from 'pino';

export function createLogger(options: { logLevel: string; nodeEnv: string }): Logger {
  return pino({
    level: options.logLevel,
    base: { service: 'erp-worker', env: options.nodeEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: ['*.password', '*.token', '*.secret'], censor: '[Redacted]' },
  });
}
