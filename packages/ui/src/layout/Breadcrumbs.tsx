// Breadcrumbs (14 §3.1): always shown; the last item is the current page. Long items
// truncate, keeping the full text in a tooltip (title) so nothing is lost.
import { ChevronRightIcon } from '@nexus/icons';
import { Fragment } from 'react';

import { cn } from '../lib/cn.js';
import type { LinkComponent } from './link.js';

export interface BreadcrumbItem {
  label: string;
  /** Omit for the current page (last item). */
  href?: string;
}

export interface BreadcrumbsProps {
  items: readonly BreadcrumbItem[];
  /** Accessible name of the nav landmark, e.g. t('ui.breadcrumbs'). */
  label: string;
  linkComponent?: LinkComponent;
  className?: string;
}

export function Breadcrumbs({ items, label, linkComponent = 'a', className }: BreadcrumbsProps) {
  const Link = linkComponent;
  return (
    <nav data-slot="breadcrumbs" aria-label={label} className={cn('min-w-0', className)}>
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          const text = 'max-w-[16rem] truncate';
          return (
            <Fragment key={`${item.label}-${index}`}>
              <li className="flex min-w-0 items-center">
                {last || !item.href ? (
                  <span
                    className={cn(text, last && 'font-medium text-foreground')}
                    title={item.label}
                    aria-current={last ? 'page' : undefined}
                  >
                    {item.label}
                  </span>
                ) : (
                  <Link
                    href={item.href}
                    title={item.label}
                    className={cn(
                      text,
                      'rounded-sm hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    )}
                  >
                    {item.label}
                  </Link>
                )}
              </li>
              {!last ? (
                <li aria-hidden="true" className="flex items-center">
                  <ChevronRightIcon size={14} />
                </li>
              ) : null}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
