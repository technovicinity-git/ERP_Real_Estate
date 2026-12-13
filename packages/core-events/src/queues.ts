// Queue names and job payloads shared by erp-worker (consumer) and erp-api ("Run now"),
// P1-07. Plain data so this package stays free of the queue library.
import type { EventEnvelope } from './events.js';

export const QUEUES = {
  /** One job per (event, handler): `<eventId>--<handlerKey>`. */
  events: 'nexus-events',
  /** Scheduled jobs and "Run now". */
  system: 'nexus-system',
} as const;

export interface EventJobData {
  handlerKey: string;
  envelope: EventEnvelope;
  payload: unknown;
}

export interface SystemJobData {
  jobKey: string;
  trigger: 'schedule' | 'manual';
  requestedBy?: string | null;
}

/** Scheduler id of a scheduled job (BullMQ job scheduler). */
export const schedulerId = (jobKey: string) => `schedule--${jobKey}`;

/** "Run now" job id: one per job and minute, so a double click runs once. */
export const manualRunId = (jobKey: string, at: Date) =>
  `manual--${jobKey}--${at.toISOString().slice(0, 16).replace(':', '')}`;
