// Mock of the P1-10 admin APIs (providers, templates, message log) for browser flows. Uses the
// real presets, template renderer and validator from @nexus/core-messaging's pure parts; erp-api's
// own tests cover delivery, sealing and the database.
import type {
  CreateProviderRequest,
  MessageLogEntry,
  MessageTemplateView,
  ProviderView,
  UpdateProviderRequest,
} from '@nexus/contracts';
import type { Route } from '@playwright/test';

import { PROVIDER_PRESETS } from '../../../packages/core-messaging/src/presets';
import { renderTemplate, validateTemplate } from '../../../packages/core-messaging/src/template';

const NOW = '2026-12-04T06:00:00.000Z';
let seq = 0;
const newId = () => `0190f5a2-0000-7000-8000-${String(0x6e00 + ++seq).padStart(12, '0')}`;

const RECEIPT_VARS: Record<string, string> = {
  customerName: 'Rahim Uddin',
  amount: '500000',
  receiptNo: 'MR-2026-27-00042',
};

function receiptTemplate(): MessageTemplateView {
  const sms = (locale: 'en' | 'bn', body: string) => ({
    channel: 'sms' as const,
    locale,
    subject: null,
    body,
    custom: false,
    defaultSubject: null,
    defaultBody: body,
    version: null,
  });
  return {
    key: 're.collection_receipt',
    label: { en: 'Payment received', bn: 'টাকা গ্রহণ' },
    module: 'real_estate',
    variables: [
      { name: 'customerName', label: { en: 'Customer', bn: 'গ্রাহক' }, example: 'Rahim Uddin' },
      { name: 'amount', label: { en: 'Amount', bn: 'টাকার পরিমাণ' }, example: '500000' },
      {
        name: 'receiptNo',
        label: { en: 'Receipt no.', bn: 'রসিদ নং' },
        example: 'MR-2026-27-00042',
      },
    ],
    texts: [
      sms('en', 'Dear {{customerName}}, we received {{amount|money}} (receipt {{receiptNo}}).'),
      sms('bn', 'প্রিয় {{customerName}}, {{amount|money}} পেয়েছি (রসিদ {{receiptNo}})।'),
    ],
  };
}

export class MockMessaging {
  readonly providers: ProviderView[] = [];
  /** Secret values as saved (to check write-only behaviour). */
  readonly secrets = new Map<string, Record<string, string>>();
  templates: MessageTemplateView[] = [receiptTemplate()];
  readonly log: MessageLogEntry[] = [];

  seedLog() {
    const base = {
      channel: 'sms' as const,
      templateKey: 're.collection_receipt',
      locale: 'en' as const,
      subject: null,
      body: 'Dear Rahim Uddin, we received Tk 5,00,000.00 (receipt MR-2026-27-00042).',
      provider: null,
      providerRef: null,
      entity: null,
      recordId: null,
      requestedBy: null,
      createdAt: NOW,
    };
    this.log.push(
      {
        ...base,
        id: newId(),
        to: '+8801712345678',
        status: 'sent',
        attempts: 1,
        error: null,
        sentAt: NOW,
      },
      {
        ...base,
        id: newId(),
        to: '+8801812345678',
        status: 'failed',
        attempts: 3,
        error: 'HTTP 503',
        sentAt: null,
      },
    );
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private secretNames(p: { kind: string; config: Record<string, unknown> }): string[] {
    if (p.kind === 'smtp') return ['password'];
    const auth = (p.config['auth'] as { type?: string } | undefined)?.type ?? 'none';
    const byAuth: Record<string, string[]> = {
      basic: ['password'],
      bearer: ['token'],
      header: ['apiKey'],
      query: ['apiKey'],
    };
    return [
      ...new Set([
        ...(byAuth[auth] ?? []),
        ...((p.config['secretNames'] as string[] | undefined) ?? []),
      ]),
    ];
  }

  private view(p: ProviderView): ProviderView {
    const saved = this.secrets.get(p.id) ?? {};
    return {
      ...p,
      secrets: Object.fromEntries(this.secretNames(p).map((n) => [n, { set: Boolean(saved[n]) }])),
    };
  }

  private applySecrets(id: string, update: Record<string, string | null> | undefined) {
    const saved = { ...(this.secrets.get(id) ?? {}) };
    for (const [k, v] of Object.entries(update ?? {})) {
      if (v === null) delete saved[k];
      else if (v) saved[k] = v;
    }
    this.secrets.set(id, saved);
  }

  async handle(route: Route, method: string, path: string, body: unknown): Promise<void> {
    const parts = path.split('/').filter(Boolean);
    // ---------------------------------------------------------------- providers
    if (path === '/admin/integrations/presets') {
      return this.json(route, 200, {
        items: PROVIDER_PRESETS.map((p) => ({ ...p, verify: 'verify' in p ? p.verify : false })),
      });
    }
    if (parts[1] === 'integrations' && parts[2] === 'providers') {
      const id = parts[3];
      if (method === 'GET' && !id) {
        return this.json(route, 200, {
          items: this.providers.map((p) => this.view(p)),
          emailFallback: true,
        });
      }
      if (method === 'POST' && !id) {
        const b = body as CreateProviderRequest;
        const url = typeof b.config['url'] === 'string' ? b.config['url'] : '';
        if (b.channel === 'sms' && !/^https?:\/\//.test(url)) {
          return this.json(route, 400, {
            error: {
              code: 'VALIDATION_FAILED',
              message: 'invalid',
              details: [{ path: 'config.url', code: 'invalid_format', message: 'Invalid URL' }],
              requestId: 'req_e2e',
            },
          });
        }
        const p: ProviderView = {
          id: newId(),
          version: 1,
          channel: b.channel,
          name: b.name,
          kind: b.channel === 'email' ? 'smtp' : 'http',
          preset: b.preset ?? null,
          config: b.config,
          secrets: {},
          priority: this.providers.filter((x) => x.channel === b.channel).length + 1,
          enabled: b.enabled ?? true,
          updatedAt: NOW,
        };
        this.providers.push(p);
        this.applySecrets(p.id, b.secrets);
        return this.json(route, 201, { provider: this.view(p) });
      }
      const index = this.providers.findIndex((p) => p.id === id);
      const current = this.providers[index];
      if (!current)
        return this.json(route, 404, {
          error: { code: 'NOT_FOUND', message: 'x', requestId: 'r' },
        });
      if (method === 'PATCH') {
        const b = body as UpdateProviderRequest;
        const next = {
          ...current,
          version: current.version + 1,
          ...(b.name !== undefined ? { name: b.name } : {}),
          ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
          ...(b.priority !== undefined ? { priority: b.priority } : {}),
          ...(b.config ? { config: b.config } : {}),
        };
        this.providers[index] = next;
        this.providers.sort((a, z) => a.priority - z.priority);
        this.applySecrets(current.id, b.secrets);
        return this.json(route, 200, { provider: this.view(next) });
      }
      if (method === 'DELETE') {
        this.providers.splice(index, 1);
        return route.fulfill({ status: 204 });
      }
      if (method === 'POST' && parts[4] === 'test') {
        const entry: MessageLogEntry = {
          id: newId(),
          channel: current.channel,
          to: (body as { to: string }).to,
          templateKey: 'core.test_message',
          locale: 'en',
          subject: null,
          body: `Nexus ERP test via ${current.name}.`,
          status: 'sent',
          provider: { id: current.id, name: current.name },
          providerRef: 'G-1',
          attempts: 1,
          error: null,
          entity: null,
          recordId: null,
          requestedBy: null,
          createdAt: NOW,
          sentAt: NOW,
        };
        this.log.unshift(entry);
        return this.json(route, 200, {
          ok: true,
          status: 200,
          error: null,
          response: '{"status":"SUCCESS","id":"G-1"}',
          providerRef: 'G-1',
          durationMs: 120,
          messageId: entry.id,
        });
      }
    }
    // ---------------------------------------------------------------- templates
    if (path === '/admin/message-templates' && method === 'GET') {
      return this.json(route, 200, { items: this.templates });
    }
    if (path === '/admin/message-templates/preview') {
      const b = body as { key: string; channel: string; locale: 'en' | 'bn'; body: string };
      const t = this.templates.find((x) => x.key === b.key)!;
      const problems = validateTemplate(
        b.body,
        t.variables.map((v) => v.name),
      ).map((p) => ({ field: 'body', ...p }));
      if (problems.length)
        return this.json(route, 200, { subject: null, text: null, problems, sms: null });
      const text = renderTemplate(b.body, RECEIPT_VARS, { locale: b.locale, channel: 'sms' });
      return this.json(route, 200, {
        subject: null,
        text,
        problems: [],
        sms: { encoding: b.locale === 'bn' ? 'unicode' : 'gsm', characters: text.length, parts: 1 },
      });
    }
    if (parts[1] === 'message-templates' && parts.length === 5) {
      const [, , key, channel, locale] = parts;
      this.templates = this.templates.map((t) =>
        t.key !== key
          ? t
          : {
              ...t,
              texts: t.texts.map((x) =>
                x.channel !== channel || x.locale !== locale
                  ? x
                  : method === 'PUT'
                    ? {
                        ...x,
                        body: (body as { body: string }).body,
                        custom: true,
                        version: (x.version ?? 0) + 1,
                      }
                    : { ...x, body: x.defaultBody, custom: false, version: null },
              ),
            },
      );
      return this.json(
        route,
        200,
        this.templates.find((t) => t.key === key),
      );
    }
    // ---------------------------------------------------------------- log
    if (path.startsWith('/admin/message-log')) {
      if (method === 'POST' && parts[3] === 'retry') {
        const m = this.log.find((x) => x.id === parts[2])!;
        Object.assign(m, { status: 'queued', attempts: 0, error: null });
        return this.json(route, 200, m);
      }
      const url = new URL(route.request().url());
      const status = url.searchParams.get('status');
      const items = this.log.filter((m) => !status || m.status === status);
      return this.json(route, 200, { items, nextCursor: null });
    }
    return this.json(route, 404, { error: { code: 'NOT_FOUND', message: 'x', requestId: 'r' } });
  }
}
