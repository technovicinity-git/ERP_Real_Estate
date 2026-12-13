// Message templates in platform settings (P1-10, decided 2026-12-04: the client may change the
// wording). Modules declare each template's variables and default EN/BN texts; the client's
// wording is stored per template, channel and language (repository: lock, audit). A wording may
// use only the declared variables; reset = back to the module default.
import {
  AppError,
  type MessageTemplateView,
  type PreviewTemplateRequest,
  PreviewTemplateRequestSchema,
  type PreviewTemplateResponse,
  type SaveTemplateTextRequest,
  SaveTemplateTextRequestSchema,
  type TemplateProblem,
  type TemplateTextView,
} from '@nexus/contracts';
import { exampleVars, renderTemplate, smsSize, validateTemplate } from '@nexus/core-messaging';
import type { MessageTemplateChannel } from '@nexus/core-metadata';
import { defineRepository, messageTemplates, type RepoContext } from '@nexus/db';
import type { Locale } from '@nexus/i18n';
import { and, eq } from 'drizzle-orm';

import type { MessagingService } from './messaging-service.js';

export const templateRepo = defineRepository({
  table: messageTemplates,
  entity: 'core.message_template',
});

const LOCALES: readonly Locale[] = ['en', 'bn'];
const BODY_MAX: Record<MessageTemplateChannel, number> = { email: 5000, sms: 1000, in_app: 500 };

export class TemplatesAdmin {
  constructor(private readonly messaging: MessagingService) {}

  get db() {
    return this.messaging.db;
  }

  async list(repo: RepoContext): Promise<MessageTemplateView[]> {
    const { rows } = await templateRepo.list(repo, { limit: 1000 });
    return this.messaging.templates.map((t) => ({
      key: t.key,
      label: t.label,
      module: t.module,
      variables: t.variables,
      texts: (Object.keys(t.defaults) as MessageTemplateChannel[]).flatMap((channel) =>
        LOCALES.map((locale): TemplateTextView => {
          const def = t.defaults[channel]![locale];
          const own = rows.find(
            (r) => r.templateKey === t.key && r.channel === channel && r.locale === locale,
          );
          return {
            channel,
            locale,
            subject: own ? own.subject : (def.subject ?? null),
            body: own ? own.body : def.body,
            custom: Boolean(own),
            defaultSubject: def.subject ?? null,
            defaultBody: def.body,
            version: own?.version ?? null,
          };
        }),
      ),
    }));
  }

  private problems(
    key: string,
    channel: MessageTemplateChannel,
    subject: string | null,
    body: string,
  ): TemplateProblem[] {
    const template = this.messaging.template(key);
    if (!template.defaults[channel]) {
      throw new AppError('NOT_FOUND', `Template ${key} has no ${channel} text`);
    }
    const names = template.variables.map((v) => v.name);
    const needsSubject = channel !== 'sms';
    return [
      ...(needsSubject
        ? validateTemplate(subject ?? '', names, {
            maxLength: 200,
            required: channel === 'email',
          }).map((p) => ({ field: 'subject' as const, ...p }))
        : []),
      ...validateTemplate(body, names, { maxLength: BODY_MAX[channel] }).map((p) => ({
        field: 'body' as const,
        ...p,
      })),
    ];
  }

  preview(input: PreviewTemplateRequest): PreviewTemplateResponse {
    const body = PreviewTemplateRequestSchema.parse(input);
    const subject = body.channel === 'sms' ? null : body.subject;
    const problems = this.problems(body.key, body.channel, subject, body.body);
    if (problems.length) return { subject: null, text: null, problems, sms: null };
    const vars = exampleVars(this.messaging.template(body.key));
    const opts = { locale: body.locale, channel: body.channel };
    const text = renderTemplate(body.body, vars, opts);
    return {
      subject: subject ? renderTemplate(subject, vars, opts) : null,
      text,
      problems: [],
      sms: body.channel === 'sms' ? smsSize(text) : null,
    };
  }

  async save(
    repo: RepoContext,
    params: { key: string; channel: MessageTemplateChannel; locale: Locale },
    input: SaveTemplateTextRequest,
  ): Promise<MessageTemplateView> {
    const body = SaveTemplateTextRequestSchema.parse(input);
    const subject = params.channel === 'sms' ? null : body.subject;
    const problems = this.problems(params.key, params.channel, subject, body.body);
    if (problems.length) {
      throw new AppError('VALIDATION_FAILED', 'The template text is not valid', {
        details: problems.map((p) => ({
          path: p.field,
          code: p.code,
          message: p.value ? `${p.code}: ${p.value}` : p.code,
        })),
      });
    }
    const current = await this.own(repo, params);
    if (current) {
      if (body.version === undefined) {
        throw new AppError('VERSION_CONFLICT', 'Send the version you edited', {
          details: [
            { path: 'version', code: 'required', message: `Current version ${current.version}` },
          ],
        });
      }
      await templateRepo.update(repo, current.id, body.version, { subject, body: body.body });
    } else {
      await templateRepo.insert(repo, {
        templateKey: params.key,
        channel: params.channel,
        locale: params.locale,
        subject,
        body: body.body,
      });
    }
    return this.one(repo, params.key);
  }

  /** Back to the module default (the client's wording is soft-deleted, audited). */
  async reset(
    repo: RepoContext,
    params: { key: string; channel: MessageTemplateChannel; locale: Locale },
    version: number,
  ): Promise<MessageTemplateView> {
    this.messaging.template(params.key);
    const current = await this.own(repo, params);
    if (!current) throw new AppError('NOT_FOUND', 'This text already uses the default');
    await templateRepo.softDelete(repo, current.id, version);
    return this.one(repo, params.key);
  }

  private async own(
    repo: RepoContext,
    params: { key: string; channel: MessageTemplateChannel; locale: Locale },
  ) {
    const { rows } = await templateRepo.list(repo, {
      where: and(
        eq(messageTemplates.templateKey, params.key),
        eq(messageTemplates.channel, params.channel),
        eq(messageTemplates.locale, params.locale),
      )!,
      limit: 1,
    });
    return rows[0] ?? null;
  }

  private async one(repo: RepoContext, key: string): Promise<MessageTemplateView> {
    return (await this.list(repo)).find((t) => t.key === key)!;
  }
}
