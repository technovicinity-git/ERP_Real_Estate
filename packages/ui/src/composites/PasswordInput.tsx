'use client';
// Password input with a show/hide toggle (09 §1 login, password change). The toggle is a
// real button (aria-pressed) after the input; its labels come in as props (no hard-coded
// text in packages/ui).
import { type ComponentProps, useState } from 'react';

import { cn } from '../lib/cn.js';
import { Input } from '../primitives/input.js';

export type PasswordInputProps = Omit<ComponentProps<'input'>, 'type'> & {
  showLabel: string;
  hideLabel: string;
};

export function PasswordInput({ showLabel, hideLabel, className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <div data-slot="password-input" className="relative">
      <Input {...props} type={visible ? 'text' : 'password'} className={cn('pr-20', className)} />
      <button
        type="button"
        aria-pressed={visible}
        aria-label={visible ? hideLabel : showLabel}
        onClick={() => setVisible((v) => !v)}
        className="absolute inset-y-1 right-1 rounded-control px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {visible ? hideLabel : showLabel}
      </button>
    </div>
  );
}
