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
import { Controller } from 'react-hook-form';
import { z } from 'zod';

import { fieldError, useZodForm } from '../../../lib/form';
import { ErrorAlert, QueryState } from '../common';

const CompaniesSchema = z
  .object({
    companyIds: z.array(z.uuid()).min(1, 'admin.users.companiesRequired'),
    defaultId: z.string(),
  })
  .refine((v) => v.companyIds.includes(v.defaultId), {
    path: ['defaultId'],
    message: 'admin.users.companiesRequired',
  });

export function UserCompaniesTab({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const canUpdate = useCan('core.user.update');
  const companies = useAdminCompanies();
  const save = useSetUserCompanies(user.id);
  const saved = {
    companyIds: user.companies.map((c) => c.companyId),
    defaultId: user.companies.find((c) => c.isDefault)?.companyId ?? '',
  };
  const form = useZodForm(CompaniesSchema, { defaultValues: saved });
  const chosen = form.watch('companyIds');
  const problem = fieldError(form, 'companyIds') ?? fieldError(form, 'defaultId');

  const submit = form.handleSubmit((v) => {
    save.mutate(
      {
        companies: v.companyIds.map((companyId) => ({
          companyId,
          isDefault: companyId === v.defaultId,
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
