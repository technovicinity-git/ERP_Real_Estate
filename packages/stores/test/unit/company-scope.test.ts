// AC (P0-10): switching company clears the query cache (docs/11 §3.3 rule 8).
/** @vitest-environment jsdom */
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { bindCompanyScope } from '../../src/company-scope.js';
import { createGridStore } from '../../src/grid.store.js';
import { createSessionStore } from '../../src/session.store.js';

afterEach(() => sessionStorage.clear());

/** The same wiring erp-web's providers.tsx uses. */
function setup() {
  const session = createSessionStore();
  const grid = createGridStore();
  const queryClient = new QueryClient();
  const onChange = vi.fn(() => {
    queryClient.clear();
    grid.getState().clearAll();
  });
  const unbind = bindCompanyScope(session, onChange);
  queryClient.setQueryData(['entity', 'real_estate.unit', 'list', {}], { data: [{ id: 'u1' }] });
  queryClient.setQueryData(['entity', 'real_estate.unit', 'record', 'u1'], { id: 'u1' });
  grid.getState().setSelection('units', ['u1']);
  return { session, grid, queryClient, onChange, unbind };
}

describe('bindCompanyScope', () => {
  it('switching company clears the query cache and grid selection', () => {
    const { session, grid, queryClient, onChange } = setup();
    session.getState().setCompany('co-b');
    expect(onChange).toHaveBeenCalledWith('co-b', null);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(grid.getState().selection).toEqual({});
  });

  // clear() destroys each query, and destroying cancels its fetch — no cancelQueries() needed.
  it('aborts in-flight requests of the old company, and their data never lands', async () => {
    const { session, queryClient } = setup();
    let signal: AbortSignal | undefined;
    let resolve!: (v: unknown) => void;
    const pending = queryClient.fetchQuery({
      queryKey: ['slow'],
      queryFn: (ctx) => {
        signal = ctx.signal;
        return new Promise((r) => (resolve = r));
      },
    });
    session.getState().setCompany('co-b');
    expect(signal?.aborted).toBe(true);
    resolve({ stale: 'company A' });
    await pending.catch(() => undefined);
    expect(queryClient.getQueryData(['slow'])).toBeUndefined();
  });

  it('setting the same company or another branch does not clear', () => {
    const { session, queryClient, onChange } = setup();
    session.getState().setCompany('co-a');
    onChange.mockClear();
    queryClient.setQueryData(['k'], 1);
    session.getState().setCompany('co-a');
    session.getState().setBranch('br-1');
    expect(onChange).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(['k'])).toBe(1);
  });

  it('reset (logout / default company) also clears', () => {
    const { session, queryClient } = setup();
    session.getState().setCompany('co-a');
    queryClient.setQueryData(['k'], 1);
    session.getState().reset();
    expect(queryClient.getQueryData(['k'])).toBeUndefined();
  });

  it('unbinding stops it', () => {
    const { session, queryClient, onChange, unbind } = setup();
    unbind();
    session.getState().setCompany('co-b');
    expect(onChange).not.toHaveBeenCalled();
    expect(queryClient.getQueryCache().getAll()).not.toHaveLength(0);
  });
});
