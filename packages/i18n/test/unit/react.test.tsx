// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import bn from '../../src/dictionaries/bn.json' with { type: 'json' };
import en from '../../src/dictionaries/en.json' with { type: 'json' };
import { LOCALE_COOKIE } from '../../src/locales.js';
import { I18nProvider, useI18n } from '../../src/react.js';

afterEach(() => {
  cleanup();
  document.cookie = `${LOCALE_COOKIE}=; Max-Age=0; Path=/`;
});

const mounted = vi.fn();

function Probe() {
  const { locale, t, setLocale } = useI18n();
  useEffect(() => {
    mounted();
  }, []);
  return (
    <div>
      <p data-testid="title">{t('home.title')}</p>
      <p data-testid="locale">{locale}</p>
      <button type="button" onClick={() => void setLocale(locale === 'en' ? 'bn' : 'en')}>
        switch
      </button>
    </div>
  );
}

describe('I18nProvider', () => {
  it('renders the initial language', () => {
    render(
      <I18nProvider locale="bn" messages={bn}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('title').textContent).toBe(bn['home.title']);
  });

  it('switches language instantly without remounting, and remembers it', async () => {
    mounted.mockClear();
    render(
      <I18nProvider locale="en" messages={en}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('title').textContent).toBe(en['home.title']);

    await act(async () => {
      screen.getByRole('button', { name: 'switch' }).click();
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(screen.getByTestId('locale').textContent).toBe('bn'));
    expect(screen.getByTestId('title').textContent).toBe(bn['home.title']);
    expect(mounted).toHaveBeenCalledTimes(1); // same component instance: no reload/remount
    expect(document.cookie).toContain(`${LOCALE_COOKIE}=bn`);
    expect(document.documentElement.lang).toBe('bn');
  });

  it('useI18n outside the provider throws a clear error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow('useI18n() must be used inside <I18nProvider>');
    spy.mockRestore();
  });
});
