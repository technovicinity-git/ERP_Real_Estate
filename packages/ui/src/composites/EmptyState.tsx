// Empty state (14 §4.1, §10): explains what belongs here and offers the next step,
// e.g. "No bookings yet — Create booking", or "No results for these filters — Clear filters".
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  /** Decorative icon, e.g. <BookingIcon size={32} />. */
  icon?: ReactNode;
  /** Primary next step (button or link). */
  action?: ReactNode;
  /** Heading level for the title, to fit the page outline (1 when it is the whole page). Default 2. */
  headingLevel?: 1 | 2 | 3 | 4;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  headingLevel = 2,
  className,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <section
      data-slot="empty-state"
      className={cn(
        'mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-12 text-center',
        className,
      )}
    >
      {icon ? (
        <div className="flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <Heading className="text-lg font-semibold">{title}</Heading>
      {description ? <p className="text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </section>
  );
}
