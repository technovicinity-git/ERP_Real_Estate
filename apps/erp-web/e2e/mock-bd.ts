// Mock of the BD compliance API for browser flows (P8-01, P8-03): the tax setup overview (VDS /
// TDS not yet deposited, property VAT mode, rate counts) and loading the standard rates, which
// fills the counts the first time and adds nothing after. erp-api's test/api/bd-compliance.test.ts
// covers the server (rates, the register, challans, certificates, property VAT).
import type { BdOverview } from '@nexus/contracts';
import type { Route } from '@playwright/test';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export class MockBd {
  /** Off: other specs never reach `/bd/*`. */
  on = false;
  /** Standard rates loaded (counts > 0). */
  loaded = false;
  loads = 0;

  overview(): BdOverview {
    return {
      vatRates: this.loaded ? 6 : 0,
      propertyRates: this.loaded ? 5 : 0,
      withholdingRates: this.loaded ? 11 : 0,
      profiles: 1,
      propertyVat: 'added',
      open: {
        vds: { count: 2, amount: '15750.00', oldest: '2026-11-20' },
        tds: { count: 0, amount: '0.00', oldest: null },
      },
    };
  }

  claims(path: string) {
    return this.on && path.startsWith('/bd/');
  }

  handle(route: Route, method: string, path: string) {
    if (method === 'GET' && path === '/bd/overview') return json(route, 200, this.overview());
    if (method === 'POST' && path === '/bd/rates/load-standard') {
      this.loads += 1;
      const first = !this.loaded;
      this.loaded = true;
      return json(
        route,
        200,
        first
          ? { vat: ['VAT-15', 'PVAT-APT-1100'], withholding: ['VDS S065.00', 'TDS ITA-89'] }
          : { vat: [], withholding: [] },
      );
    }
    return json(route, 404, {
      error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'e2e' },
    });
  }
}
