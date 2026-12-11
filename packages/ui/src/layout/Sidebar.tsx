'use client';
// Sidebar navigation (14 §3.1–3.2). Groups of links with icons; the active item has
// aria-current="page". `collapsed`:
//   false  — icons + labels
//   true   — icons only, labels in tooltips (user collapsed it)
//   'auto' — icons only below 1280px, full from 1280px (14 §3.2); labels stay available
//            to screen readers at every width.
// With `onToggleGroup`, labelled groups open and close from their heading (a disclosure
// button with aria-expanded). Closing only applies while labels show: the icon-only rail
// always lists every icon, since there is no heading to open the group again.
import { ChevronDownIcon } from '@nexus/icons';
import { type ReactNode, useId } from 'react';

import { cn } from '../lib/cn.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '../primitives/tooltip.js';
import type { LinkComponent } from './link.js';

export interface SidebarItem {
  id: string;
  label: string;
  href: string;
  /** Decorative icon, e.g. <BuildingIcon /> or <DynamicIcon name="building" />. */
  icon?: ReactNode;
  active?: boolean;
  /** Small count, e.g. pending approvals. */
  badge?: ReactNode;
}

export interface SidebarGroup {
  id: string;
  label?: string;
  items: readonly SidebarItem[];
}

export interface SidebarProps {
  /** Accessible name of the nav landmark, e.g. t('ui.mainNavigation'). */
  label: string;
  groups: readonly SidebarGroup[];
  collapsed?: boolean | 'auto';
  /** Top area (logo). */
  header?: ReactNode;
  /** Bottom area (collapse toggle, version). */
  footer?: ReactNode;
  linkComponent?: LinkComponent;
  /** Ids of the groups shown closed (heading only). */
  closedGroups?: readonly string[];
  /** Makes labelled groups collapsible; called with the group id. */
  onToggleGroup?: (id: string) => void;
  className?: string;
}

export function Sidebar({
  label,
  groups,
  collapsed = false,
  header,
  footer,
  linkComponent = 'a',
  closedGroups = [],
  onToggleGroup,
  className,
}: SidebarProps) {
  const Link = linkComponent;
  const idBase = useId();
  const auto = collapsed === 'auto';
  // Visible label: hidden when collapsed (sr-only keeps the link's accessible name).
  const labelClass = collapsed === true ? 'sr-only' : auto ? 'sr-only xl:not-sr-only' : '';

  return (
    <div
      data-slot="sidebar"
      data-collapsed={String(collapsed)}
      className={cn(
        'flex h-full flex-col bg-surface',
        collapsed === true ? 'w-16' : auto ? 'w-16 xl:w-64' : 'w-64',
        className,
      )}
    >
      {header ? <div className="flex h-14 items-center px-3">{header}</div> : null}
      <nav aria-label={label} className="flex-1 overflow-y-auto px-2 py-2">
        {groups.map((group) => {
          const headingId = `${idBase}-${group.id}`;
          const listId = `${idBase}-${group.id}-list`;
          const collapsible = !!onToggleGroup && !!group.label;
          const closed = collapsible && closedGroups.includes(group.id);
          // Hidden only where labels show (see the header comment).
          const listHidden = !closed ? '' : collapsed === true ? '' : auto ? 'xl:hidden' : 'hidden';
          const headingVisibility =
            collapsed === true ? 'sr-only' : auto ? 'sr-only xl:not-sr-only' : '';
          return (
            <div key={group.id} className="mb-3">
              {group.label && collapsible ? (
                <button
                  type="button"
                  id={headingId}
                  aria-expanded={!closed}
                  aria-controls={listId}
                  onClick={() => onToggleGroup(group.id)}
                  className={cn(
                    // min-h-8: a comfortable touch target (WCAG 2.5.8 asks for 24px at least).
                    'flex min-h-8 w-full items-center gap-1 rounded-control px-2 py-1 text-start text-xs font-medium text-muted-foreground outline-none',
                    'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                    headingVisibility,
                    auto && 'xl:flex',
                  )}
                >
                  <span className="min-w-0 flex-1 break-words">{group.label}</span>
                  <ChevronDownIcon
                    size={14}
                    aria-hidden="true"
                    className={cn('shrink-0 transition-transform', closed && '-rotate-90')}
                  />
                </button>
              ) : group.label ? (
                <div
                  id={headingId}
                  className={cn(
                    'px-2 pb-1 text-xs font-medium text-muted-foreground',
                    headingVisibility,
                  )}
                >
                  {group.label}
                </div>
              ) : null}
              {/* The group heading names its list ("Recent ▸ Dashboard" vs "Home ▸ Dashboard"). */}
              <ul
                id={listId}
                className={cn('flex flex-col gap-0.5', listHidden)}
                aria-labelledby={group.label ? headingId : undefined}
              >
                {group.items.map((item) => {
                  const link = (
                    <Link
                      href={item.href}
                      aria-current={item.active ? 'page' : undefined}
                      className={cn(
                        // min-h, not h: long labels (often in Bangla) wrap instead of being cut.
                        'flex min-h-control items-center gap-3 rounded-control px-2.5 py-1.5 text-sm leading-snug font-medium outline-none transition-colors',
                        'hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring',
                        item.active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
                        collapsed === true && 'justify-center',
                        auto && 'justify-center xl:justify-start',
                      )}
                    >
                      {item.icon ? (
                        <span aria-hidden="true" className="flex shrink-0 items-center">
                          {item.icon}
                        </span>
                      ) : null}
                      <span className={cn('min-w-0 flex-1 break-words', labelClass)}>
                        {item.label}
                      </span>
                      {item.badge && collapsed === false ? (
                        <span className="ml-auto text-xs tabular-nums">{item.badge}</span>
                      ) : null}
                    </Link>
                  );
                  return (
                    <li key={item.id}>
                      {collapsed === true ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{link}</TooltipTrigger>
                          <TooltipContent side="right">{item.label}</TooltipContent>
                        </Tooltip>
                      ) : (
                        link
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>
      {footer ? <div className="border-t px-2 py-2">{footer}</div> : null}
    </div>
  );
}
