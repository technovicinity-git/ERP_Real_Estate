'use client';
// Keyboard shortcuts sheet ("?", 14 §10).
import { useI18n } from '@nexus/i18n/react';
import { useUiStore } from '@nexus/stores';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@nexus/ui';
import { Fragment } from 'react';

import { shortcutList } from './shortcuts';
import { useModifierKey } from './use-platform';

export function ShortcutsDialog() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.shortcutsOpen);
  const setOpen = useUiStore((s) => s.setShortcutsOpen);
  const mod = useModifierKey();

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('shell.shortcuts.title')}</DialogTitle>
          <DialogDescription>{t('shell.shortcuts.description')}</DialogDescription>
        </DialogHeader>
        <table className="w-full text-sm">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t('shell.shortcuts.keys')}</th>
              <th scope="col">{t('shell.shortcuts.action')}</th>
            </tr>
          </thead>
          <tbody>
            {shortcutList(mod).map((s) => (
              <tr key={s.label} className="border-b last:border-b-0">
                <td className="py-2 pr-4 align-top whitespace-nowrap">
                  {s.keys.map((combo, i) => (
                    <Fragment key={combo.join('+')}>
                      {i > 0 ? ' / ' : null}
                      {combo.map((key, j) => (
                        <Fragment key={key}>
                          {j > 0 ? <span aria-hidden="true"> + </span> : null}
                          <kbd className="inline-flex min-w-6 items-center justify-center rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">
                            {key}
                          </kbd>
                        </Fragment>
                      ))}
                    </Fragment>
                  ))}
                </td>
                <td className="py-2">{t(s.label)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DialogContent>
    </Dialog>
  );
}
