import { ApiError } from '@nexus/api-client';
import type * as Ui from '@nexus/ui';
import { onlineManager } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import ErrorPage from '../src/app/(app)/error';
import { OfflineNotice } from '../src/features/shell/OfflineNotice';
import { makeWrapper } from './shell-support';

const toastSuccess = vi.fn<(m: string) => void>();
vi.mock('@nexus/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof Ui>();
  return {
    ...actual,
    toast: Object.assign(actual.toast, { success: (m: string) => toastSuccess(m) }),
  };
});

afterEach(() => {
  vi.clearAllMocks();
  act(() => onlineManager.setOnline(true));
});

describe('(app)/error', () => {
  it('a FORBIDDEN API error shows "no access" with the request reference', () => {
    const error = new ApiError('FORBIDDEN', 'Forbidden', { httpStatus: 403, requestId: 'req_abc' });
    render(<ErrorPage error={error} reset={vi.fn()} />, { wrapper: makeWrapper().wrapper });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'You don’t have access to this',
    );
    expect(screen.getByText('Error reference: req_abc')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toBeTruthy();
  });

  it('any other error is the generic error state with retry', () => {
    render(<ErrorPage error={new Error('boom')} reset={vi.fn()} />, {
      wrapper: makeWrapper().wrapper,
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('OfflineNotice', () => {
  it('shows the banner while offline and says "Back online" on reconnect', () => {
    render(<OfflineNotice />, { wrapper: makeWrapper().wrapper });
    expect(screen.queryByRole('status')).toBeNull();
    act(() => onlineManager.setOnline(false));
    expect(screen.getByRole('status').textContent).toContain('You’re offline');
    act(() => onlineManager.setOnline(true));
    expect(screen.queryByRole('status')).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith('Back online');
  });
});
