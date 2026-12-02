import { englishMessages } from '@nexus/i18n';
import { I18nProvider } from '@nexus/i18n/react';
import { createStores, StoresProvider } from '@nexus/stores';
import type * as Ui from '@nexus/ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CompanySwitcher } from '../src/features/shell/CompanySwitcher';
import { CurrentCompany } from '../src/features/shell/CurrentCompany';
import { SHELL_FIXTURE } from '../src/features/shell/fixtures';
import { shellKeys } from '../src/features/shell/use-shell-data';

const toastSuccess = vi.fn<(message: string) => void>();
vi.mock('@nexus/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  toast: { success: (message: string) => toastSuccess(message) },
}));

afterEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

const [DEVELOPERS, PROPERTIES] = SHELL_FIXTURE.companies;

function setup(data = SHELL_FIXTURE) {
  const stores = createStores();
  const queryClient = new QueryClient();
  queryClient.setQueryData(shellKeys.bootstrap, data);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <I18nProvider locale="en" messages={englishMessages}>
        <StoresProvider stores={stores}>{children}</StoresProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  return { stores, wrapper };
}

function renderSwitcher() {
  const { wrapper, stores } = setup();
  render(
    <>
      <CompanySwitcher />
      <CurrentCompany />
    </>,
    { wrapper },
  );
  return stores;
}

describe('CompanySwitcher', () => {
  it('shows the default company, named "Company" for screen readers', () => {
    renderSwitcher();
    const trigger = screen.getByRole('combobox', { name: `Company ${DEVELOPERS!.name}` });
    expect(trigger.textContent).toContain(DEVELOPERS!.name);
    expect(screen.getByTestId('current-company').textContent).toBe(
      `Current company: ${DEVELOPERS!.name}`,
    );
  });

  it('switching sets the tab’s company, updates the page and confirms with a toast', async () => {
    const stores = renderSwitcher();
    const user = userEvent.setup();
    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: PROPERTIES!.name }));

    expect(stores.session.getState().companyId).toBe(PROPERTIES!.id);
    expect(screen.getByTestId('current-company').textContent).toBe(
      `Current company: ${PROPERTIES!.name}`,
    );
    expect(toastSuccess).toHaveBeenCalledWith(`Switched to ${PROPERTIES!.name}`);
  });

  it('a saved company the user cannot access falls back to the default', () => {
    sessionStorage.setItem(
      'nexus.session',
      JSON.stringify({ state: { companyId: 'gone', branchId: null }, version: 1 }),
    );
    renderSwitcher();
    expect(screen.getByRole('combobox').textContent).toContain(DEVELOPERS!.name);
  });

  it('with one company it is plain text, not a control', () => {
    const { wrapper } = setup({ ...SHELL_FIXTURE, companies: [DEVELOPERS!] });
    render(<CompanySwitcher />, { wrapper });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(DEVELOPERS!.name)).toBeTruthy();
  });

  it('server HTML shows a skeleton, never a guessed company (no flash after reload)', () => {
    const { wrapper } = setup();
    const html = renderToString(
      wrapper({
        children: (
          <>
            <CompanySwitcher />
            <CurrentCompany />
          </>
        ),
      }),
    );
    expect(html).toContain('Loading company…');
    expect(html).not.toContain(DEVELOPERS!.name);
  });
});
