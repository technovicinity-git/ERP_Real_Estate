// Read one record (07 §4.3 `GET /e/:entity/:id`). Used by forms, so it does not refetch on
// window focus — that would overwrite what the user is editing (11 §3.3 rule 7).
import { useQuery } from '@tanstack/react-query';
import type { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { STALE_TIME } from '../../query-client.js';
import { entityPath } from './list-query.js';

export function useEntityRecord<T extends z.ZodType>(
  entity: string,
  id: string | null | undefined,
  schema: T,
) {
  const http = useHttp();
  return useQuery({
    queryKey: entityKeys.record(entity, id ?? ''),
    queryFn: ({ signal }) => http.get(entityPath(entity, id ?? ''), { schema, signal }),
    enabled: Boolean(id),
    staleTime: STALE_TIME.record,
    refetchOnWindowFocus: false,
  });
}
