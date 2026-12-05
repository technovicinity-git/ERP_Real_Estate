// Sending messages (P1-10). Every e-mail/SMS is composed from a module's template (the client's
// wording when they changed it), logged in `message_log`, and delivered through the client's own
// providers (platform settings → Integrations):
//   queue()   — inside the caller's transaction; the worker delivers after commit (outbox), with
//               retries and failover. The normal way for business messages.
//   sendNow() — logs and delivers at once (password reset, test sends) — the caller waits.
// The log keeps status, attempts, the provider, its reference and the last error.
import {
  AppError,
  type MessageLogEntry,
  type MessageLogQuery,
  MessageLogQuerySchema,
  type MessageLogResponse,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import {
  type AdapterDeps,
  type ComposedMessage,
  composeMessage,
  deliverMessage,
  type DeliveryOutcome,
  formatPhone,
  type IntegrationSecretBox,
  InvalidPhoneError,
  messageQueued,
  MissingVariableError,
  normalisePhone,
  type ProviderAdapter,
  type TemplateVars,
  type WordingOverride,
} from '@nexus/core-messaging';
import type { CatalogMessageTemplate, MessageTemplateChannel } from '@nexus/core-metadata';
import {
  auditLog,
  type Database,
  integrationProviders,
  messageLog,
  messageTemplates,
  newId,
  type RepoContext,
  type Transaction,
  users,
  withTenant,
} from '@nexus/db';
import type { Locale } from '@nexus/i18n';
import { and, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';

export interface MessageRequest {
  channel: 'email' | 'sms';
  to: string;
  template: string;
  vars: TemplateVars;
  locale: Locale;
  entity?: string | null;
  recordId?: string | null;
  /** E-mail only: stored files sent along (scheduled reports, P2-15). */
  attachments?: { fileId: string; name: string; mime: string }[];
}

export interface MessagingDeps {
  db: Database;
  templates: readonly CatalogMessageTemplate[];
  secrets: IntegrationSecretBox;
  /** Server SMTP (env) when the client has no e-mail provider; null = none. */
  emailFallback: ProviderAdapter | null;
  adapters?: AdapterDeps;
  now?: () => Date;
}

const Email = z.email();

/** keyset cursor over (created_at, id), newest first. */
function encodeCursor(at: string, id: string) {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}
function decodeCursor(cursor: string): { at: string; id: string } {
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!at || !id || !z.uuid().safeParse(id).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor', {
      details: [{ path: 'query.cursor', code: 'invalid', message: 'Invalid cursor' }],
    });
  }
  return { at, id };
}

export class MessagingService {
  private byKey: ReadonlyMap<string, CatalogMessageTemplate>;
  private list: readonly CatalogMessageTemplate[];
  readonly db: Database;

  constructor(private readonly deps: MessagingDeps) {
    this.db = deps.db;
    this.list = deps.templates;
    this.byKey = new Map(deps.templates.map((t) => [t.key, t]));
  }

  get templates(): readonly CatalogMessageTemplate[] {
    return this.list;
  }

  /**
   * Templates of the EFFECTIVE metadata (P2-13): a config package may add notification
   * templates (`putNotificationTemplate`) that automations send. Called when metadata changes.
   */
  setTemplates(templates: readonly CatalogMessageTemplate[]): void {
    this.list = templates;
    this.byKey = new Map(templates.map((t) => [t.key, t]));
  }

  template(key: string): CatalogMessageTemplate {
    const t = this.byKey.get(key);
    if (!t) throw new AppError('NOT_FOUND', `Unknown message template ${key}`);
    return t;
  }

  get emailFallback(): boolean {
    return this.deps.emailFallback !== null;
  }

  /** The client's wording overrides of a template. */
  async overrides(tx: Transaction, key: string): Promise<WordingOverride[]> {
    const rows = await tx
      .select()
      .from(messageTemplates)
      .where(and(eq(messageTemplates.templateKey, key), isNull(messageTemplates.deletedAt)));
    return rows.map((r) => ({
      channel: r.channel,
      locale: r.locale as Locale,
      subject: r.subject,
      body: r.body,
    }));
  }

  /** Renders a template; a missing variable is VALIDATION_FAILED (nothing is sent). */
  async compose(
    tx: Transaction,
    key: string,
    channel: MessageTemplateChannel,
    locale: Locale,
    vars: TemplateVars,
  ): Promise<ComposedMessage> {
    const template = this.template(key);
    if (!template.defaults[channel]) {
      throw new AppError('VALIDATION_FAILED', `Template ${key} has no ${channel} text`, {
        details: [{ path: 'channel', code: 'not_available', message: `No ${channel} text` }],
      });
    }
    try {
      return composeMessage(template, channel, locale, vars, await this.overrides(tx, key));
    } catch (err) {
      if (err instanceof MissingVariableError) {
        throw new AppError('VALIDATION_FAILED', err.message, {
          details: err.variables.map((v) => ({
            path: `vars.${v}`,
            code: 'missing_variable',
            message: `No value for {{${v}}}`,
          })),
        });
      }
      throw err;
    }
  }

  /** Normalised recipient: e-mail as is (checked), phone as +E.164. */
  static recipient(channel: 'email' | 'sms', to: string): string {
    if (channel === 'email') {
      if (!Email.safeParse(to.trim()).success) {
        throw new AppError('VALIDATION_FAILED', 'Not an e-mail address', {
          details: [{ path: 'to', code: 'invalid_email', message: 'Not an e-mail address' }],
        });
      }
      return to.trim();
    }
    try {
      return formatPhone(normalisePhone(to), 'e164');
    } catch (err) {
      if (err instanceof InvalidPhoneError) {
        throw new AppError('VALIDATION_FAILED', 'Not a phone number', {
          details: [{ path: 'to', code: 'invalid_phone', message: 'Not a phone number' }],
        });
      }
      throw err;
    }
  }

  private async insertLog(
    tx: Transaction,
    tenantId: string,
    request: MessageRequest,
    extra: { companyId: string | null; requestedBy: string | null },
  ): Promise<string> {
    const to = MessagingService.recipient(request.channel, request.to);
    const composed = await this.compose(
      tx,
      request.template,
      request.channel,
      request.locale,
      request.vars,
    );
    const id = newId();
    await tx.insert(messageLog).values({
      id,
      tenantId,
      companyId: extra.companyId,
      channel: request.channel,
      toAddr: to,
      templateKey: request.template,
      locale: request.locale,
      subject: composed.subject,
      body: composed.text,
      html: composed.html,
      status: 'queued',
      entity: request.entity ?? null,
      recordId: request.recordId ?? null,
      requestedBy: extra.requestedBy,
      attachments: request.channel === 'email' ? (request.attachments ?? []) : [],
      createdAt: (this.deps.now ?? (() => new Date()))(),
    });
    return id;
  }

  /** Queues a message in the caller's transaction; the worker delivers it after commit. */
  async queue(repo: RepoContext, request: MessageRequest): Promise<string> {
    const id = await this.insertLog(repo.tx, repo.tenantId, request, {
      companyId: repo.companyId,
      requestedBy: repo.userId,
    });
    await publish(
      repo,
      messageQueued,
      { messageId: id },
      { aggregate: 'core.message', aggregateId: id },
    );
    return id;
  }

  /** Logs and delivers at once; the outcome is final (no retry). */
  async sendNow(
    tenantId: string,
    request: MessageRequest,
    options: {
      requestedBy?: string | null;
      companyId?: string | null;
      onlyProviderId?: string;
    } = {},
  ): Promise<{ id: string; outcome: DeliveryOutcome }> {
    const id = await withTenant({ db: this.db, tenantId }, (tx) =>
      this.insertLog(tx, tenantId, request, {
        companyId: options.companyId ?? null,
        requestedBy: options.requestedBy ?? null,
      }),
    );
    const outcome = await deliverMessage(this.db, tenantId, id, this.deliveryDeps(), {
      final: true,
      ...(options.onlyProviderId ? { onlyProviderId: options.onlyProviderId } : {}),
    });
    return { id, outcome };
  }

  deliveryDeps() {
    return {
      secrets: this.deps.secrets,
      emailFallback: this.deps.emailFallback,
      ...(this.deps.adapters ? { adapters: this.deps.adapters } : {}),
      ...(this.deps.now ? { now: this.deps.now } : {}),
    };
  }

  // ------------------------------------------------------------------ the log

  async log(repo: RepoContext, input: MessageLogQuery): Promise<MessageLogResponse> {
    const query = MessageLogQuerySchema.parse(input);
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const q = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const rows = await this.select(repo.tx)
      .where(
        and(
          query.channel ? eq(messageLog.channel, query.channel) : undefined,
          query.status ? eq(messageLog.status, query.status) : undefined,
          q ? or(ilike(messageLog.toAddr, q), ilike(messageLog.templateKey, q)) : undefined,
          cursor
            ? sql`(${messageLog.createdAt}, ${messageLog.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(messageLog.createdAt), desc(messageLog.id))
      .limit(query.limit + 1);
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => this.entry(r)),
      nextCursor:
        rows.length > query.limit && last ? encodeCursor(last.cursorAt, last.row.id) : null,
    };
  }

  async entryById(repo: RepoContext, id: string): Promise<MessageLogEntry> {
    const [row] = await this.select(repo.tx).where(eq(messageLog.id, id));
    if (!row) throw new AppError('NOT_FOUND', 'Message not found');
    return this.entry(row);
  }

  /** Sends a failed message again (queued for the worker; attempts start over). Audited. */
  async retry(repo: RepoContext, id: string): Promise<MessageLogEntry> {
    const [row] = await repo.tx
      .update(messageLog)
      .set({ status: 'queued', attempts: 0, error: null, nextAttemptAt: null })
      .where(and(eq(messageLog.id, id), eq(messageLog.status, 'failed')))
      .returning({ id: messageLog.id });
    if (!row) {
      const [exists] = await repo.tx
        .select({ s: messageLog.status })
        .from(messageLog)
        .where(eq(messageLog.id, id));
      if (!exists) throw new AppError('NOT_FOUND', 'Message not found');
      throw new AppError('INVALID_STATE', 'Only failed messages can be sent again', {
        details: [{ path: 'status', code: 'not_failed', message: `The message is ${exists.s}` }],
      });
    }
    await publish(
      repo,
      messageQueued,
      { messageId: id },
      { aggregate: 'core.message', aggregateId: id },
    );
    await repo.tx.insert(auditLog).values({
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      userId: repo.userId,
      action: 'update',
      entity: 'core.message',
      recordId: id,
      before: { status: 'failed' },
      after: { status: 'queued' },
      ip: repo.meta?.ip ?? null,
      userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
      requestId: repo.meta?.requestId ?? null,
    });
    return this.entryById(repo, id);
  }

  private select(tx: Transaction) {
    return tx
      .select({
        row: messageLog,
        cursorAt: sql<string>`${messageLog.createdAt}::text`,
        providerName: integrationProviders.name,
        requesterName: users.fullName,
      })
      .from(messageLog)
      .leftJoin(integrationProviders, eq(integrationProviders.id, messageLog.providerId))
      .leftJoin(users, eq(users.id, messageLog.requestedBy))
      .$dynamic();
  }

  private entry(r: {
    row: typeof messageLog.$inferSelect;
    providerName: string | null;
    requesterName: string | null;
  }): MessageLogEntry {
    const m = r.row;
    return {
      id: m.id,
      channel: m.channel,
      to: m.toAddr,
      templateKey: m.templateKey,
      locale: m.locale === 'bn' ? 'bn' : 'en',
      subject: m.subject,
      body: m.body,
      status: m.status,
      provider: m.providerId && r.providerName ? { id: m.providerId, name: r.providerName } : null,
      providerRef: m.providerRef,
      attempts: m.attempts,
      error: m.error,
      entity: m.entity,
      recordId: m.recordId,
      requestedBy:
        m.requestedBy && r.requesterName ? { id: m.requestedBy, fullName: r.requesterName } : null,
      createdAt: m.createdAt.toISOString(),
      sentAt: m.sentAt?.toISOString() ?? null,
    };
  }
}
