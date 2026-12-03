'use client';
// Companies the user may work in, and where new tabs start (09 §2.5).
import { useAdminCompanies, useCan, useSetUserCompanies } from '@nexus/api-client';
import type { AdminUserDetail } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  SaveBar,
  toast,
} from '@nexus/ui';
import { useState } from 'react';

import { ErrorAlert, QueryState } from '../common';

export function UserCompaniesTab({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const canUpdate = useCan('core.user.update');
  const companies = useAdminCompanies();
  const save = useSetUserCompanies(user.id);
  const savedIds = user.companies.map((c) => c.companyId);
  const savedDefault = user.companies.find((c) => c.isDefault)?.companyId ?? null;
  const [chosen, setChosen] = useState<string[]>(savedIds);
  const [defaultId, setDefaultId] = useState<string | null>(savedDefault);
  const [problem, setProblem] = useState<string | null>(null);

  const dirty =
    defaultId !== savedDefault ||
    chosen.length !== savedIds.length ||
    chosen.some((c) => !savedIds.includes(c));

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((c) => c !== id);
    setChosen(next);
    if (!next.includes(defaultId ?? '')) setDefaultId(next[0] ?? null);
  };

  const submit = () => {
    if (!chosen.length || !defaultId) {
      setProblem(t('admin.users.companiesRequired'));
      return;
    }
    setProblem(null);
    save.mutate(
      { companies: chosen.map((companyId) => ({ companyId, isDefault: companyId === defaultId })) },
      { onSuccess: () => toast.success(t('admin.saved')) },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t('admin.users.companies')}</h2>
        </CardTitle>
        <CardDescription>{t('admin.user.companiesDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorAlert error={save.error} />
        {problem ? <p className="text-sm font-medium text-danger">{problem}</p> : null}
        <QueryState
          isPending={companies.isPending}
          error={companies.error}
          onRetry={() => void companies.refetch()}
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th scope="col" className="py-2">
                  {t('admin.user.company')}
                </th>
                <th scope="col" className="py-2">
                  {t('admin.user.access')}
                </th>
                <th scope="col" className="py-2">
                  {t('admin.users.defaultCompany')}
                </th>
              </tr>
            </thead>
            <tbody>
              {companies.data?.items.map((c) => (
                <tr key={c.id} className="border-b last:border-0">
                  <td className="py-2">{c.name}</td>
                  <td className="py-2">
                    <Checkbox
                      aria-label={t('admin.user.accessTo', { company: c.name })}
                      checked={chosen.includes(c.id)}
                      disabled={!canUpdate}
                      onCheckedChange={(on) => toggle(c.id, on === true)}
                    />
                  </td>
                  <td className="py-2">
                    <input
                      type="radio"
                      name={`default-company-${user.id}`}
                      aria-label={t('admin.user.defaultIn', { company: c.name })}
                      className="size-4 accent-primary"
                      checked={defaultId === c.id}
                      disabled={!canUpdate || !chosen.includes(c.id)}
                      onChange={() => setDefaultId(c.id)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </QueryState>
        <SaveBar
          dirty={dirty}
          message={t('admin.unsavedSome')}
          saveLabel={t('admin.save')}
          savingLabel={t('admin.saving')}
          discardLabel={t('admin.discard')}
          regionLabel={t('admin.unsavedRegion')}
          saving={save.isPending}
          onSave={submit}
          onDiscard={() => {
            setChosen(savedIds);
            setDefaultId(savedDefault);
          }}
        />
      </CardContent>
    </Card>
  );
}
