// Mock of the inventory API for browser flows (P6-01, P6-02): the item entity, its form (with the
// coded `inv.ItemStock` card) and the stock reports come from the REAL @nexus/module-inventory
// manifest merged with its dependencies, so the screens render the shipped metadata. Stock
// figures are a sample: cement held at a project site and the central store.
// erp-api's test/api/inventory.test.ts covers the server (valuation, postings, reversals).
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as inventory, stockReports } from '@nexus/module-inventory';
import type { Route } from '@playwright/test';

const md = mergeMetadata(
  resolveModules([coreAdmin, accounting, inventory], {
    modules: ['core_admin', 'accounting', 'inventory'],
    features: [],
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;

export const CEMENT_ID = '0190f5a2-0000-7000-8000-00000000e001';
export const SAND_ID = '0190f5a2-0000-7000-8000-00000000e002';
const KG = '0190f5a2-0000-7000-8000-00000000e101';
const BAG = '0190f5a2-0000-7000-8000-00000000e102';
const CIVIL = '0190f5a2-0000-7000-8000-00000000e201';
const NOW = '2026-12-08T04:00:00.000Z';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });

const summary = (r: (typeof stockReports)[number]) => ({
  key: r.key,
  label: r.label,
  description: r.description ?? null,
  category: r.category,
  params: (r.params ?? []).map((p) => ({ ...p, required: false })),
  columns: r.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
  chart: r.chart ?? null,
});

type Row = Record<string, unknown> & { id: string; version: number };

const item = (
  id: string,
  code: string,
  name: string,
  extra: Record<string, unknown> = {},
): Row => ({
  id,
  version: 1,
  code,
  name,
  name_bn: null,
  category_id: CIVIL,
  item_type: 'stock',
  base_uom_id: KG,
  reorder_level: null,
  reorder_qty: null,
  specification: null,
  active: true,
  created_at: NOW,
  updated_at: NOW,
  ...extra,
});

export class MockInventory {
  /** Serve the stock reports in `/reports` (off: other specs keep their own). */
  reportsOn = false;
  readonly items: Row[] = [
    item(CEMENT_ID, 'CEM-OPC', 'Cement (OPC)', {
      reorder_level: '1000.0000',
      conversions: [
        {
          id: '0190f5a2-0000-7000-8000-00000000e301',
          uom_id: BAG,
          factor: '50.000000',
          version: 1,
        },
      ],
    }),
    item(SAND_ID, 'SAND', 'Sylhet sand', { conversions: [] }),
  ];

  claims(path: string) {
    return (
      path.startsWith('/inventory/') ||
      path.startsWith('/e/inventory.') ||
      /^\/meta\/(entities|forms|views)\/inventory\./.test(path) ||
      (this.reportsOn && path === '/reports')
    );
  }

  private stock(id: string) {
    const it = this.items.find((i) => i.id === id)!;
    const base = { id, code: it['code'], name: it['name'], uom: 'kg', stocked: true };
    if (id === SAND_ID)
      return {
        item: { ...base, reorderLevel: null },
        warehouses: [],
        total: { qty: '0.0000', value: '0.00', avgCost: '0.000000', belowReorder: false },
        moves: [],
      };
    return {
      item: { ...base, reorderLevel: '1000.0000' },
      warehouses: [
        {
          warehouseId: '0190f5a2-0000-7000-8000-00000000e401',
          code: 'CS',
          name: 'Central store',
          kind: 'warehouse',
          qty: '250.0000',
          value: '2800.00',
          avgCost: '11.200000',
          lastMoveDate: '2026-12-01',
        },
        {
          warehouseId: '0190f5a2-0000-7000-8000-00000000e402',
          code: 'GUL',
          name: 'Gulshan site',
          kind: 'site',
          qty: '500.0000',
          value: '5500.00',
          avgCost: '11.000000',
          lastMoveDate: '2026-12-05',
        },
      ],
      total: { qty: '750.0000', value: '8300.00', avgCost: '11.066667', belowReorder: true },
      moves: [
        {
          id: '0190f5a2-0000-7000-8000-00000000e501',
          date: '2026-12-05',
          kind: 'issue',
          warehouse: 'GUL',
          qty: '-100.0000',
          value: '-1100.00',
          qtyAfter: '500.0000',
          sourceNo: 'ISS-00004',
          reversal: false,
        },
        {
          id: '0190f5a2-0000-7000-8000-00000000e502',
          date: '2026-12-01',
          kind: 'opening',
          warehouse: 'GUL',
          qty: '600.0000',
          value: '6600.00',
          qtyAfter: '600.0000',
          sourceNo: 'OS-00001',
          reversal: false,
        },
      ],
    };
  }

  handle(route: Route, method: string, path: string) {
    if (path === '/reports') return json(route, 200, { items: stockReports.map(summary) });
    const stock = /^\/inventory\/items\/([0-9a-f-]{36})\/stock$/.exec(path);
    if (stock && method === 'GET') {
      if (!this.items.some((i) => i.id === stock[1]))
        return error(route, 404, 'NOT_FOUND', 'Item not found');
      return json(route, 200, this.stock(stock[1]!));
    }
    const meta = /^\/meta\/(entities|forms|views)\/(inventory\.[a-z_]+)$/.exec(path);
    if (meta) {
      const key = meta[2]!;
      const def = entity(key);
      if (!def) return error(route, 404, 'NOT_FOUND', 'Unknown entity');
      if (meta[1] === 'forms')
        return json(route, 200, {
          form: md.forms.find((f) => f.entity === key)!,
          generated: false,
        });
      if (meta[1] === 'views')
        return json(route, 200, { views: md.views.filter((v) => v.entity === key), saved: [] });
      const children: Record<string, EntityDefinition> = {};
      for (const c of def.children ?? []) children[c.key] = entity(c.entity);
      return json(route, 200, {
        entity: def,
        fieldAccess: Object.fromEntries(def.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: false, export: true, import: false },
        children,
        workflow: null,
      });
    }
    const rec = /^\/e\/(inventory\.[a-z_]+)(?:\/([0-9a-f-]{36}))?(\/[a-z]+)?$/.exec(path);
    if (rec) {
      if (path.endsWith('/lookup')) return json(route, 200, { data: [] });
      if (!rec[2]) {
        const rows = rec[1] === 'inventory.item' ? this.items : [];
        return json(route, 200, {
          data: rows,
          meta: { page: 1, pageSize: 50, total: rows.length },
          titles: this.titles(),
        });
      }
      const row = rec[1] === 'inventory.item' ? this.items.find((i) => i.id === rec[2]) : undefined;
      if (!row) return error(route, 404, 'NOT_FOUND', 'Record not found');
      if (rec[3] === '/history' || rec[3] === '/comments') return json(route, 200, { data: [] });
      if (rec[3] === '/attachments') return json(route, 200, { items: [] });
      if (method !== 'GET') return error(route, 405, 'NOT_ALLOWED', `Unexpected ${method} ${path}`);
      return json(route, 200, { data: row, titles: this.titles() });
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }

  private titles() {
    return {
      base_uom_id: { [KG]: 'kg' },
      category_id: { [CIVIL]: 'Civil materials' },
      'conversions.uom_id': { [BAG]: 'bag' },
    };
  }
}
