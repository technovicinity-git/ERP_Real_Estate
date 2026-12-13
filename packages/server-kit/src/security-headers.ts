// Security headers of the JSON APIs (docs/09 §6, P9-08): nothing an API answers is ever framed,
// sniffed, cached, shared across origins or allowed to run anything. Routes that send a document
// of their own (file downloads, print previews) set their own Content-Security-Policy and
// Cache-Control after this.
import type { RequestHandler } from 'express';

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function securityHeaders(): RequestHandler {
  return (_req, res, next) => {
    res.set(API_SECURITY_HEADERS);
    next();
  };
}
