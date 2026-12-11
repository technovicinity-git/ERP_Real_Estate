'use client';
// Shared pieces of the purchase cards (P6-03): record links, the scrollable table region and
// status badges for purchase orders and statements.
import type { ORDER_STATUSES } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { Badge } from '@nexus/ui';
import type { ReactNode } from 'react';

type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS: Record<OrderStatus, MessageKey> = {
  draft: 'pur.status.draft',
  pending_approval: 'pur.status.pendingApproval',
  approved: 'pur.status.approved',
  partially_received: 'pur.status.partiallyReceived',
  received: 'pur.status.received',
  closed: 'pur.status.closed',
  cancelled: 'pur.status.cancelled',
};

/** `/e/purchase/order/<id>` (or the list / new form without an id). */
export function recordHref(entity: string, id?: string) {
  const [module, name] = entity.split('.');
  return `/e/${module}/${name}${id ? `/${id}` : ''}`;
}

export function StatusBadge({ status, label }: { status: string; label: string }) {
  const variant =
    status === 'cancelled'
      ? 'destructive'
      : status === 'approved' || status === 'received'
        ? 'default'
        : status === 'draft' || status === 'closed'
          ? 'outline'
          : 'secondary';
  return <Badge variant={variant}>{label}</Badge>;
}

export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="relative overflow-x-auto rounded-card border"
    >
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}
