/** @vitest-environment jsdom */
// P1-10: the bell marks read optimistically (and rolls back); provider writes refresh the list;
// a template preview posts what is being typed.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import {
  messagingKeys,
  useCreateProvider,
  usePreviewTemplate,
} from '../../src/hooks/messaging/index.js';
import {
  notificationKeys,
  useMarkNotificationsRead,
  useNotifications,
} from '../../src/hooks/notifications/index.js';
import { ApiClientProvider } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const N1 = '0190f5a2-0000-7000-8000-00000000e001';
const N2 = '0190f5a2-0000-7000-8000-00000000e002';
const note = (id: string, readAt: string | null = null) => ({
  id,
  kind: 'core.demo',
  title: { en: 'T', bn: 'ট' },
  body: { en: 'B', bn: 'ব' },
  link: null,
  createdAt: '2026-12-04T06:00:00.000Z',
  readAt,
});

function setup() {
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={testClient()}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe('notification hooks', () => {
  it('marks read at once, and rolls back when the server refuses', async () => {
    let fail = false;
    server.use(
      http.get(`${API}/notifications`, () =>
        HttpResponse.json({ items: [note(N1), note(N2)], nextCursor: null, unread: 2 }),
      ),
      http.post(`${API}/notifications/read`, () =>
        fail
          ? HttpResponse.json(
              { error: { code: 'INTERNAL', message: 'x', requestId: 'r' } },
              { status: 500 },
            )
          : HttpResponse.json({ unread: 1 }),
      ),
    );
    const { wrapper, queryClient } = setup();
    const list = renderHook(() => useNotifications(), { wrapper });
    await waitFor(() => expect(list.result.current.data?.unread).toBe(2));
    const mark = renderHook(() => useMarkNotificationsRead(), { wrapper });
    fail = true;
    await act(async () => {
      await mark.result.current.mutateAsync([N1]).catch(() => undefined);
    });
    await waitFor(() =>
      expect(queryClient.getQueryData<{ unread: number }>(notificationKeys.list())?.unread).toBe(2),
    );
  });
});

describe('messaging hooks', () => {
  it('creating a provider refreshes the provider list', async () => {
    server.use(
      http.post(`${API}/admin/integrations/providers`, () =>
        HttpResponse.json(
          {
            provider: {
              id: N1,
              version: 1,
              channel: 'sms',
              name: 'GW',
              kind: 'http',
              preset: null,
              config: {},
              secrets: { apiKey: { set: true } },
              priority: 1,
              enabled: true,
              updatedAt: '2026-12-04T06:00:00.000Z',
            },
          },
          { status: 201 },
        ),
      ),
    );
    const { wrapper, queryClient } = setup();
    queryClient.setQueryData(messagingKeys.providers(), { items: [], emailFallback: true });
    const { result } = renderHook(() => useCreateProvider(), { wrapper });
    await act(() =>
      result.current.mutateAsync({
        channel: 'sms',
        name: 'GW',
        config: {},
        secrets: { apiKey: 'k' },
      }),
    );
    expect(queryClient.getQueryState(messagingKeys.providers())?.isInvalidated).toBe(true);
  });

  it('previews the template text being typed', async () => {
    let seen: unknown;
    server.use(
      http.post(`${API}/admin/message-templates/preview`, async ({ request }) => {
        seen = await request.json();
        return HttpResponse.json({ subject: null, text: 'Hi Rahim', problems: [], sms: null });
      }),
    );
    const { wrapper } = setup();
    const body = {
      key: 're.x',
      channel: 'sms' as const,
      locale: 'en' as const,
      body: 'Hi {{name}}',
    };
    const { result } = renderHook(() => usePreviewTemplate(body), { wrapper });
    await waitFor(() => expect(result.current.data?.text).toBe('Hi Rahim'));
    expect(seen).toEqual(body);
  });
});
