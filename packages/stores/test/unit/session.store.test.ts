/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';

import { createSessionStore, SESSION_STORAGE_KEY } from '../../src/session.store.js';

afterEach(() => sessionStorage.clear());

const stored = () => JSON.parse(sessionStorage.getItem(SESSION_STORAGE_KEY) ?? 'null') as unknown;

describe('session store', () => {
  it('starts with no company (= the user default company)', () => {
    const s = createSessionStore().getState();
    expect(s.companyId).toBeNull();
    expect(s.branchId).toBeNull();
  });

  it('setCompany sets the company and clears the branch', () => {
    const store = createSessionStore();
    store.getState().setCompany('co-a');
    store.getState().setBranch('br-1');
    store.getState().setCompany('co-b');
    expect(store.getState()).toMatchObject({ companyId: 'co-b', branchId: null });
  });

  it('setting the same company changes nothing (keeps the branch, notifies nobody)', () => {
    const store = createSessionStore();
    store.getState().setCompany('co-a');
    store.getState().setBranch('br-1');
    let notified = 0;
    store.subscribe(() => notified++);
    store.getState().setCompany('co-a');
    expect(notified).toBe(0);
    expect(store.getState().branchId).toBe('br-1');
  });

  it('reset goes back to the default company', () => {
    const store = createSessionStore();
    store.getState().setCompany('co-a');
    store.getState().reset();
    expect(store.getState()).toMatchObject({ companyId: null, branchId: null });
  });

  it('persists company + branch (only) to this tab’s sessionStorage', () => {
    const store = createSessionStore();
    store.getState().setCompany('co-a');
    store.getState().setBranch('br-1');
    expect(stored()).toEqual({ state: { companyId: 'co-a', branchId: 'br-1' }, version: 1 });
  });

  it('does not restore until rehydrate() (first client render matches the server)', async () => {
    createSessionStore().getState().setCompany('co-a');
    const reloaded = createSessionStore();
    expect(reloaded.getState().companyId).toBeNull();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().companyId).toBe('co-a');
  });

  it.each([
    ['corrupt JSON', '{not json'],
    ['wrong shape', JSON.stringify({ state: { companyId: 42, branchId: null }, version: 1 })],
    ['empty id', JSON.stringify({ state: { companyId: '', branchId: null }, version: 1 })],
    ['old version', JSON.stringify({ state: { companyId: 'co-a', branchId: null }, version: 0 })],
  ])('ignores %s in storage', async (_label, raw) => {
    sessionStorage.setItem(SESSION_STORAGE_KEY, raw);
    const store = createSessionStore();
    await store.persist.rehydrate();
    expect(store.getState()).toMatchObject({ companyId: null, branchId: null });
    // still fully usable
    store.getState().setCompany('co-b');
    expect(store.getState().companyId).toBe('co-b');
  });

  it('keeps working when storage throws (private mode / blocked site data)', async () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const { safeStorage } = await import('../../src/store-utils.js');
    const store = createSessionStore({
      storage: safeStorage(() => throwing as unknown as Storage),
    });
    await store.persist.rehydrate();
    store.getState().setCompany('co-a');
    expect(store.getState().companyId).toBe('co-a');
  });
});
