// The form helper (docs/11 §3.1): Zod schema → react-hook-form, messages as i18n keys translated
// in the UI language, generic messages for schemas without keys, server errors back on fields.
import { ApiError } from '@nexus/api-client';
import { englishMessages, loadMessages } from '@nexus/i18n';
import { act, render, renderHook, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { errorText, Field, setServerErrors, translateErrors, useZodForm } from '../src/lib/form';
import { makeWrapper } from './shell-support';

const t = (key: string) => (englishMessages as Record<string, string>)[key] ?? key;

const Schema = z
  .object({
    email: z.string().pipe(z.email('auth.forgot.emailInvalid')),
    name: z.string().min(1, 'form.required'),
    confirm: z.string(),
  })
  .refine((v) => v.confirm === v.name, { path: ['confirm'], message: 'auth.password.mismatch' });

describe('error messages', () => {
  it('a message that is an i18n key is translated; others get a generic message by type', () => {
    expect(errorText({ type: 'custom', message: 'auth.password.mismatch' }, t)).toBe(
      "The two new passwords don't match.",
    );
    expect(errorText({ type: 'too_small', message: 'Too short' }, t)).toBe('This is required.');
    expect(errorText({ type: 'invalid_format', message: 'Use a valid e-mail' }, t)).toBe(
      "This value isn't valid.",
    );
  });

  it('translates nested errors (objects and arrays) in place', () => {
    const errors = {
      lines: [{ amount: { type: 'too_small', message: 'x' } }],
      party: { name: { type: 'custom', message: 'form.required' } },
    };
    translateErrors(errors as never, t);
    expect(errors.lines[0]!.amount.message).toBe('This is required.');
    expect(errors.party.name.message).toBe('This is required.');
  });
});

/** Reads `errors` during render, as forms do — react-hook-form only updates what is read. */
function useWatchedForm<S extends Parameters<typeof useZodForm>[0]>(
  schema: S,
  options: Parameters<typeof useZodForm<S>>[1],
) {
  const form = useZodForm(schema, options);
  const { errors } = form.formState;
  return { form, errors };
}

describe('useZodForm', () => {
  it('validates with the schema and returns translated errors (English and Bangla)', async () => {
    for (const locale of ['en', 'bn'] as const) {
      const messages = locale === 'bn' ? await loadMessages('bn') : undefined;
      const { wrapper } = makeWrapper({ locale, ...(messages ? { messages } : {}) });
      const { result } = renderHook(
        () => useWatchedForm(Schema, { defaultValues: { email: 'nope', name: '', confirm: 'x' } }),
        { wrapper },
      );
      await act(() => result.current.form.trigger());
      const errors = result.current.errors;
      if (locale === 'en') {
        expect(errors.email?.message).toBe('Enter a valid e-mail address.');
        expect(errors.name?.message).toBe('This is required.');
      } else {
        expect(errors.name?.message).toBe('এটি আবশ্যক।');
      }
    }
  });

  it('always validates with the latest schema (rebuilt from loaded data)', async () => {
    const { wrapper } = makeWrapper();
    const make = (known: string[]) =>
      z.object({ key: z.string().refine((k) => known.includes(k), 'admin.overrides.unknownKey') });
    const { result, rerender } = renderHook(
      ({ known }) => useWatchedForm(make(known), { defaultValues: { key: 're.unit.read' } }),
      { wrapper, initialProps: { known: [] as string[] } },
    );
    await act(() => result.current.form.trigger());
    expect(result.current.errors.key?.message).toBe('Choose a permission from the list.');
    rerender({ known: ['re.unit.read'] });
    await act(() => result.current.form.trigger());
    expect(result.current.errors.key).toBeUndefined();
  });

  it('server VALIDATION_FAILED details go back on the fields (path or path:code), first focused', () => {
    const { wrapper } = makeWrapper();
    const { result } = renderHook(
      () => useWatchedForm(Schema, { defaultValues: { email: '', name: '', confirm: '' } }),
      { wrapper },
    );
    const error = new ApiError('VALIDATION_FAILED', 'Invalid', {
      httpStatus: 400,
      details: [
        { path: 'name', code: 'same_as_current', message: 'x' },
        { path: 'email', code: 'incorrect', message: 'y' },
        { path: 'unknown', code: 'z', message: 'z' },
      ],
    });
    let mapped = false;
    act(() => {
      mapped = setServerErrors(
        result.current.form,
        error,
        {
          'name:same_as_current': 'auth.password.sameAsCurrent',
          email: 'auth.forgot.emailInvalid',
        },
        t,
      );
    });
    expect(mapped).toBe(true);
    expect(result.current.errors.name?.message).toBe(t('auth.password.sameAsCurrent'));
    expect(result.current.errors.email?.message).toBe('Enter a valid e-mail address.');
    expect(setServerErrors(result.current.form, new Error('network'), {}, t)).toBe(false);
  });
});

describe('Field', () => {
  function Form() {
    const form = useZodForm(Schema, { defaultValues: { email: '', name: '', confirm: '' } });
    return (
      <form noValidate onSubmit={(e) => void form.handleSubmit(() => undefined)(e)}>
        <Field form={form} name="name" label="Name" hint="Your full name">
          {(field) => <input {...field} />}
        </Field>
        <button type="submit">Save</button>
      </form>
    );
  }

  it('wires label, hint and error to the input, and focuses the first invalid field', async () => {
    const { wrapper } = makeWrapper();
    render(<Form />, { wrapper });
    const input = screen.getByLabelText('Name');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain('error');
    expect(screen.getByText('This is required.')).toBeTruthy();
    expect(document.activeElement).toBe(input);
    await userEvent.setup().type(input, 'Salma');
    expect(input.getAttribute('aria-invalid')).toBeNull(); // re-validated on change
  });
});
