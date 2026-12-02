// Form field (14 §4): visible label, optional hint, inline error. The control is rendered
// by the caller with the ids this component provides, so label, hint and error are wired
// for screen readers (aria-describedby, aria-invalid) with any input.
import { type ReactNode, useId } from 'react';

import { cn } from '../lib/cn.js';

export interface FormFieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
}

export interface FormFieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Shown under the control in the danger colour; marks the control invalid. */
  error?: ReactNode;
  /** Use a fixed id (e.g. for E2E or a summary link); generated otherwise. */
  id?: string;
  className?: string;
  children: (control: FormFieldControlProps) => ReactNode;
}

export function FormField({ label, hint, error, id, className, children }: FormFieldProps) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div data-slot="form-field" className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={controlId} className="text-sm font-medium">
        {label}
      </label>
      {children({
        id: controlId,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
