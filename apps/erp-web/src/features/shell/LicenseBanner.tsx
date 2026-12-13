'use client';
// License strip (docs/05 §3.3, P3-05): read-only mode is shown to everyone (saving won't work —
// they should know why); the grace period only to holders of system.license.view_keys, who can
// act on it. Data is never deleted: the text says so.
import { useMe, usePermissions } from '@nexus/api-client';
import { formatDate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { InlineAlert } from '@nexus/ui';

export function LicenseBanner() {
  const { t, locale } = useI18n();
  const me = useMe();
  const permissions = usePermissions();
  const license = me.data?.license;
  if (!license || license.mode === 'dev' || license.state === 'active') return null;
  if (license.state === 'grace') {
    if (!permissions.has('system.license.view_keys')) return null;
    const until = license.graceUntil ? formatDate(license.graceUntil, { locale }) : '';
    return (
      <InlineAlert tone="warning" className="mb-4">
        {t('license.grace', { date: until })} {t('license.contact')}
      </InlineAlert>
    );
  }
  return (
    <InlineAlert tone="danger" className="sticky top-0 z-20 mb-4">
      <strong>{t('license.readonly')}</strong> {t('license.readonlyHelp')}
    </InlineAlert>
  );
}
