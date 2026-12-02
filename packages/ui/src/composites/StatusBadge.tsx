// Status badge (14 §1.6, §2.1): colour + text, never colour alone (14 §8). Tones cover the
// semantic states and the unit statuses; workflow metadata names a tone per state
// (docs/03 §8 `states[].color`).
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export const STATUS_TONES = [
  'neutral',
  'success',
  'warning',
  'danger',
  'info',
  'available',
  'held',
  'booked',
  'sold',
  'registered',
  'handed-over',
  'blocked',
  'not-for-sale',
] as const;
export type StatusTone = (typeof STATUS_TONES)[number];

// Full class names (Tailwind only generates classes it can see in the source).
const SUBTLE: Record<StatusTone, string> = {
  neutral: 'bg-muted text-foreground',
  success: 'bg-success-subtle text-success-subtle-foreground',
  warning: 'bg-warning-subtle text-warning-subtle-foreground',
  danger: 'bg-danger-subtle text-danger-subtle-foreground',
  info: 'bg-info-subtle text-info-subtle-foreground',
  available: 'bg-status-available-subtle text-status-available-subtle-foreground',
  held: 'bg-status-held-subtle text-status-held-subtle-foreground',
  booked: 'bg-status-booked-subtle text-status-booked-subtle-foreground',
  sold: 'bg-status-sold-subtle text-status-sold-subtle-foreground',
  registered: 'bg-status-registered-subtle text-status-registered-subtle-foreground',
  'handed-over': 'bg-status-handed-over-subtle text-status-handed-over-subtle-foreground',
  blocked: 'bg-status-blocked-subtle text-status-blocked-subtle-foreground',
  'not-for-sale': 'bg-status-not-for-sale-subtle text-status-not-for-sale-subtle-foreground',
};

const SOLID: Record<StatusTone, string> = {
  neutral: 'bg-foreground text-background',
  success: 'bg-success text-success-foreground',
  warning: 'bg-warning text-warning-foreground',
  danger: 'bg-danger text-danger-foreground',
  info: 'bg-info text-info-foreground',
  available: 'bg-status-available text-status-available-foreground',
  held: 'bg-status-held text-status-held-foreground',
  booked: 'bg-status-booked text-status-booked-foreground',
  sold: 'bg-status-sold text-status-sold-foreground',
  registered: 'bg-status-registered text-status-registered-foreground',
  'handed-over': 'bg-status-handed-over text-status-handed-over-foreground',
  blocked: 'bg-status-blocked text-status-blocked-foreground',
  'not-for-sale': 'bg-status-not-for-sale text-status-not-for-sale-foreground',
};

export function isStatusTone(value: unknown): value is StatusTone {
  return typeof value === 'string' && (STATUS_TONES as readonly string[]).includes(value);
}

export interface StatusBadgeProps {
  /** Visible text — always required: colour alone never carries meaning. */
  children: ReactNode;
  /** Unknown tones (e.g. from metadata) fall back to neutral. */
  tone?: StatusTone | (string & {});
  variant?: 'subtle' | 'solid';
  /** Small dot before the text. Default true for subtle. */
  dot?: boolean;
  className?: string;
}

export function StatusBadge({
  children,
  tone = 'neutral',
  variant = 'subtle',
  dot = variant === 'subtle',
  className,
}: StatusBadgeProps) {
  const safeTone: StatusTone = isStatusTone(tone) ? tone : 'neutral';
  return (
    <span
      data-slot="status-badge"
      data-tone={safeTone}
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-sm px-2 py-0.5 text-xs font-medium',
        variant === 'solid' ? SOLID[safeTone] : SUBTLE[safeTone],
        className,
      )}
    >
      {dot ? (
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
