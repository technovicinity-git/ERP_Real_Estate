// @nexus/core-files — file storage (driver interface; local disk now, S3 per client later),
// type checks, antivirus scanning (ClamAV client), signed download URLs and orphan cleanup
// (docs/06 §2, 09 §4–5, P1-08). Shared by erp-api, erp-worker and later the print worker.
export { filesPurgeJob, ORPHAN_AGE_MS, purgeOrphanFiles } from './purge.js';
export { ClamdScanner, NoScanner, parseReply, type Scanner, type ScanResult } from './scanner.js';
export { type Disposition, type FileLink, FileLinkSigner, LINK_TTL_SECONDS } from './signing.js';
export {
  ALLOWED_TYPES,
  type AllowedType,
  assertFileType,
  normaliseType,
  sanitiseFileName,
  SNIFF_BYTES,
} from './sniff.js';
export {
  LocalStorageDriver,
  type StorageDriver,
  storageKey,
  type StoredObject,
  tooLarge,
} from './storage.js';
