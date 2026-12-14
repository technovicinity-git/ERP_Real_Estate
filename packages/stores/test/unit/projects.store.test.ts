/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';

import {
  createProjectsStore,
  MAX_PROJECT_SCOPES,
  MAX_RECENT_PROJECTS,
  PROJECTS_STORAGE_KEY,
  selectRecentProjects,
} from '../../src/projects.store.js';

afterEach(() => localStorage.clear());

const SCOPE = 'user-1:company-1';

describe('recent projects', () => {
  it('the last used comes first; using one again moves it to the front', () => {
    const s = createProjectsStore();
    s.getState().markUsed(SCOPE, 'p1');
    s.getState().markUsed(SCOPE, 'p2');
    s.getState().markUsed(SCOPE, 'p1');
    expect(selectRecentProjects(SCOPE)(s.getState())).toEqual(['p1', 'p2']);
  });

  it(`keeps ${MAX_RECENT_PROJECTS} per scope`, () => {
    const s = createProjectsStore();
    for (let i = 0; i < MAX_RECENT_PROJECTS + 2; i++) s.getState().markUsed(SCOPE, `p${i}`);
    const ids = selectRecentProjects(SCOPE)(s.getState());
    expect(ids).toHaveLength(MAX_RECENT_PROJECTS);
    expect(ids[0]).toBe(`p${MAX_RECENT_PROJECTS + 1}`);
  });

  it('scopes (user × company) are separate', () => {
    const s = createProjectsStore();
    s.getState().markUsed(SCOPE, 'p1');
    s.getState().markUsed('user-1:company-2', 'p9');
    expect(selectRecentProjects(SCOPE)(s.getState())).toEqual(['p1']);
    expect(selectRecentProjects('user-1:company-2')(s.getState())).toEqual(['p9']);
    expect(selectRecentProjects(null)(s.getState())).toEqual([]);
  });

  it(`keeps the ${MAX_PROJECT_SCOPES} most recently used scopes`, () => {
    const s = createProjectsStore();
    for (let i = 0; i < MAX_PROJECT_SCOPES + 1; i++) s.getState().markUsed(`u:c${i}`, 'p');
    // Using the first scope again keeps it; the second-oldest drops off next.
    s.getState().markUsed('u:c1', 'q');
    s.getState().markUsed('u:c-new', 'p');
    const scopes = Object.keys(s.getState().recent);
    expect(scopes).toHaveLength(MAX_PROJECT_SCOPES);
    expect(scopes).toContain('u:c1');
    expect(scopes).not.toContain('u:c0');
    expect(scopes).not.toContain('u:c2');
  });

  it('the selector is stable while nothing changed (no re-render loop)', () => {
    const s = createProjectsStore();
    const pick = selectRecentProjects('none');
    expect(pick(s.getState())).toBe(pick(s.getState()));
  });
});

describe('persistence', () => {
  it('is saved per device and restored after rehydration', async () => {
    const a = createProjectsStore();
    a.getState().markUsed(SCOPE, 'p1');
    expect(localStorage.getItem(PROJECTS_STORAGE_KEY)).toContain('p1');
    const b = createProjectsStore();
    await b.persist.rehydrate();
    expect(selectRecentProjects(SCOPE)(b.getState())).toEqual(['p1']);
  });

  it('ignores stored data that does not validate', async () => {
    localStorage.setItem(
      PROJECTS_STORAGE_KEY,
      JSON.stringify({ state: { recent: { [SCOPE]: [1, 2] } }, version: 1 }),
    );
    const s = createProjectsStore();
    await s.persist.rehydrate();
    expect(s.getState().recent).toEqual({});
  });
});
