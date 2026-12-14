'use client';
// Lottery & allocation of a group project (P5b-11, wireframe gh-lottery-draw): ① apartments vs
// entitlements, ② commitment (witnesses, the published seed hash), ③ the draw — one pool at a
// time — with a presentation mode for the projector, ④ reveal & verify (also with any seed);
// the allocation register (member ↔ apartment) with handover and allotment letters; and the
// project closure checks.
import {
  isApiError,
  useAllocation,
  useCan,
  useClosure,
  useClosureAction,
  useDraw,
  useDrawAction,
  useHandover,
  useInventory,
  usePrepareDraw,
  useVerifyDraw,
} from '@nexus/api-client';
import {
  type AllocationRow,
  type DrawDetail,
  type DrawStatus,
  todayIn,
  type Verification,
} from '@nexus/contracts';
import { formatDate, formatDateTime, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';

import { errorText, Failed, Loading, ProjectTabs, ReasonDialog, Section } from './Planning';

const DRAW_STATUS: Record<DrawStatus, MessageKey> = {
  prepared: 'gh.lot.stPrepared',
  committed: 'gh.lot.stCommitted',
  drawn: 'gh.lot.stDrawn',
  revealed: 'gh.lot.stRevealed',
  superseded: 'gh.lot.stSuperseded',
};
const CLOSURE: Record<string, MessageKey> = {
  handovers: 'gh.lot.ckHandovers',
  fund_balance: 'gh.lot.ckBalance',
  refunds: 'gh.lot.ckRefunds',
  settlements: 'gh.lot.ckSettlements',
  sign_off: 'gh.lot.ckSignOff',
};
/** Grouped hex (Latin digits in both languages). */
const grouped = (hash: string) => hash.match(/.{1,4}/g)?.join(' ') ?? hash;

export function AllocationPage({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const overview = useAllocation(projectId);
  const inventory = useInventory(projectId);
  if (overview.isPending || inventory.isPending) return <Loading />;
  if (overview.error || !overview.data)
    return <Failed error={overview.error} retry={() => void overview.refetch()} />;
  const live = overview.data.draws.find((d) => d.status !== 'superseded') ?? null;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/allocation"
            label={t('gh.pick.allocation')}
            linkComponent={Link}
          />
        }
        title={t('gh.lot.title', { name: overview.data.project.name })}
        description={t('gh.pick.allocationHelp')}
      />
      <ProjectTabs projectId={projectId} current="allocation" />
      <InventoryCard projectId={projectId} />
      <DrawCard
        projectId={projectId}
        drawId={live?.id ?? null}
        ready={inventory.data?.ready ?? false}
      />
      {overview.data.draws.some((d) => d.status === 'superseded') ? (
        <p className="text-sm text-muted-foreground">
          {t('gh.lot.earlier', {
            list: overview.data.draws
              .filter((d) => d.status === 'superseded')
              .map((d) => d.docNo)
              .join(', '),
          })}
        </p>
      ) : null}
      <Register rows={overview.data.allocations} />
      <Closure projectId={projectId} />
    </div>
  );
}

function InventoryCard({ projectId }: { projectId: string }) {
  const { t } = useI18n();
  const inv = useInventory(projectId);
  if (inv.isPending) return <Skeleton className="h-32 w-full" />;
  if (inv.error || !inv.data)
    return <InlineAlert tone="danger">{errorText(inv.error, t('errors.network'))}</InlineAlert>;
  const d = inv.data;
  return (
    <Section id="inv-h" title={t('gh.lot.step1')}>
      {d.rows.length === 0 ? (
        <InlineAlert tone="warning">{t('gh.lot.noTypes')}</InlineAlert>
      ) : (
        <div
          role="region"
          aria-label={t('gh.plan.scrollTable')}
          // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="relative overflow-x-auto rounded-card border"
        >
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('gh.lot.type')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.lot.size')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.lot.apartments')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.lot.entitled')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.lot.landowner')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('gh.plan.status')}
                </th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.type} className={`border-t ${r.ok ? '' : 'bg-danger/10'}`}>
                  <th scope="row" className="p-2 text-start">
                    {r.type}
                  </th>
                  <td className="p-2 text-end tabular-nums">{r.sizeSft ?? '—'}</td>
                  <td className="p-2 text-end tabular-nums">{r.apartments}</td>
                  <td className="p-2 text-end tabular-nums">{r.entitled}</td>
                  <td className="p-2 text-end tabular-nums">{r.landowner}</td>
                  <td className="p-2">
                    {r.ok ? (
                      <span className="text-success">✓ {t('gh.lot.matches')}</span>
                    ) : (
                      <span className="text-danger">
                        {t('gh.lot.mismatch', { apartments: r.apartments, entitled: r.entitled })}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.missingEntitlement.length ? (
        <InlineAlert tone="danger">
          {t('gh.lot.missing', {
            list: d.missingEntitlement.map((m) => `${m.memberNo} ${m.name}`).join(', '),
          })}
        </InlineAlert>
      ) : null}
      {d.unmatchedUnits.length ? (
        <InlineAlert tone="danger">
          {t('gh.lot.unmatched', { list: d.unmatchedUnits.map((u) => u.code).join(', ') })}
        </InlineAlert>
      ) : null}
    </Section>
  );
}

function DrawCard({
  projectId,
  drawId,
  ready,
}: {
  projectId: string;
  drawId: string | null;
  ready: boolean;
}) {
  const { t } = useI18n();
  const canPrepare = useCan('gh.lottery.prepare');
  const prepare = usePrepareDraw(projectId);
  const draw = useDraw(drawId);
  if (!drawId)
    return (
      <Section id="draw-h" title={t('gh.lot.draw')}>
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.lot.noDraw')}
        </p>
        {canPrepare ? (
          <Button
            type="button"
            className="self-start"
            disabled={prepare.isPending}
            onClick={() =>
              prepare.mutate(undefined, {
                onError: (e) => toast.error(errorText(e, t('errors.network'))),
              })
            }
          >
            {t('gh.lot.prepare')}
          </Button>
        ) : null}
      </Section>
    );
  if (draw.isPending) return <Skeleton className="h-48 w-full" />;
  if (draw.error || !draw.data)
    return <InlineAlert tone="danger">{errorText(draw.error, t('errors.network'))}</InlineAlert>;
  return <DrawView d={draw.data} projectId={projectId} ready={ready} />;
}

function DrawView({ d, projectId, ready }: { d: DrawDetail; projectId: string; ready: boolean }) {
  const { t, locale } = useI18n();
  const act = useDrawAction(d.id);
  const verify = useVerifyDraw(d.id);
  const inventory = useInventory(projectId);
  const canPrepare = useCan('gh.lottery.prepare');
  const canDraw = useCan('gh.lottery.draw');
  const canRedraw = useCan('gh.lottery.redraw');
  const [witnesses, setWitnesses] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<null | 'commit' | 'reveal' | { pool: string | null }>(
    null,
  );
  const [redraw, setRedraw] = useState(false);
  const [present, setPresent] = useState(false);
  const [query, setQuery] = useState('');
  const [report, setReport] = useState<Verification | null>(null);
  const [seed, setSeed] = useState('');
  const seats = inventory.data?.seats ?? [];
  const min = inventory.data?.minWitnesses ?? 2;
  const fail = (e: unknown) => toast.error(errorText(e, t('errors.network')));
  const results = d.result.filter(
    (r) =>
      !query.trim() ||
      `${r.memberNo} ${r.name} ${r.unitCode}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const step = ['prepared', 'committed', 'drawn', 'revealed'].indexOf(d.status);
  return (
    <Section
      id="draw-h"
      title={t('gh.lot.drawTitle', { no: d.docNo })}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            tone={
              d.status === 'revealed' ? 'success' : d.status === 'superseded' ? 'neutral' : 'info'
            }
          >
            {t(DRAW_STATUS[d.status])}
          </StatusBadge>
          {d.result.length ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setPresent(true)}
              className="hidden md:inline-flex"
            >
              {t('gh.lot.present')}
            </Button>
          ) : null}
        </div>
      }
    >
      <ol className="flex flex-wrap gap-2 text-xs" aria-label={t('gh.lot.steps')}>
        {(['gh.lot.step1', 'gh.lot.step2', 'gh.lot.step3', 'gh.lot.step4'] as const).map((s, i) => (
          <li key={s} className={i <= step ? 'text-success' : 'text-muted-foreground'}>
            {i <= step ? '✓ ' : ''}
            {i + 1}. {t(s)}
          </li>
        ))}
      </ol>
      {d.status === 'revealed' && d.verified ? (
        <InlineAlert tone="success">{t('gh.lot.verified')}</InlineAlert>
      ) : null}
      {d.status === 'revealed' && d.verified === false ? (
        <InlineAlert tone="danger">{t('gh.lot.notVerified')}</InlineAlert>
      ) : null}
      {/* ② commitment */}
      <div className="flex flex-col gap-2 rounded-card border p-3 text-sm">
        <h3 className="font-semibold">{t('gh.lot.step2')}</h3>
        {d.seedHash ? (
          <>
            <p>
              {t('gh.lot.hash', {
                time: d.committedAt ? formatDateTime(d.committedAt, { locale }) : '',
              })}
            </p>
            <code className="break-all rounded bg-muted p-2 font-mono text-xs" lang="en">
              {grouped(d.seedHash)}
            </code>
            <p>
              {t('gh.lot.witnesses', {
                list: d.witnesses.map((w) => `${w.name} (${w.seat})`).join(' · '),
              })}
            </p>
          </>
        ) : d.status === 'prepared' && canPrepare ? (
          <>
            <fieldset className="flex flex-col gap-1">
              <legend>{t('gh.lot.pickWitnesses', { n: min })}</legend>
              {seats.length === 0 ? (
                <p className="text-muted-foreground">{t('gh.lot.noSeats')}</p>
              ) : null}
              {seats.map((s) => (
                <label key={s.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={witnesses.includes(s.id)}
                    onChange={(e) =>
                      setWitnesses((w) =>
                        e.target.checked ? [...w, s.id] : w.filter((x) => x !== s.id),
                      )
                    }
                  />
                  {s.name} · {s.seat}
                </label>
              ))}
            </fieldset>
            {!ready ? <p className="text-danger">{t('gh.lot.notReady')}</p> : null}
            <Button
              type="button"
              className="self-start"
              disabled={!ready || witnesses.length < min || act.isPending}
              title={!ready ? t('gh.lot.notReady') : undefined}
              onClick={() => setConfirm('commit')}
            >
              {t('gh.lot.commit')}
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground">{t('gh.lot.notCommitted')}</p>
        )}
      </div>
      {/* ③ draw */}
      {d.status === 'committed' ? (
        <div className="flex flex-col gap-2 rounded-card border p-3 text-sm">
          <h3 className="font-semibold">{t('gh.lot.step3')}</h3>
          <ul className="flex flex-col gap-1">
            {d.pools.map((p) => (
              <li key={p.type} className="flex flex-wrap items-center justify-between gap-2">
                <span>{t('gh.lot.pool', { type: p.type, tickets: p.tickets })}</span>
                {p.drawn ? (
                  <span className="text-success">✓ {t('gh.lot.poolDrawn')}</span>
                ) : canDraw ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={act.isPending}
                    onClick={() => setConfirm({ pool: p.type })}
                  >
                    {act.isPending ? t('gh.lot.drawing') : t('gh.lot.run')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* ④ result */}
      {d.result.length ? (
        <div className="flex flex-col gap-2 rounded-card border p-3 text-sm">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h3 id="result-h" className="font-semibold">
              {t('gh.lot.result', { n: d.result.length })}
            </h3>
            <FormField label={t('gh.lot.find')} className="w-64">
              {(f) => <Input {...f} value={query} onChange={(e) => setQuery(e.target.value)} />}
            </FormField>
          </div>
          <div
            role="region"
            aria-label={t('gh.plan.scrollTable')}
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-96 overflow-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('gh.lot.result', { n: d.result.length })}</caption>
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    #
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.fund.member')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.lot.apartment')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.lot.floor')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.lot.type')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={`${r.pool}-${r.ticket}`} className="border-t">
                    <td className="p-2 tabular-nums">{r.ticket}</td>
                    <td className="p-2">
                      {r.memberNo} · {r.name}
                    </td>
                    <td className="p-2 font-medium">{r.unitCode}</td>
                    <td className="p-2">{r.floor ?? '—'}</td>
                    <td className="p-2">{r.pool}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            {d.status === 'drawn' && canDraw ? (
              <Button type="button" onClick={() => setConfirm('reveal')} disabled={act.isPending}>
                {t('gh.lot.reveal')}
              </Button>
            ) : null}
            {d.status === 'revealed' ? (
              <Button
                type="button"
                variant="outline"
                disabled={verify.isPending}
                onClick={() => verify.mutate(undefined, { onSuccess: setReport, onError: fail })}
              >
                {t('gh.lot.verify')}
              </Button>
            ) : null}
            {canRedraw && ['committed', 'drawn', 'revealed'].includes(d.status) ? (
              <Button type="button" variant="ghost" onClick={() => setRedraw(true)}>
                {t('gh.lot.redraw')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {d.seed ? (
        <div className="flex flex-col gap-2 rounded-card border p-3 text-sm">
          <h3 className="font-semibold">{t('gh.lot.step4')}</h3>
          <p>{t('gh.lot.seed')}</p>
          <code className="break-all rounded bg-muted p-2 font-mono text-xs" lang="en">
            {grouped(d.seed)}
          </code>
          <p className="text-xs text-muted-foreground">{d.algorithm}</p>
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              verify.mutate(seed.trim() || undefined, { onSuccess: setReport, onError: fail });
            }}
          >
            <FormField label={t('gh.lot.checkSeed')} className="flex-1">
              {(f) => (
                <Input
                  {...f}
                  value={seed}
                  onChange={(e) => setSeed(e.target.value)}
                  className="font-mono"
                />
              )}
            </FormField>
            <Button type="submit" variant="outline" disabled={verify.isPending}>
              {t('gh.lot.verify')}
            </Button>
          </form>
          {report ? (
            <InlineAlert tone={report.hashMatches && report.rerunMatches ? 'success' : 'danger'}>
              {report.hashMatches && report.rerunMatches
                ? t('gh.lot.reportOk', { n: report.allocations })
                : t('gh.lot.reportBad', {
                    hash: t(report.hashMatches ? 'gh.lot.yes' : 'gh.lot.no'),
                    rerun: t(report.rerunMatches ? 'gh.lot.yes' : 'gh.lot.no'),
                  })}
            </InlineAlert>
          ) : null}
        </div>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => (o ? undefined : setConfirm(null))}
          title={t(
            confirm === 'commit'
              ? 'gh.lot.commitTitle'
              : confirm === 'reveal'
                ? 'gh.lot.revealTitle'
                : 'gh.lot.runTitle',
          )}
          description={t(
            confirm === 'commit'
              ? 'gh.lot.commitHelp'
              : confirm === 'reveal'
                ? 'gh.lot.revealHelp'
                : 'gh.lot.runHelp',
            {
              witnesses: d.witnesses.map((w) => w.name).join(', '),
            },
          )}
          confirmLabel={t(
            confirm === 'commit'
              ? 'gh.lot.commit'
              : confirm === 'reveal'
                ? 'gh.lot.reveal'
                : 'gh.lot.run',
          )}
          cancelLabel={t('security.cancel')}
          onConfirm={() => {
            const c = confirm;
            setConfirm(null);
            if (c === 'commit')
              act.mutate(
                { action: 'commit', version: d.version, witnessSeatIds: witnesses },
                { onError: fail },
              );
            else if (c === 'reveal')
              act.mutate({ action: 'reveal', version: d.version }, { onError: fail });
            else
              act.mutate(
                { action: 'run', version: d.version, pool: c.pool },
                { onSuccess: () => document.getElementById('result-h')?.focus(), onError: fail },
              );
          }}
        />
      ) : null}
      {redraw ? (
        <ReasonDialog
          title={t('gh.lot.redrawTitle')}
          label={t('gh.lot.redrawReason')}
          confirm={t('gh.lot.redraw')}
          busy={act.isPending}
          error={act.error && isApiError(act.error) ? act.error.message : null}
          onClose={() => setRedraw(false)}
          onConfirm={(reason) =>
            act.mutate(
              { action: 'redraw', version: d.version, reason },
              { onSuccess: () => setRedraw(false) },
            )
          }
        />
      ) : null}
      {present ? <Presentation d={d} onClose={() => setPresent(false)} /> : null}
    </Section>
  );
}

/** Projector view: results one by one, the seed hash always visible. */
function Presentation({ d, onClose }: { d: DrawDetail; onClose: () => void }) {
  const { t } = useI18n();
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const last = d.result.length - 1;
  useEffect(() => {
    if (paused || i >= last) return;
    const timer = setTimeout(() => setI((x) => Math.min(x + 1, last)), 2500);
    return () => clearTimeout(timer);
  }, [i, paused, last]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      } else if (e.key === 'ArrowRight') setI((x) => Math.min(x + 1, last));
      else if (e.key === 'ArrowLeft') setI((x) => Math.max(x - 1, 0));
      else if (e.key.toLowerCase() === 'f')
        void document.documentElement.requestFullscreen?.().catch(() => undefined);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [last]);
  const r = d.result[i];
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="h-[90dvh] max-w-[95vw]">
        <DialogHeader>
          <DialogTitle>{t('gh.lot.drawTitle', { no: d.docNo })}</DialogTitle>
        </DialogHeader>
        {d.seedHash ? (
          <code className="break-all text-center font-mono text-sm" lang="en">
            {grouped(d.seedHash)}
          </code>
        ) : null}
        <div
          className="flex flex-1 flex-col items-center justify-center gap-4 text-center"
          aria-live="polite"
        >
          {r ? (
            <>
              <p className="text-2xl text-muted-foreground">
                {t('gh.lot.pool', {
                  type: r.pool,
                  tickets: d.result.filter((x) => x.pool === r.pool).length,
                })}{' '}
                · #{r.ticket}
              </p>
              <p className="text-5xl font-bold">{r.name}</p>
              <p className="text-3xl">{r.memberNo}</p>
              <p className="text-6xl font-bold text-primary">{r.unitCode}</p>
              {r.floor ? <p className="text-2xl">{r.floor}</p> : null}
            </>
          ) : null}
        </div>
        <DialogFooter>
          <span className="me-auto text-sm text-muted-foreground">
            {t('gh.lot.presentKeys', { n: i + 1, of: d.result.length })}
          </span>
          <Button type="button" variant="outline" onClick={() => setI((x) => Math.max(x - 1, 0))}>
            ←
          </Button>
          <Button type="button" variant="outline" onClick={() => setPaused((p) => !p)}>
            {t(paused ? 'gh.lot.resume' : 'gh.lot.pause')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setI((x) => Math.min(x + 1, last))}
          >
            →
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Register({ rows }: { rows: AllocationRow[] }) {
  const { t, locale } = useI18n();
  const canHandover = useCan('gh.allocation.update');
  const [handing, setHanding] = useState<AllocationRow | null>(null);
  return (
    <Section id="reg-h" title={t('gh.lot.register', { n: rows.length })}>
      {rows.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('gh.lot.noAllocations')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
            >
              <span>
                <span className="font-medium">{a.unitCode}</span> {a.floor ? `· ${a.floor} ` : ''}·{' '}
                {a.type} → {a.memberNo} {a.name}
                {Number(a.memberDue) > 0 ? (
                  <span className="ms-2 text-warning">
                    {t('gh.lot.due', { amount: formatMoney(a.memberDue, { locale }) })}
                  </span>
                ) : null}
              </span>
              <span className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    window.open(
                      `/api/v1/print/gh_allotment_letter/group_housing.allocation/${a.id}/preview?locale=${locale}`,
                      '_blank',
                      'noopener',
                    )
                  }
                >
                  {t('gh.lot.letter')}
                </Button>
                {a.status === 'handed_over' ? (
                  <StatusBadge tone="success">
                    {t('gh.lot.handedOver', {
                      date: a.handedOverOn ? formatDate(a.handedOverOn, { locale }) : '',
                    })}
                  </StatusBadge>
                ) : canHandover ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setHanding(a)}>
                    {t('gh.lot.handover')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
      {handing ? <HandoverDialog a={handing} onClose={() => setHanding(null)} /> : null}
    </Section>
  );
}

function HandoverDialog({ a, onClose }: { a: AllocationRow; onClose: () => void }) {
  const { t, locale } = useI18n();
  const handover = useHandover();
  const [date, setDate] = useState(todayIn());
  const [items, setItems] = useState<string[]>(['keys']);
  const [exception, setException] = useState('');
  const owes = Number(a.memberDue) > 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    handover.mutate(
      {
        id: a.id,
        date,
        checklist: items as 'keys'[],
        ...(owes ? { exception: exception.trim() } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('gh.lot.handedOverToast', { unit: a.unitCode }));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form onSubmit={submit} noValidate className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>
              {t('gh.lot.handoverTitle', { unit: a.unitCode, name: a.name })}
            </DialogTitle>
          </DialogHeader>
          <FormField label={t('gh.fund.date')}>
            {(f) => (
              <Input
                {...f}
                type="date"
                max={todayIn()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </FormField>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="font-medium">{t('gh.lot.handoverChecklist')}</legend>
            {(['keys', 'meters', 'documents', 'inspection'] as const).map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={items.includes(k)}
                  onChange={(e) =>
                    setItems((x) => (e.target.checked ? [...x, k] : x.filter((y) => y !== k)))
                  }
                />
                {t(`gh.lot.hk${k[0]!.toUpperCase()}${k.slice(1)}` as MessageKey)}
              </label>
            ))}
          </fieldset>
          {owes ? (
            <>
              <InlineAlert tone="warning">
                {t('gh.lot.owes', { amount: formatMoney(a.memberDue, { locale }) })}
              </InlineAlert>
              <FormField label={t('gh.lot.exception')} hint={t('form.required')}>
                {(f) => (
                  <Textarea
                    {...f}
                    rows={2}
                    value={exception}
                    onChange={(e) => setException(e.target.value)}
                  />
                )}
              </FormField>
            </>
          ) : null}
          {handover.error ? (
            <InlineAlert tone="danger">
              {errorText(handover.error, t('errors.network'))}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('security.cancel')}
            </Button>
            <Button type="submit" disabled={handover.isPending || (owes && !exception.trim())}>
              {t('gh.lot.handover')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Closure({ projectId }: { projectId: string }) {
  const { t, locale } = useI18n();
  const closure = useClosure(projectId);
  const act = useClosureAction(projectId);
  const canClose = useCan('gh.closure.update');
  const [confirm, setConfirm] = useState(false);
  if (closure.isPending) return <Skeleton className="h-32 w-full" />;
  if (closure.error || !closure.data) return null;
  const c = closure.data;
  const fail = (e: unknown) => toast.error(errorText(e, t('errors.network')));
  return (
    <Section id="close-h" title={t('gh.lot.closure')}>
      {c.closedOn ? (
        <InlineAlert tone="success">
          {t('gh.lot.closed', { date: formatDate(c.closedOn, { locale }) })}
        </InlineAlert>
      ) : null}
      <ul className="flex flex-col gap-1 rounded-card border p-3 text-sm">
        {c.checks.map((x) => (
          <li key={x.key}>
            <span aria-hidden className={x.ok ? 'text-success' : 'text-danger'}>
              {x.ok ? '✓' : '✗'}
            </span>{' '}
            {t(CLOSURE[x.key] ?? 'gh.lot.ckSignOff')}{' '}
            <span className="text-muted-foreground">— {x.detail}</span>
          </li>
        ))}
      </ul>
      {canClose && !c.closedOn ? (
        <div className="flex flex-wrap gap-2">
          {!c.signedOffOn ? (
            <Button
              type="button"
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate({ action: 'sign-off' }, { onError: fail })}
            >
              {t('gh.lot.signOff')}
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!c.canClose || act.isPending}
            title={c.canClose ? undefined : t('gh.lot.closeBlocked')}
            onClick={() => setConfirm(true)}
          >
            {t('gh.lot.close')}
          </Button>
        </div>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          open
          tone="danger"
          onOpenChange={(o) => (o ? undefined : setConfirm(false))}
          title={t('gh.lot.closeTitle', { name: c.project.name })}
          description={t('gh.lot.closeHelp')}
          confirmLabel={t('gh.lot.close')}
          cancelLabel={t('security.cancel')}
          onConfirm={() => {
            setConfirm(false);
            act.mutate(
              { action: 'close' },
              { onSuccess: () => toast.success(t('gh.lot.closedToast')), onError: fail },
            );
          }}
        />
      ) : null}
    </Section>
  );
}
