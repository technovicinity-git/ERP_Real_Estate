'use client';
// Forms (docs/11 §3.1): react-hook-form + Zod. Every hand-written form:
//   const form = useZodForm(schema, { defaultValues });
//   <form onSubmit={form.handleSubmit(onValid)}> <Field form={form} name="email" label=…>{(p) => <Input {...p} />}</Field>
// Schema messages are i18n keys (`z.string().min(1, 'form.required')`); they are translated when
// shown, so errors follow the UI language. Issues without a key get a generic message by type.
// Server `VALIDATION_FAILED` details are put back on the fields with `setServerErrors`.
import { zodResolver } from '@hookform/resolvers/zod';
import { isApiError } from '@nexus/api-client';
import { englishMessages, type MessageKey, type Translate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  cn,
  FormField,
  type FormFieldControlProps,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nexus/ui';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import {
  Controller,
  type FieldError,
  type FieldErrors,
  type FieldValues,
  get,
  type Path,
  type Resolver,
  useForm,
  type UseFormProps,
  type UseFormRegisterReturn,
  type UseFormReturn,
} from 'react-hook-form';
import type { z } from 'zod';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any Zod object schema
export type FormSchema = z.ZodType<any, FieldValues>;
export type FormInput<S extends FormSchema> = z.input<S> & FieldValues;
export type FormOutput<S extends FormSchema> = z.output<S>;
export type ZodForm<S extends FormSchema> = UseFormReturn<FormInput<S>, unknown, FormOutput<S>>;

/** Generic messages for issues whose message isn't an i18n key (e.g. a contract schema's). */
const BY_TYPE: Partial<Record<string, MessageKey>> = {
  too_small: 'form.required',
  invalid_type: 'form.required',
};

export function isMessageKey(value: unknown): value is MessageKey {
  return typeof value === 'string' && Object.hasOwn(englishMessages, value);
}

/** The text for one error: its key translated, else a generic message for its type. */
export function errorText(error: Pick<FieldError, 'type' | 'message'>, t: Translate): string {
  if (isMessageKey(error.message)) return t(error.message);
  return t(BY_TYPE[String(error.type)] ?? 'form.invalid');
}

/** Translates every message in an errors tree in place (nested objects and arrays). */
export function translateErrors(errors: FieldErrors, t: Translate): void {
  for (const value of Object.values(errors)) {
    if (!value || typeof value !== 'object') continue;
    const node = value as FieldError & Record<string, unknown>;
    if ('type' in node && typeof node.type === 'string') {
      node.message = errorText(node, t);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'ref' && child && typeof child === 'object' && !('nodeType' in child)) {
        translateErrors({ [key]: child }, t);
      }
    }
  }
}

/**
 * react-hook-form with a Zod schema; validation errors come back translated. The schema may be
 * rebuilt between renders (e.g. from loaded data): validation always uses the latest one, and
 * the current language.
 */
export function useZodForm<S extends FormSchema>(
  schema: S,
  options: Omit<UseFormProps<FormInput<S>, unknown, FormOutput<S>>, 'resolver'> = {},
): ZodForm<S> {
  const { t } = useI18n();
  const latest = useRef({ schema, t });
  useEffect(() => {
    latest.current = { schema, t };
  });
  const [resolver] = useState(() => {
    const resolve: Resolver<FormInput<S>, unknown, FormOutput<S>> = async (
      values,
      context,
      opts,
    ) => {
      const current = latest.current;
      const validate = zodResolver(current.schema) as unknown as Resolver<
        FormInput<S>,
        unknown,
        FormOutput<S>
      >;
      const result = await validate(values, context, opts);
      translateErrors(result.errors, current.t);
      return result;
    };
    return resolve;
  });
  return useForm<FormInput<S>, unknown, FormOutput<S>>({
    mode: 'onSubmit',
    reValidateMode: 'onChange',
    shouldFocusError: true,
    ...options,
    resolver,
  });
}

/**
 * Puts a server `VALIDATION_FAILED` / `FIELD_FORBIDDEN` answer back on the fields: `messages`
 * maps a detail path (and optionally its code, `path:code`) to an i18n key. Returns true when
 * at least one field got an error (and focuses the first) — otherwise the caller shows the error.
 */
export function setServerErrors<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown>,
  error: unknown,
  messages: Partial<Record<string, MessageKey>>,
  t: Translate,
): boolean {
  if (!isApiError(error)) return false;
  let first: Path<T> | null = null;
  for (const detail of error.details ?? []) {
    const key = messages[`${detail.path}:${detail.code}`] ?? messages[detail.path];
    if (!key) continue;
    const name = detail.path as Path<T>;
    form.setError(name, { type: 'server', message: t(key) });
    first ??= name;
  }
  if (first) form.setFocus(first);
  return first !== null;
}

/** The error at a (dotted) field path, if any. */
function errorAt(errors: FieldErrors, name: string): FieldError | undefined {
  const value: unknown = get(errors, name);
  return value && typeof value === 'object' && 'type' in value ? (value as FieldError) : undefined;
}

/** Field = FormField (label, hint, error, aria wiring) + `register(name)`. */
export function Field<T extends FieldValues>({
  form,
  name,
  label,
  hint,
  id,
  className,
  children,
}: {
  form: UseFormReturn<T, unknown, unknown>;
  name: Path<T>;
  label: ReactNode;
  hint?: ReactNode;
  id?: string;
  className?: string;
  children: (props: FormFieldControlProps & UseFormRegisterReturn<Path<T>>) => ReactNode;
}) {
  const error = errorAt(form.formState.errors, name);
  return (
    <FormField
      label={label}
      {...(hint ? { hint } : {})}
      {...(error?.message ? { error: error.message } : {})}
      {...(id ? { id } : {})}
      {...(className ? { className } : {})}
    >
      {(control) => children({ ...control, ...form.register(name) })}
    </FormField>
  );
}

/** The error text of a field, for controls rendered without `Field` (Select, checkbox groups). */
export function fieldError<T extends FieldValues>(
  form: UseFormReturn<T, unknown, unknown>,
  name: Path<T>,
): string | undefined {
  return errorAt(form.formState.errors, name)?.message;
}

/** A labelled select bound to a field (Radix Select can't be `register`ed). */
export function SelectField<T extends FieldValues>({
  form,
  name,
  label,
  options,
  placeholder,
  disabled,
  className,
}: {
  form: UseFormReturn<T, unknown, unknown>;
  name: Path<T>;
  label: ReactNode;
  options: readonly { value: string; label: ReactNode }[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const error = errorAt(form.formState.errors, name)?.message;
  return (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <div className={cn('flex flex-col gap-1.5', className)}>
          <span id={`${id}-label`} className="text-sm font-medium">
            {label}
          </span>
          <Select
            value={field.value ?? ''}
            onValueChange={field.onChange}
            {...(disabled ? { disabled } : {})}
          >
            <SelectTrigger
              ref={field.ref}
              aria-labelledby={`${id}-label`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              onBlur={field.onBlur}
            >
              <SelectValue {...(placeholder ? { placeholder } : {})} />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {error ? (
            <p id={`${id}-error`} className="text-xs font-medium text-danger">
              {error}
            </p>
          ) : null}
        </div>
      )}
    />
  );
}
