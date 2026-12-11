// Print & background jobs contracts (docs/07 §4.5, 03 §11, P2-14).
import { z } from 'zod';

const I18n = z.object({ en: z.string(), bn: z.string().optional() });

export const PrintTemplatesQuerySchema = z.object({
  entity: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
});
export const PrintTemplatesResponseSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      label: I18n,
      paper: z.string(),
      locale: z.enum(['user', 'en', 'bn']),
    }),
  ),
});
export type PrintTemplatesResponse = z.infer<typeof PrintTemplatesResponseSchema>;

export const PrintRequestSchema = z.object({
  template: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/),
  entity: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
  recordId: z.uuid(),
  locale: z.enum(['en', 'bn']).optional(),
});
export type PrintRequest = z.infer<typeof PrintRequestSchema>;

/** `done`: a cached PDF of this exact record version exists; `queued`: poll the job. */
export const PrintResponseSchema = z.object({
  status: z.enum(['queued', 'done']),
  jobId: z.uuid().nullable(),
  fileId: z.uuid().nullable(),
});
export type PrintResponse = z.infer<typeof PrintResponseSchema>;

export const JobViewSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['print', 'report', 'import', 'export']),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  progress: z.number().int(),
  resultFileId: z.uuid().nullable(),
  result: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type JobView = z.infer<typeof JobViewSchema>;
export const JobResponseSchema = z.object({ job: JobViewSchema });
