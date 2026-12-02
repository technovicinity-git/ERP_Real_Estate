import type * as Ui from '@nexus/ui';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CompanySwitcher } from '../src/features/shell/CompanySwitcher';
import { CurrentCompany } from '../src/features/shell/CurrentCompany';
import { DEVELOPERS, meFixture, PROPERTIES } from './fixtures/me';
import { makeWrapper } from './shell-support';

const toastSuccess = vi.fn<(message: string) => void>();
vi.mock('@nexus/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  toast: { success: (message: string) => toastSuccess(message) },
}));

afterEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});

function setup(me = meFixture()) {
  return makeWrapper({ me });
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
    const trigger = screen.getByRole('combobox', { name: `Company ${DEVELOPERS.name}` });
    expect(trigger.textContent).toContain(DEVELOPERS.name);
    expect(screen.getByTestId('current-company').textContent).toBe(
      `Current company: ${DEVELOPERS.name}`,
    );
  });

  it('switching sets the tab’s company, updates the page and confirms with a toast', async () => {
    const stores = renderSwitcher();
    const user = userEvent.setup();
    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: PROPERTIES.name }));

    expect(stores.session.getState().companyId).toBe(PROPERTIES.id);
    expect(screen.getByTestId('current-company').textContent).toBe(
      `Current company: ${PROPERTIES.name}`,
    );
    expect(toastSuccess).toHaveBeenCalledWith(`Switched to ${PROPERTIES.name}`);
  });

  it('a saved company the user cannot access falls back to the default', () => {
    sessionStorage.setItem(
      'nexus.session',
      JSON.stringify({ state: { companyId: 'gone', branchId: null }, version: 1 }),
    );
    renderSwitcher();
    expect(screen.getByRole('combobox').textContent).toContain(DEVELOPERS.name);
  });

  it('with one company it is plain text, not a control', () => {
    const { wrapper } = setup(
      meFixture({ companies: [{ ...DEVELOPERS, isDefault: true, branchIds: null }] }),
    );
    render(<CompanySwitcher />, { wrapper });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText(DEVELOPERS.name)).toBeTruthy();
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
    expect(html).not.toContain(DEVELOPERS.name);
  });
});
