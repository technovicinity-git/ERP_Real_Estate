'use client';
// Compare two roles (09 §2.6 #9, wireframe §2.7): permissions and field access side by side,
// differences highlighted, "differences only" by default. The roles come from the URL
// (`?a=&b=`), so a comparison can be shared.
import { useAdminCatalog, useRole, useRoles } from '@nexus/api-client';
import type { GrantBrief, RoleDetail } from '@nexus/contracts';
import { formatMoney } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Breadcrumbs,
  Checkbox,
  cn,
  EmptyState,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useId, useMemo, useState } from 'react';

import { QueryState, SCOPE_KEYS, useLabel } from '../common';
import { compareFields, compareGrants } from './compare-model';

const FIELD_LEVEL_KEYS = {
  hidden: 'admin.fields.hidden',
  mask: 'admin.fields.mask',
  read: 'admin.fields.read',
  edit: 'admin.fields.edit',
} as const;

export function CompareRoles() {
  const { t } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const roles = useRoles();
  const a = params.get('a') ?? '';
  const b = params.get('b') ?? '';
  const pickA = useId();
  const pickB = useId();
  const label = useLabel();

  const choose = (which: 'a' | 'b', id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(which, id);
    router.replace(`${pathname}?${next.toString()}`);
  };
  const options = (roles.data?.items ?? []).filter((r) => !r.isSuperAdmin);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('admin.breadcrumbs')}
            items={[
              { label: t('admin.roles.title'), href: '/admin/roles' },
              { label: t('admin.compare.title') },
            ]}
            linkComponent={Link}
          />
        }
        title={t('admin.compare.title')}
        description={t('admin.compare.description')}
      />
      <QueryState
        isPending={roles.isPending}
        error={roles.error}
        onRetry={() => void roles.refetch()}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['a', a, pickA, t('admin.compare.first')],
              ['b', b, pickB, t('admin.compare.second')],
            ] as const
          ).map(([which, value, id, text]) => (
            <div key={which} className="flex flex-col gap-1.5">
              <span id={id} className="text-sm font-medium">
                {text}
              </span>
              <Select value={value} onValueChange={(v) => choose(which, v)}>
                <SelectTrigger aria-labelledby={id}>
                  <SelectValue placeholder={t('admin.compare.pick')} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {label(r.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
        {a && b ? (
          <Comparison a={a} b={b} />
        ) : (
          <EmptyState title={t('admin.compare.chooseTwo')} headingLevel={2} />
        )}
      </QueryState>
    </div>
  );
}

function Comparison({ a, b }: { a: string; b: string }) {
  const ra = useRole(a);
  const rb = useRole(b);
  const catalog = useAdminCatalog();
  return (
    <QueryState
      isPending={ra.isPending || rb.isPending || catalog.isPending}
      error={ra.error ?? rb.error ?? catalog.error}
      onRetry={() => {
        void ra.refetch();
        void rb.refetch();
      }}
    >
      {ra.data && rb.data && catalog.data ? (
        <CompareTables a={ra.data} b={rb.data} catalog={catalog.data} />
      ) : null}
    </QueryState>
  );
}

function CompareTables({
  a,
  b,
  catalog,
}: {
  a: RoleDetail;
  b: RoleDetail;
  catalog: NonNullable<ReturnType<typeof useAdminCatalog>['data']>;
}) {
  const { t, locale } = useI18n();
  const label = useLabel();
  const [diffOnly, setDiffOnly] = useState(true);
  const grants = useMemo(() => compareGrants(a, b), [a, b]);
  const fields = useMemo(() => compareFields(a, b), [a, b]);
  const labels = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of catalog.modules) {
      for (const p of [...m.entities.flatMap((e) => e.permissions), ...m.resources]) {
        map.set(p.key, label(p.label));
      }
    }
    return map;
  }, [catalog, label]);
  const shownGrants = diffOnly ? grants.filter((g) => !g.same) : grants;
  const shownFields = diffOnly ? fields.filter((f) => !f.same) : fields;
  const differences = grants.filter((g) => !g.same).length + fields.filter((f) => !f.same).length;

  const grant = (g: GrantBrief | null) =>
    g ? (
      <span className="flex flex-col">
        <span>{t(SCOPE_KEYS[g.scope])}</span>
        {g.amountLimit ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {t('admin.roles.upTo')} {formatMoney(g.amountLimit, { locale })}
          </span>
        ) : null}
        {g.restricted ? (
          <span className="text-xs text-muted-foreground">{t('admin.restrict.badge')}</span>
        ) : null}
      </span>
    ) : (
      <span className="text-muted-foreground">{t('admin.compare.notGranted')}</span>
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm">
          {differences
            ? t('admin.compare.differences', { count: differences })
            : t('admin.compare.identical')}
        </p>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={diffOnly} onCheckedChange={(on) => setDiffOnly(on === true)} />
          {t('admin.compare.diffOnly')}
        </label>
      </div>
      <section className="flex flex-col gap-2" aria-labelledby="compare-permissions">
        <h2 id="compare-permissions" className="text-base font-semibold">
          {t('admin.roles.tab.permissions')}
        </h2>
        {shownGrants.length ? (
          <div className="relative overflow-x-auto rounded-card border bg-surface">
            <Table aria-labelledby="compare-permissions">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.compare.permission')}</TableHead>
                  <TableHead scope="col">{label(a.name)}</TableHead>
                  <TableHead scope="col">{label(b.name)}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownGrants.map((g) => (
                  <TableRow key={g.key} className={cn(!g.same && 'bg-warning-subtle/40')}>
                    <TableCell>
                      <span className="block">{labels.get(g.key) ?? g.key}</span>
                      <span className="font-mono text-xs text-muted-foreground">{g.key}</span>
                      {!g.same ? (
                        <span className="sr-only">{t('admin.compare.different')}</span>
                      ) : null}
                    </TableCell>
                    <TableCell>{grant(g.a)}</TableCell>
                    <TableCell>{grant(g.b)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('admin.compare.noneHere')}</p>
        )}
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="compare-fields">
        <h2 id="compare-fields" className="text-base font-semibold">
          {t('admin.roles.tab.fields')}
        </h2>
        {shownFields.length ? (
          <div className="relative overflow-x-auto rounded-card border bg-surface">
            <Table aria-labelledby="compare-fields">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.compare.field')}</TableHead>
                  <TableHead scope="col">{label(a.name)}</TableHead>
                  <TableHead scope="col">{label(b.name)}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shownFields.map((f) => (
                  <TableRow
                    key={`${f.entity}.${f.field}`}
                    className={cn(!f.same && 'bg-warning-subtle/40')}
                  >
                    <TableCell className="font-mono text-xs">
                      {f.entity}.{f.field}
                    </TableCell>
                    <TableCell>{t(FIELD_LEVEL_KEYS[f.a ?? 'edit'])}</TableCell>
                    <TableCell>{t(FIELD_LEVEL_KEYS[f.b ?? 'edit'])}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('admin.compare.noneHere')}</p>
        )}
      </section>
    </div>
  );
}
