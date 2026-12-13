// The build watermark meta tag's source (P9-03): read from erp-api, cached, never breaks a page.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
});

const load = async () => (await import('../src/lib/build')).getBuildTag;

describe('getBuildTag', () => {
  it('returns the API build tag and caches it for 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetch = vi.fn(() =>
      Promise.resolve(Response.json({ build: '1.0.0+wm_0123456789abcdef' })),
    );
    vi.stubGlobal('fetch', fetch);
    const getBuildTag = await load();
    expect(await getBuildTag()).toBe('1.0.0+wm_0123456789abcdef');
    expect(await getBuildTag()).toBe('1.0.0+wm_0123456789abcdef');
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(11 * 60_000);
    await getBuildTag();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('no tag when the API is down or answers something odd; asks again a minute later', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const fetch = vi.fn((): Promise<Response> => Promise.reject(new Error('ECONNREFUSED')));
    vi.stubGlobal('fetch', fetch);
    const getBuildTag = await load();
    expect(await getBuildTag()).toBeNull();
    expect(await getBuildTag()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    fetch.mockImplementation(() => Promise.resolve(Response.json({ build: '<script>' })));
    expect(await getBuildTag()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
