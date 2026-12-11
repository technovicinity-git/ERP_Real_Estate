// Import wizard (07 §4.3, P2-17): preview an uploaded CSV/XLSX against an entity, start the import
// job, follow its progress. When the job finishes the entity's lists are refreshed.
import {
  EntityImportPreviewResponseSchema,
  type EntityImportRequest,
  EntityImportResponseSchema,
  JobResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const jobKeys = {
  job: (id: string) => ['jobs', id] as const,
};

const path = (entity: string) => `/e/${entity}/import`;

export function useEntityImportPreview(entity: string) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (fileId: string) =>
      http.post(`${path(entity)}/preview`, {
        body: { fileId },
        schema: EntityImportPreviewResponseSchema,
      }),
  });
}

export function useStartEntityImport(entity: string) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: EntityImportRequest) =>
      http.post(path(entity), { body, schema: EntityImportResponseSchema }),
  });
}

/** A background job, polled until it is done or failed. */
export function useJob(id: string | null, options: { pollMs?: number; entity?: string } = {}) {
  const http = useHttp();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: jobKeys.job(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/jobs/${id!}`, { schema: JobResponseSchema, signal }).then((r) => r.job),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === 'done' || status === 'failed' ? false : (options.pollMs ?? 1000);
    },
  });
  const finished = query.data?.status === 'done';
  useEffect(() => {
    if (finished && options.entity)
      void queryClient.invalidateQueries({ queryKey: entityKeys.lists(options.entity) });
  }, [finished, options.entity, queryClient]);
  return query;
}
