// Comments on records (07 §4.3 `/e/:entity/:id/comments`, P2-11). Anyone who may READ the
// record may read and add comments; only the author edits/deletes their own (audited through
// the repository, soft delete).
import { AppError } from '@nexus/contracts';
import { defineRepository, recordComments, users } from '@nexus/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';

import { inTransaction } from '../repo-context.js';
import type { EntityService } from './service.js';

const comments = defineRepository({ table: recordComments, entity: 'core.comment' });

export class CommentService {
  constructor(private readonly entities: EntityService) {}

  async list(req: Request, entity: string, recordId: string) {
    await this.entities.get(req, entity, recordId, { includeChildren: false }); // read + scope
    const me = req.ctx.user?.id ?? null;
    return inTransaction(req, this.entities.db, {}, async (repo) => {
      const rows = await repo.tx
        .select({
          id: recordComments.id,
          body: recordComments.body,
          createdAt: recordComments.createdAt,
          createdBy: recordComments.createdBy,
          version: recordComments.version,
          authorName: users.fullName,
        })
        .from(recordComments)
        .leftJoin(users, eq(users.id, recordComments.createdBy))
        .where(
          and(
            eq(recordComments.entity, entity),
            eq(recordComments.recordId, recordId),
            isNull(recordComments.deletedAt),
          ),
        )
        .orderBy(asc(recordComments.createdAt))
        .limit(500);
      return rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        mine: r.createdBy !== null && r.createdBy === me,
      }));
    });
  }

  async add(req: Request, entity: string, recordId: string, body: string) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
    await this.entities.get(req, entity, recordId, { includeChildren: false });
    // The comment belongs to the request's company (the repository sets it).
    await inTransaction(req, this.entities.db, {}, (repo) =>
      comments.insert(repo, { entity, recordId, body }),
    );
    return this.list(req, entity, recordId);
  }

  async remove(req: Request, entity: string, recordId: string, commentId: string, version: number) {
    await this.entities.get(req, entity, recordId, { includeChildren: false });
    await inTransaction(req, this.entities.db, {}, async (repo) => {
      const row = await comments.getById(repo, commentId);
      if (row.entity !== entity || row.recordId !== recordId)
        throw new AppError('NOT_FOUND', 'Comment not found');
      if (row.createdBy !== req.ctx.user?.id) {
        throw new AppError('FORBIDDEN', 'Only the author can delete a comment');
      }
      await comments.softDelete(repo, commentId, version);
    });
  }
}
