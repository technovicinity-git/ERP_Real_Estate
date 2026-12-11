// Back to the list a detail page was opened from (14 §3.1): "← Sales". Sits in PageHeader's
// `breadcrumbs` slot. A real link to the parent list, not history.back(): it works from a
// shared URL or a new tab, and keyboard and screen-reader users know where it goes. The
// accessible name is the destination ("Sales"); the arrow is decorative.
import { ChevronLeftIcon } from '@nexus/icons';

import { cn } from '../lib/cn.js';
import type { LinkComponent } from './link.js';

export interface BackLinkProps {
  href: string;
  /** Where it goes, e.g. t('re.sale.list') → "Sales". */
  label: string;
  linkComponent?: LinkComponent;
  className?: string;
}

export function BackLink({ href, label, linkComponent = 'a', className }: BackLinkProps) {
  const Link = linkComponent;
  return (
    <Link
      href={href}
      data-slot="back-link"
      className={cn(
        // min-h-8: a comfortable touch target on phones.
        '-ms-1 inline-flex min-h-8 items-center gap-1 rounded-control px-1 text-sm text-muted-foreground outline-none',
        'hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <ChevronLeftIcon size={16} />
      <span>{label}</span>
    </Link>
  );
}
