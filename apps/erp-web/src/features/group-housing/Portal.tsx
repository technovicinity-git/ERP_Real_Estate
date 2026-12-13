'use client';
// Member portal (P5b-12, wireframe gh-member-portal): its own frame (no office shell) — phone
// first, bottom tab bar on phones and top navigation from tablets; Home (next installment,
// apartment, progress, recent payments), Installments (schedule, ledger, receipts), a printable
// receipt, Apartment (entitlement, allocation, the lottery's commitment), Progress and Account
// (own contact details). The invitation page sets the first password. Every figure is the
// signed-in member's own; the office's "Portal access" card invites and disables members.
import {
  isApiError,
  useAcceptInvitation,
  useCan,
  useDisablePortal,
  useInvitePortal,
  useLogin,
  useLogout,
  useMe,
  usePortalAccess,
  usePortalAccount,
  usePortalApartment,
  usePortalHome,
  usePortalInstallments,
  usePortalProgress,
  usePortalReceipt,
  useUpdatePortalAccount,
} from '@nexus/api-client';
import { formatDate, formatDateTime, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  type RegisteredComponentProps,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';

import { LanguageToggle } from '../shell/LanguageToggle';
import { useShellData } from '../shell/use-shell-data';
import { monthLabel } from './Planning';

const TABS: { href: string; label: MessageKey }[] = [
  { href: '/portal', label: 'portal.tab.home' },
  { href: '/portal/installments', label: 'portal.tab.installments' },
  { href: '/portal/apartment', label: 'portal.tab.apartment' },
  { href: '/portal/account', label: 'portal.tab.account' },
];

/** The portal frame: members only (office users are sent back to the office). */
export function PortalShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();
  const logout = useLogout();
  const { branding } = useShellData();
  const kind = me.data?.user.kind;
  useEffect(() => {
    if (kind === 'staff') router.replace('/');
  }, [kind, router]);
  const signOut = () =>
    logout.mutate(undefined, { onSettled: () => window.location.assign('/login?signedOut=1') });
  return (
    <div className="flex min-h-dvh flex-col bg-surface-muted">
      <a href="#main" className="sr-only focus:not-sr-only">
        {t('shell.skipToContent')}
      </a>
      <header className="sticky top-0 z-20 border-b bg-surface">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-2">
          <span className="font-semibold">{branding.name}</span>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <Button type="button" variant="ghost" size="sm" onClick={signOut}>
              {t('portal.signOut')}
            </Button>
          </div>
        </div>
        <nav aria-label={t('portal.nav')} className="mx-auto hidden max-w-4xl gap-1 px-4 md:flex">
          {TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={pathname === tab.href ? 'page' : undefined}
              className={`px-3 py-2 text-sm ${pathname === tab.href ? 'border-b-2 border-primary font-medium' : 'text-muted-foreground'}`}
            >
              {t(tab.label)}
            </Link>
          ))}
        </nav>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-4xl flex-1 px-4 pt-4 pb-24 outline-none md:pb-8"
      >
        {me.isPending ? <Skeleton className="h-40 w-full" /> : kind === 'member' ? children : null}
      </main>
      <nav
        aria-label={t('portal.nav')}
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t bg-surface md:hidden"
      >
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={pathname === tab.href ? 'page' : undefined}
            className={`flex min-h-12 items-center justify-center px-1 text-center text-xs ${pathname === tab.href ? 'font-semibold text-primary' : 'text-muted-foreground'}`}
          >
            {t(tab.label)}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Card({ title, children, href }: { title: string; children: ReactNode; href?: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-card border bg-surface p-4">
      <h2 className="flex items-center justify-between gap-2 font-semibold">
        {title}
        {href ? (
          <Link href={href} className="text-sm font-normal underline underline-offset-2">
            ▸
          </Link>
        ) : null}
      </h2>
      {children}
    </section>
  );
}

function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useI18n();
  return (
    <EmptyState
      headingLevel={1}
      title={
        isApiError(error) && error.code === 'NOT_FOUND'
          ? t('entity.notFound.title')
          : t('state.error.title')
      }
      description={isApiError(error) ? error.message : t('errors.network')}
      action={
        <Button type="button" variant="outline" onClick={retry}>
          {t('state.error.retry')}
        </Button>
      }
    />
  );
}

const Loading = () => (
  <div aria-busy="true" className="flex flex-col gap-3">
    <Skeleton className="h-28 w-full" />
    <Skeleton className="h-28 w-full" />
  </div>
);

export function PortalHomePage() {
  const { t, locale } = useI18n();
  const home = usePortalHome();
  if (home.isPending) return <Loading />;
  if (home.error || !home.data)
    return <Failed error={home.error} retry={() => void home.refetch()} />;
  const h = home.data;
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const overdue = Number(h.overdue.amount) > 0;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">
        {t('portal.hello', {
          name: locale === 'bn' && h.member.nameBn ? h.member.nameBn : h.member.name,
        })}
      </h1>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t('portal.next')}>
          {!h.hasPlan ? (
            <p className="text-sm text-muted-foreground">{t('portal.noPlan')}</p>
          ) : (
            <>
              {overdue ? (
                <InlineAlert tone="danger">
                  {t('portal.overdue', {
                    amount: formatMoney(h.overdue.amount, { locale }),
                    months: h.overdue.months,
                  })}
                </InlineAlert>
              ) : null}
              {h.next ? (
                <p className="text-lg font-semibold">
                  {money(h.next.amount)}{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    {t('portal.dueIn', { month: monthLabel(h.next.month, locale) })}
                  </span>
                </p>
              ) : (
                <p className="text-sm">{t('portal.allPaid')}</p>
              )}
              <p className="text-sm text-muted-foreground">
                {t('portal.paidSoFar', { amount: formatMoney(h.paidSoFar, { locale }) })}
              </p>
              {h.onlinePayment ? (
                <Button type="button">{t('portal.payNow')}</Button>
              ) : (
                <p className="text-xs text-muted-foreground">{t('portal.payAtOffice')}</p>
              )}
            </>
          )}
        </Card>
        <Card title={t('portal.myApartment')} href="/portal/apartment">
          <p className="text-sm">
            {h.apartment.status === 'not_allocated'
              ? t('portal.notAllocated')
              : t(h.apartment.status === 'handed_over' ? 'portal.handedOver' : 'portal.allotted', {
                  units: h.apartment.units.join(', '),
                })}
          </p>
        </Card>
        <Card title={t('portal.progress')} href="/portal/progress">
          {h.progress ? (
            <>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={h.progress.total || 1}
                aria-valuenow={h.progress.reached}
                aria-label={t('portal.milestones', {
                  reached: h.progress.reached,
                  total: h.progress.total,
                })}
                className="h-3 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full bg-success"
                  style={{
                    width: `${h.progress.total ? (h.progress.reached / h.progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <p className="text-sm">
                {t('portal.milestones', { reached: h.progress.reached, total: h.progress.total })}
              </p>
              <p className="text-sm text-muted-foreground">
                {t('portal.nowNext', { now: h.progress.now ?? '—', next: h.progress.next ?? '—' })}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('portal.noProject')}</p>
          )}
        </Card>
        <Card title={t('portal.recent')} href="/portal/installments">
          {h.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('portal.noPayments')}</p>
          ) : (
            <ul className="flex flex-col divide-y text-sm">
              {h.recent.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <span>
                    {formatDate(r.date, { locale })} · {money(r.amount)}
                  </span>
                  <Link href={`/portal/receipts/${r.id}`} className="underline underline-offset-2">
                    {t('portal.receipt')}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

const ROW_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  paid: 'success',
  partial: 'warning',
  overdue: 'danger',
  due: 'info',
  upcoming: 'neutral',
};
const ROW_LABEL: Record<string, MessageKey> = {
  paid: 'portal.stPaid',
  partial: 'portal.stPartial',
  overdue: 'portal.stOverdue',
  due: 'portal.stDue',
  upcoming: 'portal.stUpcoming',
};

export function PortalInstallmentsPage() {
  const { t, locale } = useI18n();
  const data = usePortalInstallments();
  const [view, setView] = useState<'schedule' | 'ledger'>('schedule');
  const [year, setYear] = useState<string>('');
  if (data.isPending) return <Loading />;
  if (data.error || !data.data)
    return <Failed error={data.error} retry={() => void data.refetch()} />;
  const d = data.data;
  const years = [...new Set(d.rows.map((r) => r.month.slice(0, 4)))];
  const shownYear =
    year || years.find((y) => y === new Date().getFullYear().toString()) || years[0] || '';
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('portal.tab.installments')}</h1>
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {(
          [
            ['portal.sumDue', d.summary.dueToDate],
            ['portal.sumPaid', d.summary.paid],
            ['portal.sumOverdue', d.summary.overdue],
            ['portal.sumScheduled', d.summary.scheduled],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-card border bg-surface p-3">
            <dt className="text-xs text-muted-foreground">{t(k)}</dt>
            <dd className="font-semibold tabular-nums">{money(v)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('portal.view')}>
        {(['schedule', 'ledger'] as const).map((v) => (
          <Button
            key={v}
            type="button"
            size="sm"
            variant={view === v ? 'default' : 'outline'}
            aria-pressed={view === v}
            onClick={() => setView(v)}
          >
            {t(v === 'schedule' ? 'portal.schedule' : 'portal.ledger')}
          </Button>
        ))}
        {view === 'schedule' && years.length > 1 ? (
          <label className="ms-auto flex items-center gap-2 text-sm">
            {t('portal.year')}
            <select
              className="h-9 rounded-control border bg-background px-2"
              value={shownYear}
              onChange={(e) => setYear(e.target.value)}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {view === 'schedule' ? (
        d.rows.length === 0 ? (
          <p className="rounded-card border bg-surface p-3 text-sm text-muted-foreground">
            {t('portal.noPlan')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-card border bg-surface">
            {d.rows
              .filter((r) => r.month.startsWith(shownYear))
              .map((r, i) => (
                <li
                  key={`${r.month}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
                >
                  <span>
                    {monthLabel(r.month, locale)}
                    {r.kind !== 'plan' ? (
                      <span className="ms-1 text-xs text-muted-foreground">
                        ({t(r.kind === 'takeover' ? 'portal.takeover' : 'portal.extraCall')})
                      </span>
                    ) : null}
                  </span>
                  <span className="flex items-center gap-2 tabular-nums">
                    {money(r.amount)}
                    <StatusBadge tone={ROW_TONE[r.status] ?? 'neutral'}>
                      {t(ROW_LABEL[r.status] ?? 'portal.stUpcoming')}
                    </StatusBadge>
                  </span>
                </li>
              ))}
          </ul>
        )
      ) : d.ledger.length === 0 ? (
        <p className="rounded-card border bg-surface p-3 text-sm text-muted-foreground">
          {t('portal.noPayments')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-card border bg-surface">
          {d.ledger.map((e, i) => (
            <li key={i} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <span>
                {formatDate(e.date, { locale })} · {e.docNo}
              </span>
              <span className="tabular-nums">
                {Number(e.credit) > 0 ? money(e.credit) : <>−{money(e.debit)}</>} ·{' '}
                {t('portal.balance')} {money(e.balance)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="receipts-h" className="flex flex-col gap-2">
        <h2 id="receipts-h" className="font-semibold">
          {t('portal.receipts')}
        </h2>
        {d.deposits.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('portal.noPayments')}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-card border bg-surface">
            {d.deposits.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span>
                  {formatDate(r.date, { locale })} · {r.docNo} · {money(r.amount)}
                  {r.status === 'cancelled' ? (
                    <span className="ms-1 text-danger">({t('portal.cancelled')})</span>
                  ) : null}
                </span>
                <Link href={`/portal/receipts/${r.id}`} className="underline underline-offset-2">
                  {t('portal.receipt')}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function PortalReceiptPage({ id }: { id: string }) {
  const { t, locale } = useI18n();
  const r = usePortalReceipt(id);
  if (r.isPending) return <Loading />;
  if (r.error || !r.data) return <Failed error={r.error} retry={() => void r.refetch()} />;
  const d = r.data;
  return (
    <article className="flex flex-col gap-3 rounded-card border bg-surface p-4 print:border-0">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b pb-2">
        <div>
          <p className="font-semibold">{d.company.name}</p>
          <p className="text-sm text-muted-foreground">{d.project.name}</p>
        </div>
        <h1 className="text-lg font-semibold">{t('portal.receiptTitle')}</h1>
      </header>
      {d.status === 'cancelled' ? (
        <InlineAlert tone="danger">{t('portal.cancelled')}</InlineAlert>
      ) : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('portal.receiptNo')}</dt>
        <dd>{d.docNo}</dd>
        <dt className="text-muted-foreground">{t('portal.date')}</dt>
        <dd>{formatDate(d.date, { locale })}</dd>
        <dt className="text-muted-foreground">{t('portal.from')}</dt>
        <dd>
          {d.member.memberNo} · {d.member.name}
        </dd>
        <dt className="text-muted-foreground">{t('portal.amount')}</dt>
        <dd className="font-semibold">
          <MoneyText amount={d.amount} locale={locale} />
        </dd>
        {d.chequeNo ? (
          <>
            <dt className="text-muted-foreground">{t('portal.cheque')}</dt>
            <dd>
              {d.chequeNo}
              {d.bankName ? ` · ${d.bankName}` : ''}
            </dd>
          </>
        ) : null}
        {d.voucherNo ? (
          <>
            <dt className="text-muted-foreground">{t('portal.voucher')}</dt>
            <dd>{d.voucherNo}</dd>
          </>
        ) : null}
      </dl>
      {d.allocations.length ? (
        <ul className="text-sm">
          {d.allocations.map((a) => (
            <li key={a.month}>
              {t('portal.pays', {
                month: monthLabel(a.month, locale),
                amount: formatMoney(a.amount, { locale }),
              })}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2 print:hidden">
        <Button type="button" onClick={() => window.print()}>
          {t('portal.printReceipt')}
        </Button>
        <Button asChild variant="outline">
          <Link href="/portal/installments">{t('portal.back')}</Link>
        </Button>
      </div>
    </article>
  );
}

export function PortalApartmentPage() {
  const { t, locale } = useI18n();
  const a = usePortalApartment();
  if (a.isPending) return <Loading />;
  if (a.error || !a.data) return <Failed error={a.error} retry={() => void a.refetch()} />;
  const d = a.data;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('portal.tab.apartment')}</h1>
      {d.allocations.length ? (
        d.allocations.map((x) => (
          <Card
            key={x.unitCode}
            title={t('portal.apartmentOf', { unit: x.unitCode, project: x.project })}
          >
            <p className="text-sm">
              {t('portal.aptLine', { floor: x.floor ?? '—', type: x.type, size: x.sizeSft ?? '—' })}
            </p>
            <StatusBadge tone={x.status === 'handed_over' ? 'success' : 'info'}>
              {x.status === 'handed_over' && x.handedOverOn
                ? t('portal.handedOverOn', { date: formatDate(x.handedOverOn, { locale }) })
                : t('portal.awaitingHandover')}
            </StatusBadge>
          </Card>
        ))
      ) : (
        <Card title={t('portal.myApartment')}>
          <p className="text-sm">{t('portal.notAllocated')}</p>
          {d.entitlements.map((e) => (
            <p key={e.project} className="text-sm text-muted-foreground">
              {t('portal.entitlement', { project: e.project, units: e.units, type: e.type ?? '—' })}
            </p>
          ))}
        </Card>
      )}
      {d.draws.map((dr) => (
        <Card key={dr.docNo} title={t('portal.lottery', { no: dr.docNo })}>
          {dr.seedHash ? (
            <>
              <p className="text-sm">{t('portal.hash')}</p>
              <code className="break-all rounded bg-muted p-2 font-mono text-xs" lang="en">
                {dr.seedHash}
              </code>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('portal.lotteryPlanned')}</p>
          )}
          {dr.seed ? (
            <>
              <p className="text-sm">{t('portal.seed')}</p>
              <code className="break-all rounded bg-muted p-2 font-mono text-xs" lang="en">
                {dr.seed}
              </code>
              <p className={dr.verified ? 'text-sm text-success' : 'text-sm text-danger'}>
                {t(dr.verified ? 'portal.verified' : 'portal.notVerified')}
              </p>
            </>
          ) : null}
        </Card>
      ))}
    </div>
  );
}

export function PortalProgressPage() {
  const { t, locale } = useI18n();
  const p = usePortalProgress();
  if (p.isPending) return <Loading />;
  if (p.error || !p.data) return <Failed error={p.error} retry={() => void p.refetch()} />;
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('portal.progress')}</h1>
      {p.data.projects.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('portal.noProject')}</p>
      ) : null}
      {p.data.projects.map((x) => (
        <Card key={x.project.id} title={x.project.name}>
          <p className="text-sm">
            {t('portal.taskCounts', {
              done: x.tasks.done,
              inProgress: x.tasks.inProgress,
              planned: x.tasks.planned + x.tasks.funded,
            })}
          </p>
          {x.now.length ? (
            <p className="text-sm">{t('portal.now', { list: x.now.join(', ') })}</p>
          ) : null}
          {x.next.length ? (
            <p className="text-sm text-muted-foreground">
              {t('portal.nextUp', { list: x.next.join(', ') })}
            </p>
          ) : null}
          <ol className="flex flex-col gap-1 text-sm">
            {x.milestones.map((m) => (
              <li key={m.name}>
                <span aria-hidden>{m.reachedOn ? '✓' : '○'}</span> {m.name} ·{' '}
                {m.reachedOn
                  ? t('portal.reached', { date: formatDate(m.reachedOn, { locale }) })
                  : t('portal.planned', { date: formatDate(m.plannedDate, { locale }) })}
              </li>
            ))}
          </ol>
        </Card>
      ))}
    </div>
  );
}

export function PortalAccountPage() {
  const { t, locale } = useI18n();
  const acc = usePortalAccount();
  const save = useUpdatePortalAccount();
  const [v, setV] = useState<Record<string, string> | null>(null);
  if (acc.isPending) return <Loading />;
  if (acc.error || !acc.data) return <Failed error={acc.error} retry={() => void acc.refetch()} />;
  const a = acc.data;
  const values = v ?? { phone: a.phone ?? '', email: a.email ?? '', address: a.address ?? '' };
  const errors: Record<string, string> = {};
  if (isApiError(save.error)) for (const d of save.error.details ?? []) errors[d.path] = d.message;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        phone: values['phone']?.trim() || null,
        email: values['email']?.trim() || null,
        address: values['address']?.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success(t('portal.saved'));
          setV(null);
        },
      },
    );
  };
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('portal.tab.account')}</h1>
      <Card title={`${a.memberNo} · ${a.name}`}>
        <p className="text-sm">{t('portal.units', { n: a.units })}</p>
        {a.groups.map((g) => (
          <p key={g.code} className="text-sm text-muted-foreground">
            {t('portal.group', { code: g.code, name: g.name, land: g.land })}
          </p>
        ))}
        {a.purchases.map((p) => (
          <p key={p.docNo} className="text-sm text-muted-foreground">
            {t('portal.purchase', {
              no: p.docNo,
              date: formatDate(p.date, { locale }),
              land: p.land,
              units: p.units,
              amount: formatMoney(p.price, { locale }),
            })}
          </p>
        ))}
        <p className="text-xs text-muted-foreground">{t('portal.askOffice')}</p>
      </Card>
      <form
        onSubmit={submit}
        noValidate
        className="flex flex-col gap-3 rounded-card border bg-surface p-4"
      >
        <h2 className="font-semibold">{t('portal.contact')}</h2>
        <FormField label={t('portal.phone')} error={errors['phone']}>
          {(p) => (
            <Input
              {...p}
              type="tel"
              inputMode="tel"
              value={values['phone']}
              onChange={(e) => setV({ ...values, phone: e.target.value })}
            />
          )}
        </FormField>
        <FormField label={t('portal.email')} error={errors['email']}>
          {(p) => (
            <Input
              {...p}
              type="email"
              value={values['email']}
              onChange={(e) => setV({ ...values, email: e.target.value })}
            />
          )}
        </FormField>
        <FormField label={t('portal.address')} error={errors['address']}>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              value={values['address']}
              onChange={(e) => setV({ ...values, address: e.target.value })}
            />
          )}
        </FormField>
        {save.error && !Object.keys(errors).length ? (
          <InlineAlert tone="danger">
            {isApiError(save.error) ? save.error.message : t('errors.network')}
          </InlineAlert>
        ) : null}
        <Button type="submit" disabled={save.isPending || !v} className="self-start">
          {save.isPending ? t('admin.saving') : t('portal.save')}
        </Button>
      </form>
    </div>
  );
}

/** The invitation link: set the first password, then sign in and open the portal. */
export function InviteAcceptPage() {
  const { t } = useI18n();
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const accept = useAcceptInvitation();
  const login = useLogin();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    accept.mutate(
      { token, password },
      {
        onSuccess: ({ username }) =>
          login.mutate(
            { username, password },
            { onSuccess: () => window.location.assign('/portal') },
          ),
      },
    );
  };
  if (!token) return <InlineAlert tone="danger">{t('portal.inviteExpired')}</InlineAlert>;
  const error = accept.error && isApiError(accept.error) ? accept.error.message : null;
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('portal.welcome')}</h1>
      <p className="text-sm text-muted-foreground">{t('portal.setPassword')}</p>
      <FormField
        label={t('portal.newPassword')}
        hint={t('portal.passwordRules')}
        error={accept.error && !error ? t('errors.network') : undefined}
      >
        {(p) => (
          <Input
            {...p}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </FormField>
      <FormField
        label={t('portal.repeatPassword')}
        error={mismatch ? t('portal.mismatch') : undefined}
      >
        {(p) => (
          <Input
            {...p}
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        )}
      </FormField>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <Button type="submit" disabled={accept.isPending || login.isPending || !password}>
        {accept.isPending || login.isPending ? t('admin.saving') : t('portal.start')}
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------- office: portal access card

/** `gh.PortalAccess` on the member form: invite / resend / disable the member's portal account. */
export function PortalAccessCard({ record }: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const memberId = typeof record['id'] === 'string' ? record['id'] : null;
  const access = usePortalAccess(memberId);
  const canInvite = useCan('gh.member.update');
  const invite = useInvitePortal(memberId ?? '');
  const disable = useDisablePortal(memberId ?? '');
  const [link, setLink] = useState<string | null>(null);
  if (!memberId)
    return <p className="text-sm text-muted-foreground">{t('portal.office.saveFirst')}</p>;
  if (access.isPending) return <Skeleton className="h-20 w-full" />;
  if (access.error || !access.data)
    return (
      <InlineAlert tone="danger">
        {isApiError(access.error) ? access.error.message : t('errors.network')}
      </InlineAlert>
    );
  const a = access.data;
  const fail = (e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network'));
  return (
    <div className="flex flex-col gap-2 rounded-card border p-3 text-sm">
      <p className="font-medium">{t('portal.office.title')}</p>
      {a.user ? (
        <p>
          {t('portal.office.user', { username: a.user.username })}{' '}
          <StatusBadge tone={a.user.status === 'active' ? 'success' : 'neutral'}>
            {t(a.user.status === 'active' ? 'portal.office.active' : 'portal.office.off')}
          </StatusBadge>
          {a.user.lastLoginAt ? (
            <span className="ms-2 text-muted-foreground">
              {t('portal.office.lastLogin', {
                time: formatDateTime(a.user.lastLoginAt, { locale }),
              })}
            </span>
          ) : null}
        </p>
      ) : (
        <p className="text-muted-foreground">{t('portal.office.none')}</p>
      )}
      {a.invitationExpiresAt ? (
        <p className="text-muted-foreground">
          {t('portal.office.open', { time: formatDateTime(a.invitationExpiresAt, { locale }) })}
        </p>
      ) : null}
      {link ? (
        <InlineAlert tone="info">
          {t('portal.office.link')} <code className="break-all text-xs">{link}</code>
        </InlineAlert>
      ) : null}
      {canInvite ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={invite.isPending}
            onClick={() =>
              invite.mutate(undefined, {
                onSuccess: (out) => {
                  setLink(out.link);
                  toast.success(
                    out.sentTo
                      ? t('portal.office.sent', { to: out.sentTo })
                      : t('portal.office.created'),
                  );
                },
                onError: fail,
              })
            }
          >
            {t(a.user ? 'portal.office.resend' : 'portal.office.invite')}
          </Button>
          {a.user?.status === 'active' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disable.isPending}
              onClick={() => disable.mutate(undefined, { onError: fail })}
            >
              {t('portal.office.disable')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
