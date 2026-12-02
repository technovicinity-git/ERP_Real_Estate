// Error state (14 §6): friendly message, retry, and a support reference
// ("Error ref: req_01J…"). All text comes from props.
import { AlertIcon } from '@nexus/icons';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';

type RetryProps =
  { onRetry: () => void; retryLabel: string } | { onRetry?: undefined; retryLabel?: undefined };

export type ErrorStateProps = RetryProps & {
  title: ReactNode;
  description?: ReactNode;
  /** Support reference line, e.g. t('state.error.reference', { ref: requestId }). */
  reference?: ReactNode;
  headingLevel?: 1 | 2 | 3;
  className?: string;
};

export function ErrorState({
  title,
  description,
  reference,
  onRetry,
  retryLabel,
  headingLevel = 2,
  className,
}: ErrorStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <section
      data-slot="error-state"
      role="alert"
      className={cn(
        'mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-12 text-center',
        className,
      )}
    >
      <div className="flex size-14 items-center justify-center rounded-full bg-danger-subtle text-danger-subtle-foreground">
        <AlertIcon size={24} />
      </div>
      <Heading className="text-lg font-semibold">{title}</Heading>
      {description ? <p className="text-muted-foreground">{description}</p> : null}
      {reference ? <p className="text-xs break-all text-muted-foreground">{reference}</p> : null}
      {onRetry ? (
        <Button className="mt-2" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </section>
  );
}
