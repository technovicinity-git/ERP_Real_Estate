'use client';
// Company switcher (14 §3.1). Switching sets the tab's company in the session store; the
// providers then clear the query cache and the page content remounts for the new company
// (docs/11 §3.3 rule 8). With one company it is plain text.
import { useI18n } from '@nexus/i18n/react';
import { useSessionStore } from '@nexus/stores';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  toast,
} from '@nexus/ui';
import { useId } from 'react';

import { useCurrentCompany } from './use-shell-data';

export function CompanySwitcher() {
  const { t } = useI18n();
  const { company, companies, ready } = useCurrentCompany();
  const setCompany = useSessionStore((s) => s.setCompany);
  const labelId = useId();
  const valueId = useId();

  if (!ready) {
    return (
      <span className="inline-flex items-center">
        <span className="sr-only">{t('shell.company.loading')}</span>
        <Skeleton aria-hidden="true" className="h-control-sm w-44" />
      </span>
    );
  }
  if (!company) return null;
  if (companies.length === 1) {
    return <span className="min-w-0 truncate text-sm font-medium">{company.name}</span>;
  }

  const onChange = (id: string) => {
    const next = companies.find((c) => c.id === id);
    if (!next || next.id === company.id) return;
    setCompany(next.id);
    toast.success(t('shell.company.switched', { company: next.name }));
  };

  return (
    <div className="flex min-w-0 items-center">
      <span id={labelId} className="sr-only">
        {t('shell.company.label')}
      </span>
      <Select value={company.id} onValueChange={onChange}>
        {/* Accessible name = "Company" + the selected company. */}
        <SelectTrigger
          aria-labelledby={`${labelId} ${valueId}`}
          className="h-control-sm max-w-[14rem] min-w-0 text-sm"
        >
          <SelectValue id={valueId} />
        </SelectTrigger>
        <SelectContent>
          {companies.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.kind === 'fund' ? t('shell.company.fundBook', { company: c.name }) : c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
