// Inline alert for a form or page section (14 §6): why something failed, or a short notice
// ("Your session ended"). Errors are role="alert" (announced at once), others role="status"
// (warnings included: they advise, they don't interrupt).
import { AlertIcon, CheckIcon, InfoIcon } from '@nexus/icons';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';

export type InlineAlertTone = 'danger' | 'warning' | 'info' | 'success';

export interface InlineAlertProps {
  tone?: InlineAlertTone;
  children: ReactNode;
  className?: string;
}

const tones: Record<InlineAlertTone, string> = {
  danger: 'border-danger/40 bg-danger-subtle text-danger-subtle-foreground',
  warning: 'border-warning/40 bg-warning-subtle text-warning-subtle-foreground',
  info: 'border-info/40 bg-info-subtle text-info-subtle-foreground',
  success: 'border-success/40 bg-success-subtle text-success-subtle-foreground',
};

const icons = { danger: AlertIcon, warning: AlertIcon, info: InfoIcon, success: CheckIcon };

export function InlineAlert({ tone = 'danger', children, className }: InlineAlertProps) {
  const Icon = icons[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      data-slot="inline-alert"
      className={cn(
        'flex items-start gap-2 rounded-card border px-3 py-2 text-sm',
        tones[tone],
        className,
      )}
    >
      <Icon size={16} className="mt-0.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
