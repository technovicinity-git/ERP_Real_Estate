// Query-key factory for the generic entity API (docs/11 §3.3 rule 2: keys only from
// factories, never inline arrays). Hierarchical, so invalidating `lists(entity)` refreshes
// every page/filter/sort of that entity, and `all` refreshes everything entity-related.
import type { Filter, SortSpec } from '@nexus/contracts';

export interface EntityListParams {
  page?: number;
  pageSize?: number;
  filter?: Filter;
  sort?: readonly SortSpec[];
  /** Field selection, e.g. ['id', 'doc_no', 'customer.name']. */
  fields?: readonly string[];
}

export const entityKeys = {
  all: ['entity'] as const,
  entity: (entity: string) => [...entityKeys.all, entity] as const,
  lists: (entity: string) => [...entityKeys.entity(entity), 'list'] as const,
  list: (entity: string, params: EntityListParams = {}) =>
    [...entityKeys.lists(entity), params] as const,
  records: (entity: string) => [...entityKeys.entity(entity), 'record'] as const,
  record: (entity: string, id: string) => [...entityKeys.records(entity), id] as const,
};
