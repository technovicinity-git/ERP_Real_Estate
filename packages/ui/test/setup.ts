// jsdom lacks a few browser APIs that Radix popups (Select, Popover, Tooltip) and sonner use.
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

const proto = Element.prototype as unknown as Record<string, unknown>;
proto['hasPointerCapture'] ??= () => false;
proto['releasePointerCapture'] ??= () => undefined;
proto['setPointerCapture'] ??= () => undefined;
proto['scrollIntoView'] ??= () => undefined;

if (typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}

afterEach(cleanup);
