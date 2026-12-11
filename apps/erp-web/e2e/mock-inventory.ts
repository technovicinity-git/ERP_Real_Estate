// Mock of the inventory API for browser flows (P6-01, P6-02, P6-05): the item entity, its form
// (with the coded `inv.ItemStock` card), the stock reports, a posted issue to a project and a
// draft stock count (with the coded `inv.CountLoad` card and its load action) come from the REAL
// @nexus/module-inventory manifest merged with its dependencies, so the screens render the
// shipped metadata. Stock figures are a sample: cement held at a project site and the central
// store.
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
const STORE = '0190f5a2-0000-7000-8000-00000000e401';
const CC_GUL = '0190f5a2-0000-7000-8000-00000000e601';
export const ISSUE_ID = '0190f5a2-0000-7000-8000-00000000e701';
export const COUNT_ID = '0190f5a2-0000-7000-8000-00000000e801';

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

/** The stock valuation of the sample company (store and site). */
const VALUATION_ROWS = [
  {
    warehouse_code: 'CS',
    category_name: 'Civil',
    item_code: 'CEM-OPC',
    item_name: 'Cement (OPC)',
    uom: 'kg',
    qty: '4500.0000',
    value: '49500.00',
  },
  {
    warehouse_code: 'GUL',
    category_name: 'Civil',
    item_code: 'MS-ROD',
    item_name: 'MS rod',
    uom: 'kg',
    qty: '500.0000',
    value: '47750.00',
  },
];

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
  readonly issues: Row[] = [
    {
      id: ISSUE_ID,
      version: 2,
      doc_no: 'SI-00001',
      issue_date: '2026-12-08',
      warehouse_id: STORE,
      cost_center_id: CC_GUL,
      issued_to: 'Site engineer Karim',
      purpose: 'Level 3 slab',
      note: null,
      status: 'posted',
      line_count: 1,
      total_value: '5500.00',
      voucher_id: null,
      posted_on: '2026-12-08',
      cancelled_on: null,
      cancel_reason: null,
      created_at: NOW,
      updated_at: NOW,
      lines: [
        {
          id: '0190f5a2-0000-7000-8000-00000000e702',
          version: 1,
          issue_id: ISSUE_ID,
          item_id: CEMENT_ID,
          uom_id: BAG,
          qty: '10.0000',
          base_qty: '500.0000',
          value: '5500.00',
          note: null,
        },
      ],
    },
  ];
  readonly counts: Row[] = [
    {
      id: COUNT_ID,
      version: 1,
      doc_no: 'SC-00001',
      count_date: '2026-12-08',
      warehouse_id: STORE,
      category_id: null,
      note: null,
      status: 'draft',
      loaded_at: null,
      line_count: 0,
      uncounted_count: 0,
      difference_count: 0,
      shortage_value: '0.00',
      excess_value: '0.00',
      voucher_id: null,
      posted_on: null,
      cancelled_on: null,
      cancel_reason: null,
      created_at: NOW,
      updated_at: NOW,
      lines: [],
    },
  ];

  /** `POST /inventory/counts/:id/load`: the store's cement with what the system holds. */
  private load(id: string) {
    const c = this.counts.find((r) => r.id === id)!;
    const had = (c['lines'] as unknown[]).length;
    c['lines'] = [
      {
        id: '0190f5a2-0000-7000-8000-00000000e802',
        version: 1,
        count_id: id,
        item_id: CEMENT_ID,
        system_qty: '250.0000',
        counted_qty: null,
        difference_qty: null,
        rate: null,
        value: null,
        note: null,
      },
    ];
    Object.assign(c, {
      loaded_at: NOW,
      line_count: 1,
      uncounted_count: 1,
      version: c.version + 1,
    });
    return { added: 1 - had, lines: 1 };
  }

  claims(path: string) {
    return (
      path.startsWith('/inventory/') ||
      path.startsWith('/e/inventory.') ||
      /^\/meta\/(entities|forms|views)\/inventory\./.test(path) ||
      (this.reportsOn && (path === '/reports' || path.startsWith('/reports/inv.')))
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

  private rows(entity: string): Row[] {
    if (entity === 'inventory.item') return this.items;
    if (entity === 'inventory.stock_issue') return this.issues;
    if (entity === 'inventory.stock_count') return this.counts;
    return [];
  }

  handle(route: Route, method: string, path: string) {
    if (path === '/reports') return json(route, 200, { items: stockReports.map(summary) });
    // P6-07: one report run — the stock valuation as of a date.
    const report = /^\/reports\/(inv\.[a-z_]+)(\/run)?$/.exec(path);
    if (report) {
      const def = stockReports.find((r) => r.key === report[1]);
      if (!def) return error(route, 404, 'NOT_FOUND', 'Unknown report');
      if (!report[2]) return json(route, 200, summary(def));
      return json(route, 200, {
        columns: def.columns.map((c) => ({
          key: c.key,
          label: c.label,
          format: c.format ?? null,
          aggregate: c.expr.startsWith('sum(') ? 'sum' : (c.aggregate ?? null),
        })),
        rows: VALUATION_ROWS,
        truncated: false,
      });
    }
    const load = /^\/inventory\/counts\/([0-9a-f-]{36})\/load$/.exec(path);
    if (load && method === 'POST') {
      const c = this.counts.find((r) => r.id === load[1]);
      if (!c) return error(route, 404, 'NOT_FOUND', 'Stock count not found');
      if (c['status'] !== 'draft')
        return error(route, 422, 'BUSINESS_RULE', 'Only a draft count is loaded');
      return json(route, 200, this.load(c.id));
    }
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
        const rows = this.rows(rec[1]!);
        return json(route, 200, {
          data: rows,
          meta: { page: 1, pageSize: 50, total: rows.length },
          titles: this.titles(),
        });
      }
      const row = this.rows(rec[1]!).find((i) => i.id === rec[2]);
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
      warehouse_id: { [STORE]: 'CS · Central store' },
      cost_center_id: { [CC_GUL]: 'P-GUL · Gulshan Tower' },
      // As the API keys child-row titles: `<table field>.<lookup field>`.
      'lines.item_id': { [CEMENT_ID]: 'CEM-OPC · Cement (OPC)' },
      'lines.uom_id': { [BAG]: 'bag' },
    };
  }
}
