// List any metadata entity (07 §4.3 `GET /e/:entity`): paging, Filter, sort, fields.
import { paginated } from '@nexus/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { z } from 'zod';

import { entityKeys, type EntityListParams } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { STALE_TIME } from '../../query-client.js';
import { entityPath, toListQuery } from './list-query.js';

export function useEntityList<T extends z.ZodType>(
  entity: string,
  itemSchema: T,
  params: EntityListParams = {},
  options: { enabled?: boolean } = {},
) {
  const http = useHttp();
  const responseSchema = useMemo(() => paginated(itemSchema), [itemSchema]);
  return useQuery({
    queryKey: entityKeys.list(entity, params),
    queryFn: ({ signal }) =>
      http.get(entityPath(entity), { query: toListQuery(params), schema: responseSchema, signal }),
    staleTime: STALE_TIME.list,
    // Keep showing the current page while the next one loads (no flash of empty table).
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
}
