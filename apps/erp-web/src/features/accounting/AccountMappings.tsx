'use client';
// Account mappings (P4-06): which ledger account each posting key of the licensed modules uses
// in this company (`re.customer_advance` → 2112 Installments received in advance). An unmapped
// key makes that module's posting fail with a clear message — the list shows them first.
// Changes save one row at a time through the generic entity API (audit, optimistic lock).
import {
  isApiError,
  useAccountPicker,
  useCan,
  useMappingStatus,
  useSaveRecord,
} from '@nexus/api-client';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  NativeSelect,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useQueryClient } from '@tanstack/react-query';

import { ErrorAlert, QueryState } from '../admin/common';

export function AccountMappings() {
  const { t, locale } = useI18n();
  const status = useMappingStatus();
  const accounts = useAccountPicker();
  const save = useSaveRecord('accounting.account_mapping');
  const qc = useQueryClient();
  const canEdit = useCan('acc.account.update');
  const items = [...(status.data ?? [])].sort(
    (a, b) =>
      Number(Boolean(a.accountId)) - Number(Boolean(b.accountId)) || a.key.localeCompare(b.key),
  );
  const missing = items.filter((i) => !i.accountId).length;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader
        title={t('acc.mappings.title')}
        description={t('acc.mappings.description')}
        status={
          missing ? (
            <Badge variant="outline">{t('acc.mappings.missing', { count: missing })}</Badge>
          ) : null
        }
      />
      <ErrorAlert error={save.error && !isApiError(save.error) ? save.error : null} />
      <QueryState
        isPending={status.isPending || accounts.isPending}
        error={status.error ?? accounts.error}
        onRetry={() => {
          void status.refetch();
          void accounts.refetch();
        }}
      >
        <div className="relative overflow-x-auto rounded-card border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t('acc.mappings.posting')}</TableHead>
                <TableHead scope="col">{t('acc.mappings.account')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((m) => {
                const options = (accounts.data ?? []).filter(
                  (a) =>
                    !a.isGroup &&
                    a.active &&
                    (m.accountType === null || a.accountType === m.accountType),
                );
                return (
                  <TableRow key={m.key}>
                    <TableCell>
                      <span className="font-medium">{resolveText(m.label, locale)}</span>
                      <span className="block font-mono text-xs text-muted-foreground">
                        {m.key} · {m.module}
                      </span>
                    </TableCell>
                    <TableCell>
                      <NativeSelect
                        aria-label={t('acc.mappings.accountFor', {
                          name: resolveText(m.label, locale),
                        })}
                        disabled={!canEdit || save.isPending}
                        aria-invalid={m.accountId ? undefined : true}
                        value={m.accountId ?? ''}
                        onChange={(e) => {
                          const accountId = e.target.value;
                          if (!accountId) return;
                          save.mutate(
                            m.mappingId
                              ? {
                                  id: m.mappingId,
                                  version: m.version ?? 1,
                                  values: { account_id: accountId },
                                }
                              : { values: { mapping_key: m.key, account_id: accountId } },
                            {
                              onSuccess: () => {
                                toast.success(t('acc.mappings.saved'));
                                void qc.invalidateQueries({ queryKey: ['accounting', 'mappings'] });
                              },
                              onError: (error) =>
                                toast.error(
                                  isApiError(error) ? error.message : t('errors.network'),
                                ),
                            },
                          );
                        }}
                      >
                        <option value="">{t('acc.mappings.choose')}</option>
                        {options.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </QueryState>
    </div>
  );
}
