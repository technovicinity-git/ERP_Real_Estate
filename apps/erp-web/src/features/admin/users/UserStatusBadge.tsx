'use client';
import type { AdminUserRow } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import { StatusBadge } from '@nexus/ui';

/** Active / Inactive / Locked — colour plus text (14 §1.6). */
export function UserStatusBadge({
  status,
  locked,
}: {
  status: AdminUserRow['status'];
  locked: boolean;
}) {
  const { t } = useI18n();
  if (locked) return <StatusBadge tone="danger">{t('admin.users.statusLocked')}</StatusBadge>;
  if (status === 'inactive') {
    return <StatusBadge tone="neutral">{t('admin.users.statusInactive')}</StatusBadge>;
  }
  if (status === 'active') {
    return <StatusBadge tone="success">{t('admin.users.statusActive')}</StatusBadge>;
  }
  return null;
}
