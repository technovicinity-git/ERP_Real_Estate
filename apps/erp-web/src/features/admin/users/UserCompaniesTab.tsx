'use client';
// Companies the user may work in, where new tabs start, and — per company — all branches or
// only some (scope `branch`, 09 §2.5, P1-04c).
import { useAdminCompanies, useCan, useSetUserCompanies } from '@nexus/api-client';
import type { AdminCompaniesResponse as AdminCompanies, AdminUserDetail } from '@nexus/contracts';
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
import { Controller } from 'react-hook-form';
import { z } from 'zod';

import { fieldError, useZodForm } from '../../../lib/form';
import { ErrorAlert, QueryState } from '../common';

const CompaniesSchema = z
  .object({
    companyIds: z.array(z.uuid()).min(1, 'admin.users.companiesRequired'),
    defaultId: z.string(),
    /** Per company: null = all branches, else the chosen ones. */
    branches: z.record(z.string(), z.array(z.uuid()).nullable()),
  })
  .refine((v) => v.companyIds.includes(v.defaultId), {
    path: ['defaultId'],
    message: 'admin.users.companiesRequired',
  })
  .refine((v) => v.companyIds.every((id) => (v.branches[id] ?? null)?.length !== 0), {
    path: ['branches'],
    message: 'admin.user.branchesRequired',
  });

export function UserCompaniesTab({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const canUpdate = useCan('core.user.update');
  const companies = useAdminCompanies();
  const save = useSetUserCompanies(user.id);
  const saved = {
    companyIds: user.companies.map((c) => c.companyId),
    defaultId: user.companies.find((c) => c.isDefault)?.companyId ?? '',
    branches: Object.fromEntries(user.companies.map((c) => [c.companyId, c.branchIds])),
  };
  const form = useZodForm(CompaniesSchema, { defaultValues: saved });
  const chosen = form.watch('companyIds');
  const branchMap = form.watch('branches');
  const problem =
    fieldError(form, 'companyIds') ?? fieldError(form, 'defaultId') ?? fieldError(form, 'branches');

  const submit = form.handleSubmit((v) => {
    save.mutate(
      {
        companies: v.companyIds.map((companyId) => ({
          companyId,
          isDefault: companyId === v.defaultId,
          branchIds: v.branches[companyId] ?? null,
        })),
      },
      {
        onSuccess: () => {
          form.reset(v);
          toast.success(t('admin.saved'));
        },
      },
    );
  });

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...chosen, id] : chosen.filter((c) => c !== id);
    form.setValue('companyIds', next, {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    if (!next.includes(form.getValues('defaultId'))) {
      form.setValue('defaultId', next[0] ?? '', { shouldDirty: true });
    }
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
        {problem ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {problem}
          </p>
        ) : null}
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
                <th scope="col" className="py-2">
                  {t('admin.user.branches')}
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
                    <Controller
                      control={form.control}
                      name="defaultId"
                      render={({ field }) => (
                        <input
                          type="radio"
                          name={`default-company-${user.id}`}
                          aria-label={t('admin.user.defaultIn', { company: c.name })}
                          className="size-4 accent-primary"
                          checked={field.value === c.id}
                          disabled={!canUpdate || !chosen.includes(c.id)}
                          onChange={() => field.onChange(c.id)}
                          onBlur={field.onBlur}
                        />
                      )}
                    />
                  </td>
                  <td className="py-2">
                    <BranchPicker
                      company={c}
                      value={branchMap[c.id] ?? null}
                      disabled={!canUpdate || !chosen.includes(c.id)}
                      onChange={(next) =>
                        form.setValue(
                          'branches',
                          { ...form.getValues('branches'), [c.id]: next },
                          { shouldDirty: true, shouldValidate: form.formState.isSubmitted },
                        )
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </QueryState>
        <SaveBar
          dirty={form.formState.isDirty}
          message={t('admin.unsavedSome')}
          saveLabel={t('admin.save')}
          savingLabel={t('admin.saving')}
          discardLabel={t('admin.discard')}
          regionLabel={t('admin.unsavedRegion')}
          saving={save.isPending}
          onSave={() => void submit()}
          onDiscard={() => form.reset(saved)}
        />
      </CardContent>
    </Card>
  );
}

/** All branches, or only the ticked ones (a company without branches: nothing to choose). */
function BranchPicker({
  company,
  value,
  disabled,
  onChange,
}: {
  company: AdminCompanies['items'][number];
  value: string[] | null;
  disabled: boolean;
  onChange: (next: string[] | null) => void;
}) {
  const { t } = useI18n();
  if (!company.branches.length) {
    return <span className="text-xs text-muted-foreground">{t('admin.user.noBranches')}</span>;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex items-center gap-2 text-xs">
        <Checkbox
          checked={value === null}
          disabled={disabled}
          aria-label={t('admin.user.allBranchesIn', { company: company.name })}
          onCheckedChange={(on) => onChange(on === true ? null : company.branches.map((b) => b.id))}
        />
        {t('admin.user.allBranches')}
      </label>
      {value !== null ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 ps-5">
          {company.branches.map((b) => (
            <label key={b.id} className="flex items-center gap-1.5 text-xs">
              <Checkbox
                checked={value.includes(b.id)}
                disabled={disabled}
                onCheckedChange={(on) =>
                  onChange(on === true ? [...value, b.id] : value.filter((x) => x !== b.id))
                }
              />
              {b.name}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
