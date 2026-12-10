'use client';
// "Check with the gateway" (P8-04), the coded card `pay.TransactionCheck` on an online payment:
// for an attempt whose IPN never came (or failed / waits for review) the gateway is asked about
// its transaction id; a payment it confirms makes the money receipt. Shown to holders of
// `pay.transaction.check`; a received payment shows its receipt instead.
import { isApiError, useCan, useCheckPayTransaction } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, type RegisteredComponentProps, toast } from '@nexus/ui';
import { useState } from 'react';

export function TransactionCheck({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : '';
  const status = typeof record['status'] === 'string' ? record['status'] : '';
  const receipt = typeof record['collection_no'] === 'string' ? record['collection_no'] : null;
  const can = useCan('pay.transaction.check');
  const check = useCheckPayTransaction(id);
  const [message, setMessage] = useState<string | null>(null);
  if (!id) return null;
  if (status === 'valid')
    return (
      <InlineAlert tone="success">{t('pay.tx.received', { receipt: receipt ?? '' })}</InlineAlert>
    );
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">{t('pay.tx.checkHelp')}</p>
      {message ? <InlineAlert tone="info">{message}</InlineAlert> : null}
      {can ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={check.isPending}
          onClick={() =>
            void check
              .mutateAsync()
              .then((out) => {
                if (out.status === 'valid')
                  toast.success(t('pay.tx.received', { receipt: out.collectionNo ?? '' }));
                setMessage(out.message);
              })
              .catch((e: unknown) => setMessage(isApiError(e) ? e.message : t('errors.network')))
          }
        >
          {check.isPending ? t('pay.tx.checking') : t('pay.tx.check')}
        </Button>
      ) : null}
    </div>
  );
}
