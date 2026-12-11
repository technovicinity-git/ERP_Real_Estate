'use client';
// Effective permissions (09 §2.6 #7): exactly what the user can do in a company, and why —
// which role, override or delegation grants each key, and which keys a deny override removes.
import { useAdminCompanies, useEffectivePermissions } from '@nexus/api-client';
import type { AdminUserDetail, EffectivePermissionsResponse } from '@nexus/contracts';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DateText,
  EmptyState,
  InlineAlert,
  Input,
  MoneyText,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { QueryState, SCOPE_KEYS, useLabel } from '../common';

type Granted = EffectivePermissionsResponse['granted'][number];

export function EffectiveTab({ user }: { user: AdminUserDetail }) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const companies = useAdminCompanies();
  const defaultCompany =
    user.companies.find((c) => c.isDefault)?.companyId ?? user.companies[0]?.companyId ?? null;
  const [companyId, setCompanyId] = useState<string | null>(defaultCompany);
  const [query, setQuery] = useState('');
  const eff = useEffectivePermissions(user.id, companyId, companyId !== null);
  const companyLabel = useId();
  const searchId = useId();

  const q = query.trim().toLowerCase();
  const granted = (eff.data?.granted ?? []).filter(
    (g) => !q || g.key.includes(q) || label(g.label).toLowerCase().includes(q),
  );

  const source = (s: Granted['grants'][number]['source']) => {
    switch (s.kind) {
      case 'super_admin':
        return t('admin.effective.fromSuperAdmin');
      case 'role':
        return t('admin.effective.fromRole', { role: label(s.roleName) });
      case 'override':
        return t('admin.effective.fromOverride', { reason: s.reason });
      case 'delegation':
        return t('admin.effective.fromDelegation', { role: label(s.roleName), person: s.fromUser });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('admin.user.tab.effective')}</h2>
        </CardTitle>
        <CardDescription>{t('admin.effective.description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-56 flex-col gap-1.5">
            <span id={companyLabel} className="text-sm font-medium">
              {t('admin.user.company')}
            </span>
            <Select value={companyId ?? ''} onValueChange={setCompanyId}>
              <SelectTrigger aria-labelledby={companyLabel}>
                <SelectValue placeholder={t('admin.user.company')} />
              </SelectTrigger>
              <SelectContent>
                {user.companies.map((c) => (
                  <SelectItem key={c.companyId} value={c.companyId}>
                    {companies.data?.items.find((x) => x.id === c.companyId)?.name ?? c.companyId}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-w-56 flex-1 flex-col gap-1.5">
            <label htmlFor={searchId} className="text-sm font-medium">
              {t('admin.effective.search')}
            </label>
            <Input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        {companyId === null ? (
          <InlineAlert tone="info">{t('admin.effective.noCompany')}</InlineAlert>
        ) : (
          <QueryState
            isPending={eff.isPending}
            error={eff.error}
            onRetry={() => void eff.refetch()}
          >
            {eff.data?.isSuperAdmin ? (
              <InlineAlert tone="info">{t('admin.effective.superAdmin')}</InlineAlert>
            ) : null}
            {eff.data?.denied.length ? (
              <section aria-labelledby={`${searchId}-denied`} className="flex flex-col gap-2">
                <h3 id={`${searchId}-denied`} className="text-sm font-semibold">
                  {t('admin.effective.denied')}
                </h3>
                <ul className="flex flex-col gap-1">
                  {eff.data.denied.map((d) => (
                    <li
                      key={d.key}
                      className="rounded-control border border-danger/40 bg-danger-subtle px-3 py-2 text-sm"
                    >
                      <span className="font-medium">{label(d.label)}</span>{' '}
                      <span className="font-mono text-xs">{d.key}</span>
                      <span className="block text-xs">
                        {t('admin.effective.deniedBecause', { reason: d.reason })}
                        {d.expiresAt ? (
                          <>
                            {' · '}
                            {t('admin.overrides.until')}{' '}
                            <DateText value={d.expiresAt} locale={locale} />
                          </>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {t('admin.effective.count', { count: formatNumber(granted.length, { locale }) })}
            </p>
            {granted.length ? (
              <ul className="flex flex-col divide-y rounded-card border">
                {granted.map((g) => (
                  <li key={g.key} className="flex flex-col gap-1 px-3 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{label(g.label)}</span>
                      <span className="font-mono text-xs text-muted-foreground">{g.key}</span>
                      {g.risk === 'high' ? (
                        <StatusBadge tone="danger">{t('admin.roles.highRisk')}</StatusBadge>
                      ) : null}
                    </div>
                    <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                      {g.grants.map((grant, i) => (
                        <li key={i}>
                          {t(SCOPE_KEYS[grant.scope])}
                          {grant.amountLimit ? (
                            <>
                              {' · '}
                              {t('admin.roles.upTo')}{' '}
                              <MoneyText amount={grant.amountLimit} locale={locale} />
                            </>
                          ) : null}
                          {grant.conditional ? ` · ${t('admin.effective.conditional')}` : ''}
                          {grant.timeWindow ? ` · ${t('admin.effective.timeWindow')}` : ''}
                          {' — '}
                          {source(grant.source)}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState headingLevel={3} title={t('admin.effective.none')} />
            )}
          </QueryState>
        )}
      </CardContent>
    </Card>
  );
}
