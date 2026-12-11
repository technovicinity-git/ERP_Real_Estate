'use client';
// Print a record (P2-14): the templates the user may use for its entity; the PDF opens in a new
// tab when ready (cached PDFs at once, new ones after the worker has rendered them).
import { usePrint, usePrintTemplates } from '@nexus/api-client';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PrintIcon } from '@nexus/icons';
import { Button, Popover, PopoverContent, PopoverTrigger, toast } from '@nexus/ui';
import { useState } from 'react';

export function PrintMenu({ entityKey, id }: { entityKey: string; id: string }) {
  const { t, locale } = useI18n();
  const templates = usePrintTemplates(entityKey);
  const print = usePrint();
  const [open, setOpen] = useState(false);
  const items = templates.data?.items ?? [];
  if (!items.length) return null;
  const run = (template: string) => {
    setOpen(false);
    toast(t('print.preparing'));
    print.mutate(
      { template, entity: entityKey, recordId: id },
      {
        onSuccess: (url) => window.open(url, '_blank', 'noopener'),
        onError: (e) =>
          toast.error(t('print.failed', { reason: e instanceof Error ? e.message : '' })),
      },
    );
  };
  return items.length === 1 ? (
    <Button
      type="button"
      variant="outline"
      onClick={() => run(items[0]!.key)}
      disabled={print.isPending}
    >
      <PrintIcon size={16} />
      {t('print.button')}
    </Button>
  ) : (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={print.isPending}>
          <PrintIcon size={16} />
          {t('print.button')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-56 flex-col gap-1 p-1"
        aria-label={t('print.choose')}
      >
        {items.map((item) => (
          <Button
            key={item.key}
            type="button"
            variant="ghost"
            className="justify-start"
            onClick={() => run(item.key)}
          >
            {resolveText(item.label, locale)}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
