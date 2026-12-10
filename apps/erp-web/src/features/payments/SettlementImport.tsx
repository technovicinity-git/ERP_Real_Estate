'use client';
// Gateway settlement import (P8-05; reports-bd-payments.md C "Flow" 5), menu Online payments ▸
// Import settlement. Import pattern (14 §4): the gateway's settlement report (CSV / Excel) is
// uploaded, its columns matched (transaction id, and the charge or the net paid out; the gross
// is optional), each row checked against received payments (not received, already settled, on
// the file twice are listed and skipped), then posted on the day the bank was paid: Dr bank (net),
// Dr gateway charges / Cr gateway clearing.
import {
  isApiError,
  useCan,
  useImportSettlement,
  useSettlementPreview,
  useUploadFile,
} from '@nexus/api-client';
import { type SettlementPreview, todayIn } from '@nexus/contracts';
import { type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { UploadIcon } from '@nexus/icons';
import {
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  PageHeader,
  StatCard,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

const ACCEPT =
  '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type Mapping = {
  tranId: number | null;
  gross: number | null;
  fee: number | null;
  net: number | null;
};
const COLUMNS: { key: keyof Mapping; label: MessageKey; required: boolean }[] = [
  { key: 'tranId', label: 'pay.stl.col.tranId', required: true },
  { key: 'gross', label: 'pay.stl.col.gross', required: false },
  { key: 'fee', label: 'pay.stl.col.fee', required: false },
  { key: 'net', label: 'pay.stl.col.net', required: false },
];

export function SettlementImport() {
  const { t } = useI18n();
  const can = useCan('pay.settlement.import');
  const [file, setFile] = useState<{ id: string; data: SettlementPreview } | null>(null);
  const [done, setDone] = useState<{
    id: string;
    docNo: string | null;
    lines: number;
    skipped: number;
  } | null>(null);
  if (!can)
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState title={t('pay.stl.noAccess')} headingLevel={1} />
      </div>
    );
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t('pay.stl.title')} description={t('pay.stl.description')} />
      {done ? (
        <section
          aria-labelledby="pay-stl-done-h"
          className="flex flex-col gap-2 rounded-card border p-4"
        >
          <h2 id="pay-stl-done-h" className="text-lg font-semibold">
            {t('pay.stl.doneTitle', { docNo: done.docNo ?? '' })}
          </h2>
          <p className="text-sm">
            {t('pay.stl.doneText', { n: String(done.lines), skipped: String(done.skipped) })}
          </p>
          <div className="flex gap-2">
            <Button asChild variant="outline">
              <Link href={`/e/payments_sslcommerz/settlement/${done.id}`}>{t('pay.stl.open')}</Link>
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setDone(null);
                setFile(null);
              }}
            >
              {t('pay.stl.another')}
            </Button>
          </div>
        </section>
      ) : file ? (
        <Review
          fileId={file.id}
          first={file.data}
          onDone={setDone}
          onRestart={() => setFile(null)}
        />
      ) : (
        <Upload onRead={(id, data) => setFile({ id, data })} />
      )}
    </div>
  );
}

function Upload({ onRead }: { onRead: (fileId: string, data: SettlementPreview) => void }) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const upload = useUploadFile();
  const read = useSettlementPreview();
  const busy = upload.isPending || read.isPending;
  const error = upload.error ?? read.error;
  return (
    <section aria-labelledby="pay-stl-upload-h" className="flex flex-col gap-3">
      <h2 id="pay-stl-upload-h" className="text-lg font-semibold">
        {t('pay.stl.step1')}
      </h2>
      <div className="flex flex-col items-center gap-3 rounded-card border border-dashed p-8 text-center">
        <UploadIcon size={24} aria-hidden />
        <p id={hintId} className="max-w-prose text-sm text-muted-foreground">
          {t('pay.stl.fileHint')}
        </p>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            upload.mutate(f, {
              onSuccess: ({ file: up }) =>
                read.mutate({ fileId: up.id }, { onSuccess: (data) => onRead(up.id, data) }),
            });
          }}
        />
        <Button
          type="button"
          disabled={busy}
          aria-describedby={hintId}
          onClick={() => input.current?.click()}
        >
          {busy ? t('pay.stl.reading') : t('pay.stl.choose')}
        </Button>
        {error ? (
          <InlineAlert>{isApiError(error) ? error.message : t('errors.network')}</InlineAlert>
        ) : null}
      </div>
    </section>
  );
}

function Review({
  fileId,
  first,
  onDone,
  onRestart,
}: {
  fileId: string;
  first: SettlementPreview;
  onDone: (d: { id: string; docNo: string | null; lines: number; skipped: number }) => void;
  onRestart: () => void;
}) {
  const { t, locale } = useI18n();
  const preview = useSettlementPreview();
  const save = useImportSettlement();
  const [data, setData] = useState(first);
  const [mapping, setMapping] = useState<Mapping>({
    tranId: first.suggested.tranId ?? null,
    gross: first.suggested.gross ?? null,
    fee: first.suggested.fee ?? null,
    net: first.suggested.net ?? null,
  });
  const [date, setDate] = useState(todayIn('Asia/Dhaka'));
  const [bank, setBank] = useState('');
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const complete = mapping.tranId !== null && (mapping.fee !== null || mapping.net !== null);
  const api = (m: Mapping) => ({
    tranId: m.tranId!,
    ...(m.gross !== null ? { gross: m.gross } : {}),
    ...(m.fee !== null ? { fee: m.fee } : {}),
    ...(m.net !== null ? { net: m.net } : {}),
  });
  const remap = (next: Mapping) => {
    setMapping(next);
    if (next.tranId === null || (next.fee === null && next.net === null)) return;
    preview.mutate({ fileId, mapping: api(next) }, { onSuccess: setData });
  };
  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="pay-stl-map-h" className="flex flex-col gap-3">
        <h2 id="pay-stl-map-h" className="text-lg font-semibold">
          {t('pay.stl.step2', { file: data.fileName })}
        </h2>
        <div className="grid gap-3 sm:grid-cols-4">
          {COLUMNS.map((c) => (
            <FormField key={c.key} label={t(c.label)}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={mapping[c.key] === null ? '' : String(mapping[c.key])}
                  onChange={(e) =>
                    remap({
                      ...mapping,
                      [c.key]: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="">{c.required ? t('pay.stl.pick') : t('pay.stl.none')}</option>
                  {data.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || t('pay.stl.columnN', { n: String(i + 1) })}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          ))}
        </div>
        {!complete ? <InlineAlert tone="warning">{t('pay.stl.mapHint')}</InlineAlert> : null}
      </section>

      {complete ? (
        <section aria-labelledby="pay-stl-rows-h" className="flex flex-col gap-3">
          <h2 id="pay-stl-rows-h" className="text-lg font-semibold">
            {t('pay.stl.step3')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label={t('pay.stl.matched')} value={String(data.matched)} />
            <StatCard
              label={t('pay.stl.gross')}
              value={<MoneyText amount={data.gross} locale={locale} />}
            />
            <StatCard
              label={t('pay.stl.fee')}
              value={<MoneyText amount={data.fee} locale={locale} />}
            />
            <StatCard
              label={t('pay.stl.net')}
              value={<MoneyText amount={data.net} locale={locale} />}
            />
          </div>
          <div
            role="region"
            aria-label={t('pay.stl.rows')}
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-96 overflow-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted/60 text-start text-xs">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    #
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('pay.stl.col.tranId')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('pay.stl.gross')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('pay.stl.fee')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('pay.stl.net')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('pay.stl.check')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.row} className="border-t">
                    <td className="p-2 tabular-nums">{r.row}</td>
                    <td className="p-2 font-mono text-xs">{r.tranId}</td>
                    <td className="p-2 text-end">
                      {r.gross ? <MoneyText amount={r.gross} locale={locale} /> : '—'}
                    </td>
                    <td className="p-2 text-end">
                      {r.fee ? <MoneyText amount={r.fee} locale={locale} /> : '—'}
                    </td>
                    <td className="p-2 text-end">
                      {r.net ? <MoneyText amount={r.net} locale={locale} /> : '—'}
                    </td>
                    <td className="p-2">
                      {r.problem ? (
                        <span className="text-danger">{r.problem}</span>
                      ) : (
                        t('pay.stl.ok')
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="pay-stl-post-h" className="flex flex-col gap-3">
        <h2 id="pay-stl-post-h" className="text-lg font-semibold">
          {t('pay.stl.step4')}
        </h2>
        {problem ? <InlineAlert>{problem}</InlineAlert> : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label={t('pay.stl.date')}>
            {(p) => (
              <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            )}
          </FormField>
          <FormField label={t('pay.stl.bank')}>
            {(p) => (
              <NativeSelect {...p} value={bank} onChange={(e) => setBank(e.target.value)}>
                <option value="">{t('pay.stl.pick')}</option>
                {data.bankAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t('pay.stl.reference')}>
            {(p) => (
              <Input
                {...p}
                value={reference}
                maxLength={60}
                onChange={(e) => setReference(e.target.value)}
              />
            )}
          </FormField>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={!complete || !bank || data.matched === 0 || save.isPending}
            onClick={() => {
              setProblem(null);
              void save
                .mutateAsync({
                  fileId,
                  mapping: api(mapping),
                  settlementDate: date,
                  bankAccountId: bank,
                  ...(reference.trim() ? { reference: reference.trim() } : {}),
                })
                .then((out) => {
                  toast.success(t('pay.stl.posted', { docNo: out.docNo ?? '' }));
                  onDone(out);
                })
                .catch((e: unknown) => setProblem(isApiError(e) ? e.message : t('errors.network')));
            }}
          >
            {t('pay.stl.post', { n: String(data.matched) })}
          </Button>
          <Button type="button" variant="ghost" onClick={onRestart}>
            {t('pay.stl.otherFile')}
          </Button>
        </div>
      </section>
    </div>
  );
}
