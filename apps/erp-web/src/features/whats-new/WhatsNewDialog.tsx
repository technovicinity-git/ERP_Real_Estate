'use client';
// "What's new" after an update (P9-13, 14 §10): the current release's notes, once per device.
// The device remembers the release it has seen in the preferences cookie; a device that never
// saw one just remembers the current release (see `shouldShow`). Closing marks it seen.
import { useI18n } from '@nexus/i18n/react';
import { usePreferencesStore } from '@nexus/stores';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nexus/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useIsClient } from '../../lib/use-is-client';
import type { Block } from '../help/markdown';
import { Markdown } from '../help/MarkdownView';
import { shouldShow } from './notes';

export interface WhatsNewDialogProps {
  /** The release this build is (the newest section of the notes); null = no notes. */
  version: string | null;
  blocks: Block[];
}

export function WhatsNewDialog({ version, blocks }: WhatsNewDialogProps) {
  const { t } = useI18n();
  const seen = usePreferencesStore((s) => s.seenVersion);
  const setSeen = usePreferencesStore((s) => s.setSeenVersion);
  // Decided from the release seen when the page loaded (the store starts from the cookie the
  // server read); marking it seen on close must not change that decision mid-way.
  const [seenAtLoad] = useState(seen);
  const [dismissed, setDismissed] = useState(false);
  // After hydration only: the server never renders the dialog open.
  const hydrated = useIsClient();
  const open = hydrated && !dismissed && version !== null && shouldShow(seenAtLoad, version);

  // A device that never saw notes just remembers this release (an external store, not state).
  useEffect(() => {
    if (version && seenAtLoad === null) setSeen(version);
  }, [version, seenAtLoad, setSeen]);

  if (!version) return null;
  const close = () => {
    setDismissed(true);
    setSeen(version);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent
        closeLabel={t('shell.nav.close')}
        className="max-h-[85vh] max-w-lg overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t('whatsNew.titleFor', { version })}</DialogTitle>
          <DialogDescription>{t('whatsNew.description')}</DialogDescription>
        </DialogHeader>
        <Markdown blocks={blocks} />
        <DialogFooter>
          <Button asChild variant="outline">
            <Link href="/whats-new" onClick={close}>
              {t('whatsNew.all')}
            </Link>
          </Button>
          <Button type="button" onClick={close}>
            {t('whatsNew.ok')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
