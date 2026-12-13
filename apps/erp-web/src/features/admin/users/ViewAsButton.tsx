'use client';
// Start "view as user" (09 §2.6 #8, P1-04c): confirm, then a full load of the home page as
// that user. Refusals (their access is wider than yours, no shared company) are explained in
// the dialog, which stays open.
import { isApiError, useCan, useStartViewAs } from '@nexus/api-client';
import type { AdminUserDetail } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineAlert,
} from '@nexus/ui';
import { useState } from 'react';

import { adminErrorMessage } from '../common';

export function ViewAsButton({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const allowed = useCan('core.rbac.view_as');
  const start = useStartViewAs();
  const [open, setOpen] = useState(false);
  if (!allowed || user.isSelf || user.status !== 'active') return null;
  const name = user.fullName ?? user.username ?? '';
  const missing = isApiError(start.error)
    ? (start.error.details ?? []).filter((d) => d.code === 'view_as_wider').map((d) => d.message)
    : [];

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {t('viewAs.start')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (start.isPending) return;
          setOpen(o);
          if (!o) start.reset();
        }}
      >
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('viewAs.confirmTitle', { name })}</DialogTitle>
            <DialogDescription>{t('viewAs.confirmBody')}</DialogDescription>
          </DialogHeader>
          {start.error ? (
            <InlineAlert>
              {missing.length ? (
                <>
                  {t('viewAs.wider')}
                  <ul className="mt-1 list-disc ps-5">
                    {missing.slice(0, 8).map((m) => (
                      <li key={m} className="font-mono text-xs">
                        {m}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                adminErrorMessage(start.error, t)
              )}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={start.isPending}>
              {t('security.cancel')}
            </Button>
            <Button
              disabled={start.isPending}
              onClick={() =>
                start.mutate(user.id, { onSuccess: () => window.location.assign('/') })
              }
            >
              {start.isPending ? t('viewAs.starting') : t('viewAs.start')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
