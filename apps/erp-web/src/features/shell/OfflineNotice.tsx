'use client';
// Offline banner at the top of the content + "Back online" toast on reconnect (14 §6).
import { useI18n } from '@nexus/i18n/react';
import { OfflineBanner, toast } from '@nexus/ui';
import { useEffect, useRef } from 'react';

import { useOnline } from './use-online';

export function OfflineNotice() {
  const { t } = useI18n();
  const online = useOnline();
  const wasOffline = useRef(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
    } else if (wasOffline.current) {
      wasOffline.current = false;
      toast.success(t('shell.online.back'), { id: 'back-online' });
    }
  }, [online, t]);

  if (online) return null;
  return (
    <OfflineBanner
      className="mb-4"
      title={t('shell.offline.title')}
      description={t('shell.offline.description')}
    />
  );
}
