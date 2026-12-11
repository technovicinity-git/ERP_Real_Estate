// Page header (14 §4.1–4.2): breadcrumbs, title (the page's only h1), status, key facts,
// one primary action and secondary actions. Wraps on narrow screens; long titles break.
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export interface PageHeaderProps {
  title: ReactNode;
  /** One sentence under the title. */
  description?: ReactNode;
  /** e.g. <StatusBadge> next to the title (documents). */
  status?: ReactNode;
  /** e.g. <Breadcrumbs>. */
  breadcrumbs?: ReactNode;
  /** Key facts row (customer, unit, amount, due). */
  meta?: ReactNode;
  /** The one obvious action for this screen (14 §1.2). */
  primaryAction?: ReactNode;
  /** Secondary actions, shown before the primary one (e.g. a ⋯ menu). */
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  status,
  breadcrumbs,
  meta,
  primaryAction,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header data-slot="page-header" className={cn('flex flex-col gap-3 pb-4', className)}>
      {breadcrumbs}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{title}</h1>
            {status}
          </div>
          {description ? (
            <p className="mt-1 max-w-prose text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {primaryAction || actions ? (
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            {primaryAction}
          </div>
        ) : null}
      </div>
      {meta ? (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">{meta}</div>
      ) : null}
    </header>
  );
}
