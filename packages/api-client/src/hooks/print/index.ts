// Printing (07 §4.5, P2-14): the templates a user may print for an entity, and printing one —
// the API answers with a cached PDF or a job; the hook polls the job, then fetches a signed link.
import {
  FileLinkResponseSchema,
  JobResponseSchema,
  type PrintRequest,
  PrintResponseSchema,
  PrintTemplatesResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const printKeys = {
  templates: (entity: string) => ['print', 'templates', entity] as const,
};

export function usePrintTemplates(entity: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: printKeys.templates(entity),
    queryFn: ({ signal }) =>
      http.get('/print/templates', {
        query: { entity },
        schema: PrintTemplatesResponseSchema,
        signal,
      }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Prints a record: resolves with a signed URL of the PDF (valid 5 minutes). */
export function usePrint(options: { pollMs?: number; timeoutMs?: number } = {}) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: async (request: PrintRequest) => {
      const started = await http.post('/print', { body: request, schema: PrintResponseSchema });
      let fileId = started.fileId;
      const deadline = Date.now() + (options.timeoutMs ?? 120_000);
      while (!fileId) {
        if (Date.now() > deadline)
          throw new Error('The PDF is taking too long; try again shortly.');
        await sleep(options.pollMs ?? 1000);
        const { job } = await http.get(`/jobs/${started.jobId!}`, { schema: JobResponseSchema });
        if (job.status === 'failed') throw new Error(job.error ?? 'Printing failed');
        if (job.status === 'done') fileId = job.resultFileId;
      }
      const link = await http.post(`/files/${fileId}/link`, {
        body: { disposition: 'inline' },
        schema: FileLinkResponseSchema,
      });
      return link.url;
    },
  });
}
