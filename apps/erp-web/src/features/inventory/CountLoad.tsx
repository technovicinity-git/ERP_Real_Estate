'use client';
// Stock count load card (`inv.CountLoad`, P6-05; purchase-inventory.md "Inventory"): on the stock
// count form, above the lines. "Load items" fills the count with every item the warehouse holds
// (of the chosen category) and what the system holds now; loading again keeps what was counted
// and takes the system's quantities afresh. Shows how much is still to count and how many lines
// differ. Only a saved draft is loaded, by someone who may change counts.
import { isApiError, useCan, useLoadCount } from '@nexus/api-client';
import { formatDateTime, formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, type RegisteredComponentProps, toast } from '@nexus/ui';
import { useState } from 'react';

const int = (v: unknown) => (typeof v === 'number' ? v : 0);
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

export function CountLoad({ record }: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const id = str(record['id']);
  const draft = record['status'] === 'draft';
  const canLoad = useCan('inv.count.update');

  if (!id) return <p className="text-sm text-muted-foreground">{t('inv.count.saveFirst')}</p>;

  const loadedAt = str(record['loaded_at']);
  const lines = int(record['line_count']);
  const uncounted = int(record['uncounted_count']);
  const differences = int(record['difference_count']);
  const n = (v: number) => formatNumber(v, { locale });

  return (
    <section aria-labelledby="inv-count-load-h" className="flex flex-col gap-3">
      <h3 id="inv-count-load-h" className="text-base font-semibold">
        {t('inv.count.title')}
      </h3>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {loadedAt
          ? t('inv.count.loadedAt', { time: formatDateTime(loadedAt, { locale }) })
          : t('inv.count.notLoaded')}
        {lines > 0
          ? ` · ${t('inv.count.progress', { uncounted: n(uncounted), lines: n(lines), differences: n(differences) })}`
          : null}
      </p>
      {draft && canLoad ? (
        <LoadButton countId={id} again={Boolean(loadedAt)} />
      ) : draft ? null : (
        <InlineAlert tone="info">{t('inv.count.notDraft')}</InlineAlert>
      )}
    </section>
  );
}

function LoadButton({ countId, again }: { countId: string; again: boolean }) {
  const { t, locale } = useI18n();
  const load = useLoadCount(countId);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm">{t('inv.count.help')}</p>
      <Button
        variant="outline"
        className="self-start"
        disabled={load.isPending}
        onClick={() => {
          setError(null);
          // The count refetches and the form re-renders with its lines: a promise (not per-call
          // callbacks, dropped when the card remounts) makes sure the result is announced.
          load
            .mutateAsync()
            .then((out) =>
              toast.success(
                t('inv.count.loaded', {
                  added: formatNumber(out.added, { locale }),
                  lines: formatNumber(out.lines, { locale }),
                }),
              ),
            )
            .catch((e: unknown) => setError(isApiError(e) ? e.message : t('errors.network')));
        }}
      >
        {load.isPending
          ? t('inv.count.loading')
          : again
            ? t('inv.count.loadAgain')
            : t('inv.count.load')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
