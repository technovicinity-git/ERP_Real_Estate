'use client';
// Role editor header actions (P1-04c): compare with another role, export as JSON or Excel.
import { useCan, useExportRole } from '@nexus/api-client';
import type { RoleDetail } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import { Button, toast } from '@nexus/ui';
import Link from 'next/link';

import { saveBlob } from '../../../lib/download';
import { adminErrorMessage } from '../common';

export function RoleActions({ role }: { role: RoleDetail }) {
  const { t } = useI18n();
  const canExport = useCan('core.role.export');
  const exporter = useExportRole();
  const download = (format: 'json' | 'xlsx') =>
    exporter.mutate(
      { id: role.id, key: role.key, format },
      {
        onSuccess: ({ blob, fileName }) => {
          saveBlob(blob, fileName);
          toast.success(t('admin.export.done', { file: fileName }));
        },
        onError: (error) => toast.error(adminErrorMessage(error, t)),
      },
    );
  return (
    <>
      {role.isSuperAdmin ? null : (
        <Button variant="outline" asChild>
          <Link href={`/admin/roles/compare?a=${role.id}`}>{t('admin.compare.action')}</Link>
        </Button>
      )}
      {canExport && !role.isSuperAdmin ? (
        <>
          <Button variant="outline" disabled={exporter.isPending} onClick={() => download('json')}>
            {t('admin.export.json')}
          </Button>
          <Button variant="outline" disabled={exporter.isPending} onClick={() => download('xlsx')}>
            {t('admin.export.xlsx')}
          </Button>
        </>
      ) : null}
    </>
  );
}
