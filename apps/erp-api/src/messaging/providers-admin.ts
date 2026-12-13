// The client's e-mail and SMS providers (platform settings → Integrations, P1-10). Written through
// the repository (lock, soft delete, audit — the sealed secrets only as a fingerprint). Secrets
// are write-only: the API says which are saved, never their values.
import {
  AppError,
  type CreateProviderRequest,
  CreateProviderRequestSchema,
  formatPath,
  type ProviderView,
  type TestProviderResponse,
  type UpdateProviderRequest,
  UpdateProviderRequestSchema,
} from '@nexus/contracts';
import {
  type IntegrationSecretBox,
  KIND_OF_CHANNEL,
  mergeSecrets,
  PROVIDER_PRESETS,
  type ProviderPreset,
  providerSecretNames,
  safeParseProviderConfig,
} from '@nexus/core-messaging';
import { defineRepository, integrationProviders, newId, type RepoContext } from '@nexus/db';
import { getTranslator, type Locale } from '@nexus/i18n';
import { and, asc, eq, isNull, max } from 'drizzle-orm';

import type { MessagingService } from './messaging-service.js';

export const providerRepo = defineRepository({
  table: integrationProviders,
  entity: 'core.integration_provider',
  redactColumns: ['secrets_enc'],
});

type ProviderRow = typeof integrationProviders.$inferSelect;

export class ProvidersAdmin {
  constructor(
    private readonly secrets: IntegrationSecretBox,
    private readonly messaging: MessagingService,
  ) {}

  get db() {
    return this.messaging.db;
  }

  presets(): (ProviderPreset & { verify: boolean })[] {
    return PROVIDER_PRESETS.map((p) => ({ ...p, verify: 'verify' in p ? p.verify : false }));
  }

  async list(repo: RepoContext, channel?: 'email' | 'sms'): Promise<ProviderView[]> {
    const { rows } = await providerRepo.list(repo, {
      ...(channel ? { where: eq(integrationProviders.channel, channel) } : {}),
      orderBy: [
        asc(integrationProviders.channel),
        asc(integrationProviders.priority),
        asc(integrationProviders.createdAt),
      ],
      limit: 200,
    });
    return rows.map((r) => this.view(repo, r));
  }

  async get(repo: RepoContext, id: string): Promise<ProviderView> {
    return this.view(repo, await providerRepo.getById(repo, id));
  }

  async create(repo: RepoContext, input: CreateProviderRequest): Promise<ProviderView> {
    const body = CreateProviderRequestSchema.parse(input);
    const kind = KIND_OF_CHANNEL[body.channel];
    const config = this.parseConfig(kind, body.config);
    const id = newId();
    const priority = body.priority ?? (await this.nextPriority(repo, body.channel));
    const sealed = this.secrets.seal(
      repo.tenantId,
      id,
      this.allowedSecrets(kind, config, mergeSecrets({}, body.secrets)),
    );
    const row = await providerRepo.insert(
      repo,
      {
        channel: body.channel,
        name: body.name,
        kind,
        preset: body.preset,
        config,
        secretsEnc: sealed,
        priority,
        enabled: body.enabled,
      },
      { id },
    );
    return this.view(repo, row);
  }

  async update(repo: RepoContext, id: string, input: UpdateProviderRequest): Promise<ProviderView> {
    const {
      version,
      secrets,
      config: newConfig,
      ...rest
    } = UpdateProviderRequestSchema.parse(input);
    const current = await providerRepo.getById(repo, id);
    const config = newConfig ? this.parseConfig(current.kind, newConfig) : current.config;
    const changes: Parameters<typeof providerRepo.update>[3] = {
      ...(rest.name !== undefined ? { name: rest.name } : {}),
      ...(rest.priority !== undefined ? { priority: rest.priority } : {}),
      ...(rest.enabled !== undefined ? { enabled: rest.enabled } : {}),
      ...(newConfig ? { config } : {}),
    };
    // Re-seal only when secrets change, or when the setup no longer needs some of them.
    if (secrets !== undefined || newConfig) {
      const saved = this.secrets.open(repo.tenantId, id, current.secretsEnc);
      const merged = this.allowedSecrets(current.kind, config, mergeSecrets(saved, secrets));
      if (JSON.stringify(merged) !== JSON.stringify(saved)) {
        changes.secretsEnc = this.secrets.seal(repo.tenantId, id, merged);
      }
    }
    return this.view(repo, await providerRepo.update(repo, id, version, changes));
  }

  async remove(repo: RepoContext, id: string, version: number): Promise<void> {
    await providerRepo.softDelete(repo, id, version);
  }

  /** Sends the test message through this provider only, now; logged like any message. */
  async test(
    repo: RepoContext,
    id: string,
    to: string,
    locale: Locale,
  ): Promise<TestProviderResponse> {
    const provider = await providerRepo.getById(repo, id);
    const t = await getTranslator(locale);
    const { id: messageId, outcome } = await this.messaging.sendNow(
      repo.tenantId,
      {
        channel: provider.channel,
        to,
        template: 'core.test_message',
        vars: { provider: provider.name, app: t('app.name') },
        locale,
      },
      { requestedBy: repo.userId, companyId: repo.companyId, onlyProviderId: id },
    );
    return {
      ok: outcome.status === 'sent',
      status: outcome.last?.status ?? null,
      error: outcome.error,
      response: outcome.last?.response ?? null,
      providerRef: outcome.providerRef,
      durationMs: outcome.last?.durationMs ?? 0,
      messageId,
    };
  }

  // ------------------------------------------------------------------ helpers

  private parseConfig(kind: 'smtp' | 'http', config: unknown): Record<string, unknown> {
    const parsed = safeParseProviderConfig(kind, config);
    if (!parsed.success) {
      throw new AppError('VALIDATION_FAILED', 'Some settings are invalid', {
        details: parsed.error.issues.map((i) => ({
          path: formatPath(['config', ...i.path]),
          code: i.code,
          message: i.message,
        })),
      });
    }
    return parsed.data;
  }

  /** Only the secret fields the setup uses are kept. */
  private allowedSecrets(kind: 'smtp' | 'http', config: unknown, values: Record<string, string>) {
    const names = new Set(providerSecretNames(kind, config));
    return Object.fromEntries(Object.entries(values).filter(([k]) => names.has(k)));
  }

  private async nextPriority(repo: RepoContext, channel: 'email' | 'sms'): Promise<number> {
    const [row] = await repo.tx
      .select({ p: max(integrationProviders.priority) })
      .from(integrationProviders)
      .where(
        and(eq(integrationProviders.channel, channel), isNull(integrationProviders.deletedAt)),
      );
    return Math.min((row?.p ?? 0) + 1, 99);
  }

  private view(repo: RepoContext, row: ProviderRow): ProviderView {
    const saved = this.secrets.open(repo.tenantId, row.id, row.secretsEnc);
    const names = providerSecretNames(row.kind, row.config);
    return {
      id: row.id,
      version: row.version,
      channel: row.channel,
      name: row.name,
      kind: row.kind,
      preset: row.preset,
      config: row.config,
      secrets: Object.fromEntries(names.map((n) => [n, { set: Boolean(saved[n]) }])),
      priority: row.priority,
      enabled: row.enabled,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
