'use client';
// Salary structure preview (`hr.SalaryPreview`, P7-04; hr-payroll.md "Payroll"): on the salary
// structure form. Try a gross (with or without PF) on the saved structure and see each
// component's amount, the earnings, deductions and net, before assigning it to anyone. On a new
// structure: the standard Bangladesh components and structure STD are one click away.
import { isApiError, useCan, useLoadSalaryStandard, useSalaryPreview } from '@nexus/api-client';
import type { SalaryPreviewResponse } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

const GROSS = /^\d{1,16}(\.\d{1,2})?$/;

export function SalaryPreview({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  if (!id) return <LoadStandard />;
  return (
    <section aria-labelledby="hr-preview-h" className="flex flex-col gap-3">
      <h3 id="hr-preview-h" className="text-base font-semibold">
        {t('hr.salaryPreview.title')}
      </h3>
      <p className="text-sm text-muted-foreground">{t('hr.salaryPreview.help')}</p>
      <Try structureId={id} />
    </section>
  );
}

function Try({ structureId }: { structureId: string }) {
  const { t } = useI18n();
  const pfId = useId();
  const [gross, setGross] = useState('30000');
  const [pfMember, setPfMember] = useState(true);
  const [asked, setAsked] = useState<{ gross: string; pfMember: boolean } | null>(null);
  const query = useSalaryPreview(asked ? { structureId, ...asked } : null);
  const valid = GROSS.test(gross.trim()) && Number(gross) > 0;

  // Not a <form>: the card sits inside the record page's form.
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <FormField
          label={t('hr.salaryPreview.gross')}
          error={gross && !valid ? t('hr.salaryPreview.grossInvalid') : undefined}
        >
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              className="w-40"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (valid) setAsked({ gross: gross.trim(), pfMember });
                }
              }}
            />
          )}
        </FormField>
        <div className="flex min-h-10 items-center gap-2">
          <Checkbox id={pfId} checked={pfMember} onCheckedChange={(v) => setPfMember(v === true)} />
          <label htmlFor={pfId} className="text-sm">
            {t('hr.salaryPreview.pfMember')}
          </label>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!valid || query.isFetching}
          onClick={() => setAsked({ gross: gross.trim(), pfMember })}
        >
          {query.isFetching ? t('hr.salaryPreview.working') : t('hr.salaryPreview.try')}
        </Button>
      </div>
      <div aria-live="polite">
        {query.error ? (
          <InlineAlert tone="danger">
            {isApiError(query.error) ? query.error.message : t('errors.network')}
          </InlineAlert>
        ) : query.data ? (
          <Result data={query.data} />
        ) : null}
      </div>
    </div>
  );
}

function Result({ data }: { data: SalaryPreviewResponse }) {
  const { t, locale } = useI18n();
  const caption = t('hr.salaryPreview.caption');
  return (
    <div
      role="region"
      aria-label={caption}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="relative overflow-x-auto rounded-card border"
    >
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="p-2 text-start">
              {t('hr.salary.component')}
            </th>
            <th scope="col" className="p-2 text-end">
              {t('hr.salary.earning')}
            </th>
            <th scope="col" className="p-2 text-end">
              {t('hr.salary.deduction')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.code} className="border-t">
              <th scope="row" className="p-2 text-start font-normal">
                {locale === 'bn' && l.nameBn ? l.nameBn : l.name}
                {l.calc === 'payroll' ? (
                  <span className="block text-xs text-muted-foreground">
                    {t('hr.salaryPreview.byPayroll')}
                  </span>
                ) : null}
              </th>
              <td className="p-2 text-end tabular-nums">
                {l.kind === 'earning' ? <MoneyText amount={l.amount} locale={locale} /> : null}
              </td>
              <td className="p-2 text-end tabular-nums">
                {l.kind === 'deduction' ? <MoneyText amount={l.amount} locale={locale} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="font-semibold">
          <tr className="border-t">
            <th scope="row" className="p-2 text-start">
              {t('hr.salary.totals')}
            </th>
            <td className="p-2 text-end tabular-nums">
              <MoneyText amount={data.earnings} locale={locale} />
            </td>
            <td className="p-2 text-end tabular-nums">
              <MoneyText amount={data.deductions} locale={locale} />
            </td>
          </tr>
          <tr>
            <th scope="row" className="p-2 text-start">
              {t('hr.salary.net')}
            </th>
            <td className="p-2 text-end tabular-nums" colSpan={2}>
              <MoneyText amount={data.net} locale={locale} />
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** On a new structure: add the standard components and structure STD instead. */
function LoadStandard() {
  const { t } = useI18n();
  const router = useRouter();
  const canCreate = useCan('hr.salary_structure.create');
  const load = useLoadSalaryStandard();
  if (!canCreate) return null;
  return (
    <div className="flex flex-col gap-2 rounded-card border p-3">
      <p className="text-sm text-muted-foreground">{t('hr.salaryPreview.standardHelp')}</p>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={load.isPending}
        onClick={() =>
          void load
            .mutateAsync()
            .then((out) => {
              toast.success(
                out.structureCreated
                  ? t('hr.salaryPreview.standardAdded')
                  : t('hr.salaryPreview.standardThere'),
              );
              router.push(`/e/hr_payroll/salary_structure/${out.structureId}`);
            })
            .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')))
        }
      >
        {load.isPending ? t('hr.salaryPreview.adding') : t('hr.salaryPreview.standard')}
      </Button>
    </div>
  );
}
