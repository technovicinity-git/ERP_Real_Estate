// Files and attachments (docs/06 §2, 09 §4–5, 07 §4, P1-08).
//   upload   — size limit (header and while streaming), real type check, antivirus, stored bytes
//              + `files` row + audit, all or nothing;
//   attach   — the record's write permission and scope; through the repository (lock, audit);
//              optional new revision of an attachment on the same record;
//   download — only for someone who may read a record the file is attached to (or its uploader,
//              before it is attached): a short-lived signed link, then streamed with safe headers
//              and audited. Anything the caller may not see is 404 — no existence leak.
import type { Readable } from 'node:stream';

import { AppError, type Attachment, type AttachRequest, type FileMeta } from '@nexus/contracts';
import type { EffectivePermissions } from '@nexus/core-auth';
import type { FileLinkSigner } from '@nexus/core-files';
import {
  assertFileType,
  type Disposition,
  LINK_TTL_SECONDS,
  sanitiseFileName,
  type Scanner,
  SNIFF_BYTES,
  type StorageDriver,
  storageKey,
  tooLarge,
} from '@nexus/core-files';
import {
  attachments,
  auditLog,
  type Database,
  defineRepository,
  files,
  newId,
  type RepoContext,
  type Transaction,
  users,
  withTenant,
} from '@nexus/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

import type { CounterStore } from '../auth/counters.js';
import type { RequestMeta } from '../auth/service.js';
import type { RecordAccessRegistry } from './record-access.js';

export const attachmentRepo = defineRepository({ table: attachments, entity: 'core.attachment' });

/** Uploads per user and minute. */
const UPLOADS_PER_MINUTE = 30;

export interface FilesActor {
  tenantId: string;
  userId: string;
  companyId: string;
  access: EffectivePermissions;
  meta: RequestMeta;
}

export interface FilesServiceDeps {
  db: Database;
  driver: StorageDriver;
  scanner: Scanner;
  signer: FileLinkSigner;
  records: RecordAccessRegistry;
  counters: CounterStore;
  maxBytes: number;
  requireScan: boolean;
  /** The instance tenant (signed links are used without a session). */
  tenant: () => Promise<string>;
  now?: () => Date;
}

type FileRow = typeof files.$inferSelect;

export function fileMeta(f: FileRow): FileMeta {
  return {
    id: f.id,
    name: f.originalName,
    mime: f.mime,
    size: f.size,
    sha256: f.sha256,
    scanStatus: f.scanStatus,
    uploadedBy: f.uploadedBy,
    createdAt: f.createdAt.toISOString(),
  };
}

function refuseScan(message: string): AppError {
  return new AppError('INVALID_STATE', message, {
    details: [{ path: 'file', code: 'scanner_unavailable', message }],
  });
}

/** `filename="…"` for ASCII and `filename*=UTF-8''…` for the real (e.g. Bangla) name. */
export function contentDisposition(disposition: Disposition, name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const INLINE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export class FilesService {
  private readonly now: () => Date;

  constructor(private readonly deps: FilesServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private tx<T>(tenantId: string, fn: (tx: Transaction) => Promise<T>) {
    return withTenant({ db: this.deps.db, tenantId }, fn);
  }

  private async audit(
    tx: Transaction,
    actor: Pick<FilesActor, 'tenantId' | 'userId' | 'meta'> & { companyId?: string | null },
    action: 'create' | 'export',
    entity: string,
    recordId: string,
    after: Record<string, unknown>,
  ) {
    await tx.insert(auditLog).values({
      tenantId: actor.tenantId,
      companyId: actor.companyId ?? null,
      userId: actor.userId,
      action,
      entity,
      recordId,
      after,
      ip: actor.meta.ip,
      userAgent: actor.meta.userAgent?.slice(0, 512) ?? null,
      requestId: actor.meta.requestId,
      at: this.now(),
    });
  }

  // ---------------------------------------------------------------- upload

  async upload(
    actor: FilesActor,
    input: {
      body: AsyncIterable<Uint8Array>;
      name: string | undefined;
      mime: string | undefined;
      contentLength: number | null;
    },
  ): Promise<FileMeta> {
    const { driver, scanner, maxBytes } = this.deps;
    if (input.contentLength !== null && input.contentLength > maxBytes) throw tooLarge(maxBytes);
    const hits = await this.deps.counters.hit(`rl:upload:${actor.userId}`, 60);
    if (hits.count > UPLOADS_PER_MINUTE) {
      throw new AppError('RATE_LIMITED', 'Too many uploads. Wait a minute and try again.');
    }
    if (this.deps.requireScan && !scanner.enabled) {
      throw refuseScan('Uploads are paused: the virus scanner is not set up');
    }
    const name = sanitiseFileName(input.name);

    // Look at the first bytes before storing anything: the type must be real.
    const iterator = input.body[Symbol.asyncIterator]();
    const head: Uint8Array[] = [];
    let headSize = 0;
    let ended = false;
    while (headSize < SNIFF_BYTES) {
      const next = await iterator.next();
      if (next.done) {
        ended = true;
        break;
      }
      head.push(next.value);
      headSize += next.value.byteLength;
    }
    const first = Buffer.concat(head);
    const mime = assertFileType(input.mime, first.subarray(0, SNIFF_BYTES));
    async function* rest() {
      yield first;
      if (ended) return;
      for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
        yield next.value;
      }
    }

    const id = newId();
    const created = this.now();
    const key = storageKey(actor.tenantId, id, created);
    const stored = await driver.put(key, rest(), maxBytes);

    let scanStatus: FileRow['scanStatus'] = 'unscanned';
    if (scanner.enabled) {
      const result = await scanner.scan(await driver.get(key));
      if (result.status === 'infected') {
        await driver.delete(key);
        await this.tx(actor.tenantId, (tx) =>
          this.audit(tx, actor, 'create', 'file', id, {
            rejected: 'infected',
            signature: result.signature,
            name,
            sha256: stored.sha256,
          }),
        );
        throw new AppError('BUSINESS_RULE', 'The file contains a virus and was not saved', {
          rule: 'infected',
          details: [{ path: 'file', code: 'infected', message: result.signature }],
        });
      }
      if (result.status === 'error' && this.deps.requireScan) {
        await driver.delete(key);
        throw refuseScan('The virus scanner did not answer; try again later');
      }
      scanStatus = result.status === 'clean' ? 'clean' : 'error';
    }

    try {
      const row = await this.tx(actor.tenantId, async (tx) => {
        const [inserted] = await tx
          .insert(files)
          .values({
            id,
            tenantId: actor.tenantId,
            storage: driver.kind,
            storageKey: key,
            originalName: name,
            mime,
            size: stored.size,
            sha256: stored.sha256,
            scanStatus,
            scannedAt: scanStatus === 'unscanned' ? null : this.now(),
            uploadedBy: actor.userId,
            createdAt: created,
          })
          .returning();
        await this.audit(tx, actor, 'create', 'file', id, {
          name,
          mime,
          size: stored.size,
          sha256: stored.sha256,
          scanStatus,
        });
        return inserted!;
      });
      return fileMeta(row);
    } catch (error) {
      await driver.delete(key);
      throw error;
    }
  }

  // -------------------------------------------------------- read access

  /**
   * The file if the caller may see it: attached to a record they can read, or their own upload
   * that isn't attached yet. Never for purged or infected files.
   */
  private async visibleFile(tx: Transaction, actor: FilesActor, fileId: string) {
    const [file] = await tx
      .select()
      .from(files)
      .where(and(eq(files.id, fileId), isNull(files.deletedAt)));
    if (!file || file.scanStatus === 'infected') return null;
    const links = await tx
      .select({ entity: attachments.entity, recordId: attachments.recordId })
      .from(attachments)
      .where(and(eq(attachments.fileId, fileId), isNull(attachments.deletedAt)));
    if (!links.length) return file.uploadedBy === actor.userId ? file : null;
    for (const link of links) {
      if (!this.deps.records.has(link.entity)) continue;
      const record = await this.deps.records.check(
        tx,
        actor.access,
        actor.companyId,
        link.entity,
        link.recordId,
        'read',
      );
      if (record) return file;
    }
    return null;
  }

  async meta(actor: FilesActor, fileId: string): Promise<FileMeta> {
    const file = await this.tx(actor.tenantId, (tx) => this.visibleFile(tx, actor, fileId));
    if (!file) throw new AppError('NOT_FOUND', 'File not found');
    return fileMeta(file);
  }

  /** A signed link to the content, valid for 5 minutes, bound to this user. */
  async link(
    actor: FilesActor,
    fileId: string,
    disposition: Disposition,
  ): Promise<{ url: string; expiresAt: string }> {
    const file = await this.tx(actor.tenantId, (tx) => this.visibleFile(tx, actor, fileId));
    if (!file) throw new AppError('NOT_FOUND', 'File not found');
    const exp = Math.floor(this.now().getTime() / 1000) + LINK_TTL_SECONDS;
    const d = disposition === 'inline' && INLINE_TYPES.has(file.mime) ? 'inline' : 'attachment';
    const sig = this.deps.signer.sign({ fileId, userId: actor.userId, disposition: d, exp });
    const query = new URLSearchParams({ exp: String(exp), d, u: actor.userId, sig });
    return {
      url: `/api/v1/files/${fileId}/content?${query.toString()}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** The content behind a signed link (no session needed: the signature is the credential). */
  async content(
    fileId: string,
    link: { exp: number; d: Disposition; u: string; sig: string },
    meta: RequestMeta,
  ): Promise<{ file: FileMeta; stream: Readable; disposition: string }> {
    const nowSeconds = Math.floor(this.now().getTime() / 1000);
    const valid = this.deps.signer.verify(
      { fileId, userId: link.u, disposition: link.d, exp: link.exp },
      link.sig,
      nowSeconds,
    );
    if (!valid) throw new AppError('FORBIDDEN', 'This download link is invalid or has expired');
    const tenantId = await this.deps.tenant();
    const file = await this.tx(tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(files)
        .where(and(eq(files.id, fileId), isNull(files.deletedAt)));
      if (!row || row.scanStatus === 'infected') return null;
      await this.audit(tx, { tenantId, userId: link.u, meta }, 'export', 'file', fileId, {
        name: row.originalName,
        disposition: link.d,
      });
      return row;
    });
    if (!file) throw new AppError('NOT_FOUND', 'File not found');
    return {
      file: fileMeta(file),
      stream: await this.deps.driver.get(file.storageKey),
      disposition: contentDisposition(link.d, file.originalName),
    };
  }

  // ---------------------------------------------------------- attachments

  private async record(
    tx: Transaction,
    actor: FilesActor,
    entity: string,
    recordId: string,
    mode: 'read' | 'write',
  ) {
    const record = await this.deps.records.check(
      tx,
      actor.access,
      actor.companyId,
      entity,
      recordId,
      mode,
    );
    if (!record) throw new AppError('NOT_FOUND', 'Record not found');
    return record;
  }

  private repo(tx: Transaction, actor: FilesActor): RepoContext {
    return {
      tx,
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      companyIds: [actor.companyId],
      userId: actor.userId,
      meta: { ...actor.meta },
    };
  }

  async attach(
    actor: FilesActor,
    entity: string,
    recordId: string,
    input: AttachRequest,
  ): Promise<Attachment> {
    this.deps.records.rule(entity);
    const id = await this.tx(actor.tenantId, async (tx) => {
      const record = await this.record(tx, actor, entity, recordId, 'write');
      const file = await this.visibleFile(tx, actor, input.fileId);
      if (!file) throw new AppError('NOT_FOUND', 'File not found');
      let revision = 1;
      let category = input.category ?? null;
      if (input.supersedesId) {
        const previous = await attachmentRepo.findById(this.repo(tx, actor), input.supersedesId);
        if (!previous || previous.entity !== entity || previous.recordId !== recordId) {
          throw new AppError('NOT_FOUND', 'The attachment to replace was not found');
        }
        revision = previous.revision + 1;
        category ??= previous.category;
      }
      const row = await attachmentRepo.insert(this.repo(tx, actor), {
        entity,
        recordId,
        recordCompanyId: record.companyId,
        fileId: file.id,
        category,
        note: input.note ?? null,
        revision,
        supersedesId: input.supersedesId ?? null,
        revisionNote: input.revisionNote ?? null,
      });
      return row.id;
    });
    const all = await this.list(actor, entity, recordId);
    const found = all.flatMap((g) => [g.current, ...g.history]).find((a) => a.id === id);
    return found!;
  }

  /** Each document's current revision with the revisions it replaced (newest first). */
  async list(
    actor: FilesActor,
    entity: string,
    recordId: string,
  ): Promise<{ current: Attachment; history: Attachment[] }[]> {
    return this.tx(actor.tenantId, async (tx) => {
      await this.record(tx, actor, entity, recordId, 'read');
      const rows = await tx
        .select({ a: attachments, f: files, by: users.fullName })
        .from(attachments)
        .innerJoin(files, eq(files.id, attachments.fileId))
        .leftJoin(users, eq(users.id, attachments.createdBy))
        .where(
          and(
            eq(attachments.entity, entity),
            eq(attachments.recordId, recordId),
            isNull(attachments.deletedAt),
          ),
        )
        .orderBy(desc(attachments.createdAt));
      const view = (r: (typeof rows)[number]): Attachment => ({
        id: r.a.id,
        entity: r.a.entity,
        recordId: r.a.recordId,
        file: fileMeta(r.f),
        category: r.a.category,
        note: r.a.note,
        revision: r.a.revision,
        supersedesId: r.a.supersedesId,
        revisionNote: r.a.revisionNote,
        version: r.a.version,
        createdAt: r.a.createdAt.toISOString(),
        createdBy: r.a.createdBy ? { id: r.a.createdBy, fullName: r.by ?? '' } : null,
      });
      const byId = new Map(rows.map((r) => [r.a.id, view(r)]));
      const superseded = new Set(rows.map((r) => r.a.supersedesId).filter(Boolean));
      return [...byId.values()]
        .filter((a) => !superseded.has(a.id))
        .map((current) => {
          const history: Attachment[] = [];
          for (let p = current.supersedesId; p && byId.has(p); p = byId.get(p)!.supersedesId) {
            history.push(byId.get(p)!);
          }
          return { current, history };
        });
    });
  }

  async detach(
    actor: FilesActor,
    entity: string,
    recordId: string,
    attachmentId: string,
    version: number,
  ): Promise<void> {
    await this.tx(actor.tenantId, async (tx) => {
      await this.record(tx, actor, entity, recordId, 'write');
      const repo = this.repo(tx, actor);
      const row = await attachmentRepo.findById(repo, attachmentId);
      if (!row || row.entity !== entity || row.recordId !== recordId) {
        throw new AppError('NOT_FOUND', 'Attachment not found');
      }
      await attachmentRepo.softDelete(repo, attachmentId, version);
    });
  }
}
