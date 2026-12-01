// Primary keys are UUIDv7 generated in the app (docs/06-DATABASE-SCHEMA.md §1):
// time-ordered (good B-tree locality), and PostgreSQL 16 has no native uuidv7().
import { v7 } from 'uuid';

export function newId(): string {
  return v7();
}
