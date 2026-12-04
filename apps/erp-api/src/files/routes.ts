// File and attachment routes (docs/07 §4, P1-08). Uploads are the raw file as the request body
// (`Content-Type` = its type, `?name=` its file name) — no multipart parser needed. Downloads go
// through a short-lived signed link; the content route is public (the signature is the
// credential) so it works for <img src> and new tabs.
import {
  AttachmentSchema,
  AttachmentsResponseSchema,
  AttachRequestSchema,
  FileLinkRequestSchema,
  FileLinkResponseSchema,
  FileResponseSchema,
} from '@nexus/contracts';
import { AppError } from '@nexus/contracts';
import { type Request, Router } from 'express';
import { z } from 'zod';

import { requestMeta } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import type { FilesActor, FilesService } from './files-service.js';

const FileParams = z.object({ id: z.uuid() });
const RecordParams = z.object({
  entity: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
  id: z.string().min(1).max(100),
});
const ContentQuery = z.object({
  exp: z.coerce.number().int(),
  d: z.enum(['attachment', 'inline']),
  u: z.uuid(),
  sig: z.string().min(10).max(100),
});

async function actorOf(req: Request): Promise<FilesActor> {
  const access = await req.ctx.access();
  const ctx = req.ctx;
  if (!access || !ctx.tenantId || !ctx.user || !ctx.companyId) {
    throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  }
  return {
    tenantId: ctx.tenantId,
    userId: ctx.user.id,
    companyId: ctx.companyId,
    access,
    meta: requestMeta(req),
  };
}

export function filesRoutes(files: FilesService): Router {
  const r = Router();

  r.post('/files', requirePermission('core.file.upload'), async (req, res) => {
    const length = req.get('content-length');
    const file = await files.upload(await actorOf(req), {
      body: req,
      name: typeof req.query['name'] === 'string' ? req.query['name'] : undefined,
      mime: req.get('content-type'),
      contentLength: length ? Number(length) : null,
    });
    res.status(201).json(FileResponseSchema.parse({ file }));
  });

  r.get(
    '/files/:id',
    validated({ params: FileParams }, async ({ params }, _ctx, req, res) => {
      res.json(FileResponseSchema.parse({ file: await files.meta(await actorOf(req), params.id) }));
    }),
  );

  r.post(
    '/files/:id/link',
    validated(
      { params: FileParams, body: FileLinkRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const link = await files.link(await actorOf(req), params.id, body.disposition);
        res.json(FileLinkResponseSchema.parse(link));
      },
    ),
  );

  r.get(
    '/files/:id/content',
    validated(
      { params: FileParams, query: ContentQuery },
      async ({ params, query }, _ctx, req, res) => {
        const { file, stream, disposition } = await files.content(
          params.id,
          query,
          requestMeta(req),
        );
        res.set({
          'Content-Type': file.mime,
          'Content-Length': String(file.size),
          'Content-Disposition': disposition,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
          'Cache-Control': 'private, no-store',
        });
        stream.on('error', (err) => {
          req.log.error({ err, fileId: params.id }, 'Reading a stored file failed');
          res.destroy(err);
        });
        stream.pipe(res);
      },
    ),
  );

  r.get(
    '/e/:entity/:id/attachments',
    validated({ params: RecordParams }, async ({ params }, _ctx, req, res) => {
      const items = await files.list(await actorOf(req), params.entity, params.id);
      res.json(AttachmentsResponseSchema.parse({ items }));
    }),
  );

  r.post(
    '/e/:entity/:id/attachments',
    validated(
      { params: RecordParams, body: AttachRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const attachment = await files.attach(await actorOf(req), params.entity, params.id, body);
        res.status(201).json(AttachmentSchema.parse(attachment));
      },
    ),
  );

  r.delete(
    '/e/:entity/:id/attachments/:attachmentId',
    validated(
      {
        params: RecordParams.extend({ attachmentId: z.uuid() }),
        query: z.object({ version: z.coerce.number().int().min(1) }),
      },
      async ({ params, query }, _ctx, req, res) => {
        await files.detach(
          await actorOf(req),
          params.entity,
          params.id,
          params.attachmentId,
          query.version,
        );
        res.status(204).end();
      },
    ),
  );

  return r;
}
