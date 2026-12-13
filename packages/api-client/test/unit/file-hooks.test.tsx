/** @vitest-environment jsdom */
// P1-08: file hooks — the upload sends the raw file with its type and name; attaching refreshes
// the record's attachments; a download link is asked for when needed.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { fileKeys, useAttach, useFileLink, useUploadFile } from '../../src/hooks/files/index.js';
import { ApiClientProvider } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const FILE_ID = '0190f5a2-0000-7000-8000-0000000000f1';
const META = {
  id: FILE_ID,
  name: 'deed.pdf',
  mime: 'application/pdf',
  size: 5,
  sha256: 'abc',
  scanStatus: 'unscanned',
  uploadedBy: null,
  createdAt: '2026-12-04T06:00:00.000Z',
};

function setup() {
  const queryClient = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={testClient()}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe('file hooks', () => {
  it('uploads the raw file with its type and name', async () => {
    const seen: { type?: string | null; name?: string | null; body?: string } = {};
    server.use(
      http.post(`${API}/files`, async ({ request }) => {
        seen.type = request.headers.get('content-type');
        seen.name = new URL(request.url).searchParams.get('name');
        seen.body = await request.text();
        return HttpResponse.json({ file: META }, { status: 201 });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useUploadFile(), { wrapper });
    const file = new File(['%PDF-'], 'দলিল.pdf', { type: 'application/pdf' });
    await act(() => result.current.mutateAsync(file));
    expect(seen).toEqual({ type: 'application/pdf', name: 'দলিল.pdf', body: '%PDF-' });
  });

  it('attaching refreshes the record’s attachments', async () => {
    server.use(
      http.post(`${API}/e/core.user/u1/attachments`, () =>
        HttpResponse.json(
          {
            id: '0190f5a2-0000-7000-8000-0000000000a1',
            entity: 'core.user',
            recordId: 'u1',
            file: META,
            category: null,
            note: null,
            revision: 1,
            supersedesId: null,
            revisionNote: null,
            version: 1,
            createdAt: '2026-12-04T06:00:00.000Z',
            createdBy: null,
          },
          { status: 201 },
        ),
      ),
    );
    const { wrapper, queryClient } = setup();
    queryClient.setQueryData(fileKeys.attachments('core.user', 'u1'), { items: [] });
    const { result } = renderHook(() => useAttach('core.user', 'u1'), { wrapper });
    await act(() => result.current.mutateAsync({ fileId: FILE_ID }));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(fileKeys.attachments('core.user', 'u1'))?.isInvalidated,
      ).toBe(true),
    );
  });

  it('asks for a signed link with the disposition', async () => {
    let body: unknown;
    server.use(
      http.post(`${API}/files/${FILE_ID}/link`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({
          url: '/api/v1/files/x/content?sig=s',
          expiresAt: '2026-12-04T06:05:00.000Z',
        });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useFileLink(), { wrapper });
    const link = await act(() =>
      result.current.mutateAsync({ fileId: FILE_ID, disposition: 'inline' }),
    );
    expect(body).toEqual({ disposition: 'inline' });
    expect(link.url).toContain('sig=s');
  });
});
