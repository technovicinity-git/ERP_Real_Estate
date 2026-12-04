// What this worker runs (P1-07): module event handlers and scheduled jobs. Modules will add
// theirs from their manifests' `eventHandlers` / `jobs` (02 §2) when they are built.
import { createJobCatalog, EventRegistry, type JobCatalog, SYSTEM_JOBS } from '@nexus/core-events';

export function createRegistry(): EventRegistry {
  return new EventRegistry();
}

export function createCatalog(): JobCatalog {
  return createJobCatalog(SYSTEM_JOBS);
}
