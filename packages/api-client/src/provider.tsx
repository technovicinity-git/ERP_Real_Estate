'use client';
// Gives hooks the HTTP client through context — no module-level singleton, so it is safe
// with SSR and easy to replace in tests.
import { createContext, type ReactNode, useContext } from 'react';

import type { HttpClient } from './http.js';

const HttpContext = createContext<HttpClient | null>(null);

export function ApiClientProvider({ http, children }: { http: HttpClient; children: ReactNode }) {
  return <HttpContext.Provider value={http}>{children}</HttpContext.Provider>;
}

export function useHttp(): HttpClient {
  const http = useContext(HttpContext);
  if (!http) throw new Error('useHttp() must be used inside <ApiClientProvider>');
  return http;
}
