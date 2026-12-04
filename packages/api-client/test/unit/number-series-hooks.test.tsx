/** @vitest-environment jsdom */
// P1-09: number series hooks — the list is per company and refreshes after writes; the preview
// posts the format being typed.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import {
  numberSeriesKeys,
  usePreviewNumberFormat,
  useUpdateNumberSeries,
} from '../../src/hooks/numbering/index.js';
import { ApiClientProvider } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const CO = '0190f5a2-0000-7000-8000-0000000000c1';
const ID = '0190f5a2-0000-7000-8000-0000000000a1';
const SERIES = {
  id: ID,
  version: 2,
  companyId: CO,
  key: 'mr',
  name: 'Money receipts',
  docType: 're.money_receipt',
  docTypeEnabled: true,
  format: '{PREFIX}-{FY}-{#####}',
  resetPolicy: 'fiscal_yearly',
  branch: null,
  startValue: 1,
  active: true,
  inUse: false,
  nextNumber: 'MR-2026-27-00001',
  lastValue: 0,
  periodKey: 'FY2026',
  updatedAt: '2026-12-04T06:00:00.000Z',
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

describe('number series hooks', () => {
  it('previews the format being typed', async () => {
    let seen: unknown;
    server.use(
      http.post(`${API}/admin/number-series/preview`, async ({ request }) => {
        seen = await request.json();
        return HttpResponse.json({ sample: 'MR-2026-27-00001', problems: [] });
      }),
    );
    const { wrapper } = setup();
    const body = {
      docType: 're.money_receipt',
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly' as const,
    };
    const { result } = renderHook(() => usePreviewNumberFormat(CO, body), { wrapper });
    await waitFor(() => expect(result.current.data?.sample).toBe('MR-2026-27-00001'));
    expect(seen).toEqual(body);
  });

  it('does not preview without a company or a request', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => usePreviewNumberFormat(null, null), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
  });

  it('an update sends the version and refreshes the company list', async () => {
    let seen: unknown;
    server.use(
      http.patch(`${API}/admin/number-series/${ID}`, async ({ request }) => {
        seen = await request.json();
        return HttpResponse.json({ series: { ...SERIES, version: 3, name: 'Receipts' } });
      }),
    );
    const { queryClient, wrapper } = setup();
    queryClient.setQueryData(numberSeriesKeys.list(CO), { items: [SERIES] });
    const { result } = renderHook(() => useUpdateNumberSeries(CO), { wrapper });
    await act(() => result.current.mutateAsync({ id: ID, version: 2, name: 'Receipts' }));
    expect(seen).toEqual({ version: 2, name: 'Receipts' });
    expect(queryClient.getQueryState(numberSeriesKeys.list(CO))?.isInvalidated).toBe(true);
  });
});
