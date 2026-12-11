'use client';
// Land units grid (`gh.LandUnits`, P5b-02; group-housing.md §1, §15 "Land register & land 360
// (units grid by status)"): placed on the group land form. Shows every unit with its status
// (colour + text), the member who bought it and the landowner's share (never on sale), the
// sale progress, and lets staff (re)generate the units and reserve / release company units.
import {
  isApiError,
  useCan,
  useGenerateLandUnits,
  useLandUnits,
  useReleaseLandUnits,
  useReserveLandUnits,
} from '@nexus/api-client';
import type { LandUnit } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  NativeSelect,
  type RegisteredComponentProps,
  StatusBadge,
  toast,
} from '@nexus/ui';
import { type FormEvent, useId, useState } from 'react';

import { QueryState } from '../admin/common';

const TONE: Record<LandUnit['status'], 'available' | 'held' | 'sold'> = {
  available: 'available',
  reserved: 'held',
  sold: 'sold',
};

export function LandUnits({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const landId = typeof record['id'] === 'string' ? record['id'] : null;
  const query = useLandUnits(landId);
  const reserve = useReserveLandUnits(landId ?? '');
  const release = useReleaseLandUnits(landId ?? '');
  const canGenerate = useCan('gh.land.update');
  const canReserve = useCan('gh.land_unit.reserve');
  const canRelease = useCan('gh.land_unit.release');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);

  if (!landId) return <p className="text-sm text-muted-foreground">{t('gh.units.saveFirst')}</p>;

  const fail = (e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network'));
  const units = query.data?.units ?? [];
  const land = query.data?.land;
  const chosen = units.filter((u) => selected.has(u.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const busy = reserve.isPending || release.isPending;
  const locked = land?.status === 'in_project' || land?.status === 'closed';
  const used = units.some((u) => u.status !== 'available');
  const progress =
    land && land.companyUnits > 0 ? Math.round((land.unitsSold / land.companyUnits) * 100) : 0;

  return (
    <section aria-labelledby={`${landId}-units`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${landId}-units`} className="text-base font-semibold">
          {t('gh.units.title')}
        </h3>
        {canGenerate && !locked ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={used}
            title={used ? t('gh.units.cantRegenerate') : undefined}
            onClick={() => setGenerating(true)}
          >
            {units.length ? t('gh.units.regenerate') : t('gh.units.generate')}
          </Button>
        ) : null}
      </div>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {land ? (
          <>
            <p className="text-sm">
              {t('gh.units.summary', {
                total: String(land.totalUnits),
                company: String(land.companyUnits),
                owner: String(land.ownerUnits),
                sold: String(land.unitsSold),
                reserved: String(land.unitsReserved),
              })}
            </p>
            {land.companyUnits > 0 ? (
              <div className="flex items-center gap-2">
                <div
                  role="progressbar"
                  aria-label={t('gh.units.progress')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                  className="h-2 w-48 overflow-hidden rounded-full bg-muted"
                >
                  <div className="h-full bg-status-sold" style={{ width: `${progress}%` }} />
                </div>
                <span className="text-xs text-muted-foreground">
                  {t('gh.units.progressValue', { percent: String(progress) })}
                </span>
              </div>
            ) : null}
          </>
        ) : null}
        {units.length === 0 ? (
          <p className="rounded-card border border-dashed px-3 py-4 text-sm text-muted-foreground">
            {t('gh.units.empty')}
          </p>
        ) : (
          <ul
            className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
            aria-label={t('gh.units.title')}
          >
            {units.map((u) => {
              const selectable = u.ownerType === 'company' && u.status !== 'sold' && !locked;
              const label =
                u.ownerType === 'landowner'
                  ? t('gh.units.st.landowner')
                  : t(`gh.units.st.${u.status}`);
              return (
                <li key={u.id}>
                  <label
                    className={`flex min-h-16 flex-col gap-1 rounded-card border p-2 text-sm ${
                      selected.has(u.id) ? 'border-primary ring-2 ring-primary/40' : ''
                    } ${selectable ? 'cursor-pointer' : ''}`}
                  >
                    <span className="flex items-center gap-2">
                      {selectable ? (
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={selected.has(u.id)}
                          onChange={() => toggle(u.id)}
                          aria-label={t('gh.units.select', { code: u.code })}
                        />
                      ) : null}
                      <span className="font-mono text-xs">{u.code}</span>
                    </span>
                    <StatusBadge
                      tone={u.ownerType === 'landowner' ? 'not-for-sale' : TONE[u.status]}
                    >
                      {label}
                    </StatusBadge>
                    {u.member ? (
                      <span className="truncate text-xs text-muted-foreground">
                        {u.member.memberNo} · {u.member.name}
                      </span>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {chosen.length ? (
          <div className="sticky bottom-0 flex flex-wrap items-center gap-2 rounded-card border bg-background p-2">
            <span className="text-sm">
              {t('gh.units.selected', { count: String(chosen.length) })}
            </span>
            {canReserve ? (
              <Button
                type="button"
                size="sm"
                disabled={busy || chosen.some((u) => u.status !== 'available')}
                onClick={() =>
                  reserve.mutate(
                    { unitIds: chosen.map((u) => u.id) },
                    {
                      onSuccess: () => {
                        toast.success(t('gh.units.reserved', { count: String(chosen.length) }));
                        setSelected(new Set());
                      },
                      onError: fail,
                    },
                  )
                }
              >
                {t('gh.units.reserve')}
              </Button>
            ) : null}
            {canRelease ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || chosen.some((u) => u.status !== 'reserved')}
                onClick={() =>
                  release.mutate(
                    chosen.map((u) => u.id),
                    {
                      onSuccess: () => {
                        toast.success(t('gh.units.released', { count: String(chosen.length) }));
                        setSelected(new Set());
                      },
                      onError: fail,
                    },
                  )
                }
              >
                {t('gh.units.release')}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              {t('gh.units.clear')}
            </Button>
          </div>
        ) : null}
      </QueryState>
      <Dialog open={generating} onOpenChange={setGenerating}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
          {generating ? (
            <GenerateUnits
              landId={landId}
              deal={record['acquisition_type'] === 'deal'}
              onDone={() => setGenerating(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function GenerateUnits({
  landId,
  deal,
  onDone,
}: {
  landId: string;
  deal: boolean;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const generate = useGenerateLandUnits(landId);
  const [total, setTotal] = useState('');
  const [owner, setOwner] = useState('0');
  const [basis, setBasis] = useState<'equal' | 'size'>('equal');
  const [size, setSize] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The dialog renders in a portal, but React bubbles its submit to the record form around
    // this component: stop it there, or the record would be saved too.
    e.stopPropagation();
    const found: Record<string, string> = {};
    const n = Number(total);
    const o = deal ? Number(owner || '0') : 0;
    if (!Number.isInteger(n) || n < 1) found['totalUnits'] = t('gh.units.totalInvalid');
    if (!Number.isInteger(o) || o < 0 || o >= n) found['ownerUnits'] = t('gh.units.ownerInvalid');
    if (basis === 'size' && !/^\d{1,14}(\.\d{1,4})?$/.test(size))
      found['sizeDecimal'] = t('form.required');
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    generate.mutate(
      {
        totalUnits: n,
        ownerUnits: o,
        shareBasis: basis,
        ...(basis === 'size' ? { sizeDecimal: size } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('gh.units.generated', { count: String(n) }));
          onDone();
        },
        onError: (error) => toast.error(isApiError(error) ? error.message : t('errors.network')),
      },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('gh.units.generateTitle')}</DialogTitle>
        <DialogDescription>
          {t(deal ? 'gh.units.generateHelpDeal' : 'gh.units.generateHelp')}
        </DialogDescription>
      </DialogHeader>
      <FormField
        id={`${id}-totalUnits`}
        label={t('gh.units.total')}
        {...(errors['totalUnits'] ? { error: errors['totalUnits'] } : {})}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={total}
            onChange={(e) => setTotal(e.target.value)}
          />
        )}
      </FormField>
      {deal ? (
        <FormField
          id={`${id}-ownerUnits`}
          label={t('gh.units.owner')}
          hint={t('gh.units.ownerHint')}
          {...(errors['ownerUnits'] ? { error: errors['ownerUnits'] } : {})}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="numeric"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            />
          )}
        </FormField>
      ) : null}
      <FormField id={`${id}-shareBasis`} label={t('gh.units.basis')}>
        {(p) => (
          <NativeSelect
            {...p}
            value={basis}
            onChange={(e) => setBasis(e.target.value as 'equal' | 'size')}
          >
            <option value="equal">{t('gh.units.basisEqual')}</option>
            <option value="size">{t('gh.units.basisSize')}</option>
          </NativeSelect>
        )}
      </FormField>
      {basis === 'size' ? (
        <FormField
          id={`${id}-sizeDecimal`}
          label={t('gh.units.size')}
          {...(errors['sizeDecimal'] ? { error: errors['sizeDecimal'] } : {})}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={size}
              onChange={(e) => setSize(e.target.value)}
            />
          )}
        </FormField>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={generate.isPending}>
          {generate.isPending ? t('admin.saving') : t('gh.units.generateSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
