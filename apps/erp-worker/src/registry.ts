// What this worker runs (P1-07): module event handlers and scheduled jobs. Modules will add
// theirs from their manifests' `eventHandlers` / `jobs` (02 §2) when they are built.
import { createJobCatalog, EventRegistry, type JobCatalog, SYSTEM_JOBS } from '@nexus/core-events';
import { filesPurgeJob, type StorageDriver } from '@nexus/core-files';
import {
  DELIVER_HANDLER_KEY,
  deliverMessageHandler,
  type DeliveryDeps,
  messageQueued,
} from '@nexus/core-messaging';
import type { Database } from '@nexus/db';

/** Event handlers. Messages (P1-10): `core.deliver_message` sends each queued e-mail/SMS. */
export function createRegistry(db: Database, delivery: DeliveryDeps): EventRegistry {
  return new EventRegistry().subscribe(
    messageQueued,
    DELIVER_HANDLER_KEY,
    deliverMessageHandler(db, delivery),
  );
}

export function createCatalog(storage: StorageDriver): JobCatalog {
  return createJobCatalog([...SYSTEM_JOBS, filesPurgeJob(storage)]);
}
