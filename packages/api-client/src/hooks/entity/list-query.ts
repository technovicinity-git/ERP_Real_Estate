import type { QueryValue } from '../../http.js';
import type { EntityListParams } from '../../keys/entity.keys.js';

/** EntityListParams → the 07 §1 query string params (`sort=-created_at,doc_no`, `filter=JSON`). */
export function toListQuery(params: EntityListParams): Record<string, QueryValue> {
  return {
    page: params.page,
    pageSize: params.pageSize,
    filter: params.filter,
    sort: params.sort?.length
      ? params.sort.map((s) => `${s.dir === 'desc' ? '-' : ''}${s.field}`).join(',')
      : undefined,
    fields: params.fields?.length ? params.fields.join(',') : undefined,
  };
}

export const entityPath = (entity: string, id?: string) =>
  `/e/${encodeURIComponent(entity)}${id === undefined ? '' : `/${encodeURIComponent(id)}`}`;
