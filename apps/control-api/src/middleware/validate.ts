// Zod validation for route input (AGENTS §2). Every part is checked before failing, so the
// client gets every problem at once (07 §2 details; query/params paths prefixed).
import { AppError, type ErrorDetail, formatPath } from '@nexus/contracts';
import type { Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

export interface InputSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

type Parsed<S> = S extends z.ZodType ? z.output<S> : undefined;

export interface ValidatedInput<S extends InputSchemas> {
  body: Parsed<S['body']>;
  query: Parsed<S['query']>;
  params: Parsed<S['params']>;
}

export function validated<S extends InputSchemas>(
  schemas: S,
  handler: (input: ValidatedInput<S>, req: Request, res: Response) => unknown,
): RequestHandler {
  return async (req, res) => {
    const details: ErrorDetail[] = [];
    const out: Record<string, unknown> = {};
    for (const part of ['body', 'query', 'params'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const result = schema.safeParse(req[part] ?? {});
      if (result.success) out[part] = result.data;
      else {
        for (const issue of result.error.issues) {
          const path = formatPath(issue.path);
          details.push({
            path: part === 'body' ? path : [part, path].filter(Boolean).join('.'),
            code: issue.code,
            message: issue.message,
          });
        }
      }
    }
    if (details.length)
      throw new AppError('VALIDATION_FAILED', 'Some fields are not valid', { details });
    await handler(out as unknown as ValidatedInput<S>, req, res);
  };
}
