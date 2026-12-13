// Zod validation for route input (AGENTS.md §2: "Zod for every input/output schema").
// Express 5 makes `req.query` read-only, so validated input is passed to the handler
// instead of being written back onto `req`.
import { AppError, type ErrorDetail, formatPath } from '@nexus/contracts';
import type { Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';

import type { Ctx } from '../context.js';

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

export type ValidatedHandler<S extends InputSchemas> = (
  input: ValidatedInput<S>,
  ctx: Ctx,
  req: Request,
  res: Response,
) => unknown;

/**
 * Wraps a route handler with input validation. All parts are checked before failing, so
 * the client gets every problem at once: `VALIDATION_FAILED` with details whose paths are
 * 07-style (`lines[1].amount`; query/params paths are prefixed, e.g. `query.pageSize`).
 */
export function validated<S extends InputSchemas>(
  schemas: S,
  handler: ValidatedHandler<S>,
): RequestHandler {
  return async (req, res) => {
    const details: ErrorDetail[] = [];
    const parse = (schema: z.ZodType | undefined, value: unknown, prefix: string): unknown => {
      if (!schema) return undefined;
      const result = schema.safeParse(value);
      if (result.success) return result.data;
      for (const issue of result.error.issues) {
        const path = formatPath(issue.path);
        details.push({
          path: prefix ? (path ? `${prefix}.${path}` : prefix) : path,
          code: issue.code,
          message: issue.message,
        });
      }
      return undefined;
    };

    const input = {
      body: parse(schemas.body, req.body, ''),
      query: parse(schemas.query, req.query, 'query'),
      params: parse(schemas.params, req.params, 'params'),
    } as ValidatedInput<S>;

    if (details.length > 0) {
      throw new AppError('VALIDATION_FAILED', 'Some fields are invalid', { details });
    }
    await handler(input, req.ctx, req, res);
  };
}
