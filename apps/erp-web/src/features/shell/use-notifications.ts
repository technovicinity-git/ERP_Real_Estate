'use client';
// The bell's server state comes from @nexus/api-client (P1-10: GET/POST /notifications).
import type { NotificationsResponse } from '@nexus/contracts';

export { notificationKeys, useMarkNotificationsRead, useNotifications } from '@nexus/api-client';

export const unreadCount = (data: NotificationsResponse | undefined) => data?.unread ?? 0;
