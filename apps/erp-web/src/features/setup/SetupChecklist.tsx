'use client';
// Setup checklist (P9-10, dashboard/list pattern 14 §4): what a new client still has to configure,
// grouped (company, people & access, accounting, sales, messages), each step linking to the screen
// where it's done. Computed by the API from data, so it is always current; it refetches when the
// tab regains focus (the admin usually comes back from the step's screen).
import { useSetupChecklist } from '@nexus/api-client';
import type { SetupStep } from '@nexus/contracts';
import { SETUP_STEP_GROUPS } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { CheckIcon } from '@nexus/icons';
import {
  Badge,
  buttonVariants,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  EmptyState,
  InlineAlert,
  PageHeader,
} from '@nexus/ui';
import Link from 'next/link';
import { useId } from 'react';

import { QueryState } from '../admin/common';

const GROUP_KEYS: Record<SetupStep['group'], MessageKey> = {
  company: 'setup.group.company',
  access: 'setup.group.access',
  accounting: 'setup.group.accounting',
  sales: 'setup.group.sales',
  messaging: 'setup.group.messaging',
};

/** Known steps; an unknown key (newer API) falls back to its raw key. */
export const STEP_KEYS: Record<string, { title: MessageKey; hint: MessageKey }> =
  Object.fromEntries(
    [
      'company',
      'users',
      'roles',
      'books',
      'bank_accounts',
      'number_series',
      'projects',
      'units',
      'price_lists',
      'payment_plans',
      'lead_sources',
      'sms',
      'email',
    ].map((k) => {
      // Translation keys are lowerCamel: bank_accounts → bankAccounts.
      const c = k.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());
      return [
        k,
        {
          title: `setup.step.${c}.title` as MessageKey,
          hint: `setup.step.${c}.hint` as MessageKey,
        },
      ];
    }),
  );

export function SetupChecklist() {
  const { t } = useI18n();
  const list = useSetupChecklist();
  const data = list.data;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <PageHeader title={t('setup.title')} description={t('setup.description')} />
      <QueryState isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {data && data.steps.length === 0 ? (
          <EmptyState title={t('setup.empty.title')} description={t('setup.empty.description')} />
        ) : null}
        {data && data.steps.length ? (
          <>
            <Progress done={data.done} total={data.total} />
            {data.total > 0 && data.done === data.total ? (
              <InlineAlert tone="success">{t('setup.allDone')}</InlineAlert>
            ) : null}
            {SETUP_STEP_GROUPS.map((group) => {
              const steps = data.steps.filter((s) => s.group === group);
              if (!steps.length) return null;
              return (
                <Card key={group}>
                  <CardHeader>
                    <CardTitle>
                      <h2>{t(GROUP_KEYS[group])}</h2>
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ol className="flex flex-col divide-y">
                      {steps.map((s) => (
                        <StepRow key={s.key} step={s} />
                      ))}
                    </ol>
                  </CardContent>
                </Card>
              );
            })}
          </>
        ) : null}
      </QueryState>
    </div>
  );
}

export function Progress({ done, total }: { done: number; total: number }) {
  const { t } = useI18n();
  const id = useId();
  const pct = total ? Math.round((done / total) * 100) : 100;
  const label = t('setup.progress', { done, total });
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium" id={id}>
        {label}
      </p>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function StepRow({ step }: { step: SetupStep }) {
  const { t } = useI18n();
  const keys = STEP_KEYS[step.key];
  const title = keys ? t(keys.title) : step.key;
  const countText =
    step.count === null
      ? null
      : step.key === 'number_series' || step.key === 'roles'
        ? step.count > 0
          ? t(step.key === 'roles' ? 'setup.usersWithoutRole' : 'setup.seriesMissing', {
              count: step.count,
            })
          : null
        : t('setup.records', { count: step.count });
  return (
    <li
      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4"
      data-step={step.key}
    >
      <span
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full border',
          step.done ? 'border-success bg-success-subtle text-success' : 'border-muted-foreground',
        )}
        aria-hidden="true"
      >
        {step.done ? <CheckIcon size={14} /> : null}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          <span>{title}</span>
          <span className="sr-only">
            {step.done ? t('setup.status.done') : t('setup.status.todo')}
          </span>
          {step.optional ? <Badge variant="outline">{t('setup.optional')}</Badge> : null}
        </p>
        {keys ? <p className="text-sm text-muted-foreground">{t(keys.hint)}</p> : null}
        {countText ? <p className="text-xs text-muted-foreground">{countText}</p> : null}
      </div>
      <Link
        href={step.href}
        className={buttonVariants({ variant: step.done ? 'ghost' : 'outline', size: 'sm' })}
        aria-label={t(step.done ? 'setup.reviewStep' : 'setup.doStep', { step: title })}
      >
        {step.done ? t('setup.review') : t('setup.start')}
      </Link>
    </li>
  );
}
