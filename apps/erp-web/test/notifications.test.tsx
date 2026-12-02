import { render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { notificationsApi } from '../src/features/shell/notifications-api';
import { NotificationsBell } from '../src/features/shell/NotificationsBell';
import { makeWrapper } from './shell-support';

afterEach(() => {
  vi.restoreAllMocks();
  notificationsApi.reset();
});

describe('NotificationsBell', () => {
  it('names the unread count, lists notifications, and marks all as read', async () => {
    render(<NotificationsBell />, { wrapper: makeWrapper().wrapper });
    const user = userEvent.setup();
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 unread' });
    await user.click(bell);
    const panel = screen.getByRole('dialog', { name: 'Notifications' });
    expect(panel.textContent).toContain('Booking waiting for your approval');
    expect(screen.getAllByText('Unread')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
    expect(screen.queryByText('Unread')).toBeNull();
  });

  it('rolls the optimistic update back when the server refuses', async () => {
    vi.spyOn(notificationsApi, 'markRead').mockRejectedValue(new Error('nope'));
    render(<NotificationsBell />, { wrapper: makeWrapper().wrapper });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    await user.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Notifications, 2 unread' })).toBeTruthy(),
    );
  });

  it('opening a notification marks it read', async () => {
    render(<NotificationsBell />, { wrapper: makeWrapper().wrapper });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 unread' }));
    await user.click(screen.getByRole('link', { name: /3 installments are overdue/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Notifications, 1 unread' })).toBeTruthy(),
    );
  });
});
