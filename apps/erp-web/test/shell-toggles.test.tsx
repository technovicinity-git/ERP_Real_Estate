import { englishMessages } from '@nexus/i18n';
import { I18nProvider } from '@nexus/i18n/react';
import type * as Ui from '@nexus/ui';
import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { ThemeProvider } from 'next-themes';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LanguageToggle } from '../src/features/shell/LanguageToggle';
import { ThemeToggle } from '../src/features/shell/ThemeToggle';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const toastSuccess = vi.fn<(message: string) => void>();
vi.mock('@nexus/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  toast: {
    success: (message: string) => {
      toastSuccess(message);
    },
  },
}));

beforeAll(() => {
  // jsdom has no matchMedia; next-themes needs it for the system theme.
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.documentElement.className = '';
  localStorage.clear();
});

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
      <I18nProvider locale="en" messages={englishMessages}>
        {children}
      </I18nProvider>
    </ThemeProvider>
  );
}

const user = userEvent.setup();

describe('LanguageToggle', () => {
  it('offers the other language by its own name, with a descriptive accessible name', () => {
    render(<LanguageToggle />, { wrapper: Wrapper });
    const button = screen.getByRole('button', { name: 'Switch language to বাংলা' });
    expect(button.textContent).toBe('বাংলা');
    expect(button.querySelector('[lang="bn"]')).not.toBeNull();
  });

  it('switches language, refreshes server components and confirms in the new language', async () => {
    render(<LanguageToggle />, { wrapper: Wrapper });
    await user.click(screen.getByRole('button', { name: 'Switch language to বাংলা' }));

    // Now in Bangla, offering English.
    expect(
      await screen.findByRole('button', { name: 'ভাষা পরিবর্তন করে English করুন' }),
    ).toBeTruthy();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toastSuccess).toHaveBeenCalledWith('ভাষা পরিবর্তন করে বাংলা করা হয়েছে');
    expect(document.documentElement.lang).toBe('bn');
  });
});

describe('ThemeToggle', () => {
  it('is a toggle button that reports and flips dark mode', async () => {
    render(<ThemeToggle />, { wrapper: Wrapper });
    const button = screen.getByRole('button', { name: 'Dark mode' });
    expect(button.getAttribute('aria-pressed')).toBe('false');

    await user.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
