// Background jobs a user waits for (07 §4.5 `GET /jobs/:id`, P2-14/15/17): PDFs, report exports,
// imports. The API creates the row and an outbox event in the request's transaction; the worker
// does the work and records progress, the result file and errors.
import { type AsyncJobKind, asyncJobs, type RepoContext, type Transaction } from '@nexus/db';
import { eq } from 'drizzle-orm';

export async function createJob(
  repo: RepoContext,
  kind: AsyncJobKind,
  input: Record<string, unknown>,
): Promise<string> {
  const [row] = await repo.tx
    .insert(asyncJobs)
    .values({
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      kind,
      status: 'queued',
      input,
      requestedBy: repo.userId,
    })
    .returning({ id: asyncJobs.id });
  return row!.id;
}

export async function updateJob(
  tx: Transaction,
  id: string,
  set: Partial<
    Pick<
      typeof asyncJobs.$inferInsert,
      'status' | 'progress' | 'result' | 'resultFileId' | 'error' | 'startedAt' | 'finishedAt'
    >
  >,
) {
  await tx.update(asyncJobs).set(set).where(eq(asyncJobs.id, id));
}

export function jobView(row: typeof asyncJobs.$inferSelect) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    progress: row.progress,
    resultFileId: row.resultFileId,
    result: (row.result ?? null) as Record<string, unknown> | null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
