// Mock of the purchase API for browser flows (P6-03): entities, forms (with the coded
// `pur.ComparativeStatement` and `pur.RequisitionOrdering` cards) and views come from the REAL
// @nexus/module-purchase manifest merged with its dependencies. A sample requisition for the
// Banani site (cement and rod), two suppliers' quotations, a draft statement and an approved one.
// erp-api's test/api/purchase.test.ts covers the server (approvals, quantities, refusals).
import type { ComparisonStatement, RequisitionProgress } from '@nexus/contracts';
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as inventory } from '@nexus/module-inventory';
import { manifest as purchase } from '@nexus/module-purchase';
import type { Route } from '@playwright/test';

const md = mergeMetadata(
  resolveModules([coreAdmin, accounting, inventory, purchase], {
    modules: ['core_admin', 'accounting', 'inventory', 'purchase'],
    features: [],
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;

export const REQUISITION_ID = '0190f5a2-0000-7000-8000-00000000f001';
export const DRAFT_CS_ID = '0190f5a2-0000-7000-8000-00000000f101';
export const APPROVED_CS_ID = '0190f5a2-0000-7000-8000-00000000f102';
const SITE = '0190f5a2-0000-7000-8000-00000000f201';
const SUP_A = '0190f5a2-0000-7000-8000-00000000f301';
const SUP_B = '0190f5a2-0000-7000-8000-00000000f302';
const Q_A = '0190f5a2-0000-7000-8000-00000000f401';
const Q_B = '0190f5a2-0000-7000-8000-00000000f402';
const L_CEM = '0190f5a2-0000-7000-8000-00000000f501';
const L_ROD = '0190f5a2-0000-7000-8000-00000000f502';
const QL = {
  aCem: '0190f5a2-0000-7000-8000-00000000f601',
  aRod: '0190f5a2-0000-7000-8000-00000000f602',
  bCem: '0190f5a2-0000-7000-8000-00000000f603',
  bRod: '0190f5a2-0000-7000-8000-00000000f604',
};
const PO_IDS = ['0190f5a2-0000-7000-8000-00000000f701', '0190f5a2-0000-7000-8000-00000000f702'];
const NOW = '2026-12-08T04:00:00.000Z';
const TODAY = '2026-12-08';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string, extra = {}) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e', ...extra } });

type Row = Record<string, unknown> & { id: string; version: number };
type Order = ComparisonStatement['orders'][number];

const base = { created_at: NOW, updated_at: NOW };

function statement(
  id: string,
  status: 'draft' | 'approved',
  version: number,
  picks: Record<string, { quotationLineId: string; reason: string | null }>,
  orders: Order[],
): ComparisonStatement {
  const amount: Record<string, string> = {
    [QL.aCem]: '109650.00',
    [QL.aRod]: '1176000.00',
    [QL.bCem]: '106000.00',
    [QL.bRod]: '1134000.00',
  };
  const total = Object.values(picks)
    .reduce((s, p) => s + Number(amount[p.quotationLineId]), 0)
    .toFixed(2);
  return {
    comparison: {
      id,
      docNo: status === 'draft' ? 'CS-00001' : 'CS-00002',
      status,
      csDate: TODAY,
      version,
      editable: status === 'draft',
      requisitionId: REQUISITION_ID,
      requisitionNo: 'PR-00001',
      selectedTotal: total,
    },
    suppliers: [
      {
        quotationId: Q_B,
        docNo: 'SQ-00002',
        supplierId: SUP_B,
        supplier: 'Bashundhara Steel',
        validUntil: '2026-12-23',
        expired: false,
        deliveryDays: 7,
        paymentTerms: 'Advance 30%',
        total: '1240000.00',
      },
      {
        quotationId: Q_A,
        docNo: 'SQ-00001',
        supplierId: SUP_A,
        supplier: 'Akij Cement',
        validUntil: '2026-12-23',
        expired: false,
        deliveryDays: 3,
        paymentTerms: '30 days after delivery',
        total: '1285650.00',
      },
    ],
    lines: [
      {
        requisitionLineId: L_CEM,
        itemCode: 'CEM-OPC',
        itemName: 'Cement (OPC)',
        uom: 'bag',
        qty: '200.0000',
        offers: [
          {
            quotationId: Q_B,
            quotationLineId: QL.bCem,
            qty: '200.0000',
            rate: '530.0000',
            vatPct: '0.00',
            amount: amount[QL.bCem]!,
            lowest: true,
            brand: 'Shah',
          },
          {
            quotationId: Q_A,
            quotationLineId: QL.aCem,
            qty: '200.0000',
            rate: '510.0000',
            vatPct: '7.50',
            amount: amount[QL.aCem]!,
            lowest: false,
            brand: 'Akij',
          },
        ],
        selected: picks[L_CEM] ?? null,
      },
      {
        requisitionLineId: L_ROD,
        itemCode: 'MS-ROD-16',
        itemName: 'MS rod 16 mm',
        uom: 'kg',
        qty: '12000.0000',
        offers: [
          {
            quotationId: Q_B,
            quotationLineId: QL.bRod,
            qty: '12000.0000',
            rate: '94.5000',
            vatPct: '0.00',
            amount: amount[QL.bRod]!,
            lowest: true,
            brand: null,
          },
          {
            quotationId: Q_A,
            quotationLineId: QL.aRod,
            qty: '12000.0000',
            rate: '98.0000',
            vatPct: '0.00',
            amount: amount[QL.aRod]!,
            lowest: false,
            brand: null,
          },
        ],
        selected: picks[L_ROD] ?? null,
      },
    ],
    orders,
  };
}

export class MockPurchase {
  /** Serve the supplier lookup (other specs keep theirs). */
  suppliersOn = false;
  saves: unknown[] = [];
  private draftVersion = 1;
  private draftPicks: Record<string, { quotationLineId: string; reason: string | null }> = {};
  private approvedOrders: Order[] = [];
  private directOrders: Order[] = [];

  claims(path: string) {
    return (
      path.startsWith('/purchase/') ||
      path.startsWith('/e/purchase.') ||
      /^\/meta\/(entities|forms|views)\/purchase\./.test(path) ||
      (this.suppliersOn && path === '/e/core_admin.party/lookup')
    );
  }

  private records(): Record<string, Row[]> {
    return {
      'purchase.requisition': [
        {
          id: REQUISITION_ID,
          version: 3,
          doc_no: 'PR-00001',
          requisition_date: TODAY,
          warehouse_id: SITE,
          required_by: '2026-12-18',
          priority: 'urgent',
          purpose: 'Level 4 slab casting',
          status: 'approved',
          order_status: this.directOrders.length ? 'ordered' : 'partial',
          line_count: 2,
          estimated_total: '1244000.00',
          approved_on: TODAY,
          lines: [],
          ...base,
        },
      ],
      'purchase.comparison': [
        {
          id: DRAFT_CS_ID,
          version: this.draftVersion,
          doc_no: 'CS-00001',
          requisition_id: REQUISITION_ID,
          cs_date: TODAY,
          note: null,
          status: 'draft',
          selected_total: '0.00',
          line_count: 0,
          approved_on: null,
          ...base,
        },
        {
          id: APPROVED_CS_ID,
          version: 4,
          doc_no: 'CS-00002',
          requisition_id: REQUISITION_ID,
          cs_date: TODAY,
          note: null,
          status: 'approved',
          selected_total: '1243650.00',
          line_count: 2,
          approved_on: TODAY,
          ...base,
        },
      ],
    };
  }

  private progress(): RequisitionProgress {
    const ordered = this.directOrders.length > 0;
    return {
      requisition: {
        id: REQUISITION_ID,
        docNo: 'PR-00001',
        status: 'approved',
        orderStatus: ordered ? 'ordered' : 'partial',
      },
      lines: [
        {
          id: L_CEM,
          itemCode: 'CEM-OPC',
          itemName: 'Cement (OPC)',
          uom: 'kg',
          requested: '10000.0000',
          ordered: '10000.0000',
          remaining: '0.0000',
        },
        {
          id: L_ROD,
          itemCode: 'MS-ROD-16',
          itemName: 'MS rod 16 mm',
          uom: 'kg',
          requested: '12000.0000',
          ordered: ordered ? '12000.0000' : '0.0000',
          remaining: ordered ? '0.0000' : '12000.0000',
        },
      ],
      quotations: [
        { id: Q_A, docNo: 'SQ-00001', supplier: 'Akij Cement', total: '1285650.00' },
        { id: Q_B, docNo: 'SQ-00002', supplier: 'Bashundhara Steel', total: '1240000.00' },
      ],
      comparison: { id: APPROVED_CS_ID, docNo: 'CS-00002', status: 'approved' },
      orders: [
        {
          id: PO_IDS[0]!,
          docNo: 'PO-00001',
          supplier: 'Akij Cement',
          status: 'approved',
          total: '109650.00',
        },
        ...this.directOrders,
      ],
    };
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (path === '/e/core_admin.party/lookup')
      return json(route, 200, {
        data: [
          { id: SUP_A, title: 'Akij Cement', subtitle: 'SUP-A' },
          { id: SUP_B, title: 'Bashundhara Steel', subtitle: 'SUP-B' },
        ],
      });

    if (path === `/purchase/requisitions/${REQUISITION_ID}/progress`)
      return json(route, 200, this.progress());
    if (path === `/purchase/requisitions/${REQUISITION_ID}/orders` && method === 'POST') {
      this.directOrders = [
        {
          id: PO_IDS[1]!,
          docNo: 'PO-00003',
          supplier: 'Bashundhara Steel',
          status: 'draft',
          total: '1140000.00',
        },
      ];
      return json(route, 201, { orders: this.directOrders });
    }

    const cs = /^\/purchase\/comparisons\/([0-9a-f-]{36})\/(statement|selection|orders)$/.exec(
      path,
    );
    if (cs) {
      const draft = cs[1] === DRAFT_CS_ID;
      if (cs[2] === 'statement')
        return json(
          route,
          200,
          draft
            ? statement(DRAFT_CS_ID, 'draft', this.draftVersion, this.draftPicks, [])
            : statement(
                APPROVED_CS_ID,
                'approved',
                4,
                {
                  [L_CEM]: { quotationLineId: QL.aCem, reason: 'Delivers in 3 days' },
                  [L_ROD]: { quotationLineId: QL.bRod, reason: null },
                },
                this.approvedOrders,
              ),
        );
      if (cs[2] === 'selection' && method === 'PUT') {
        this.saves.push(body);
        const input = body as {
          lines: {
            requisitionLineId: string;
            quotationLineId: string | null;
            reason: string | null;
          }[];
        };
        const lowest = new Set([QL.bCem, QL.bRod]);
        const missing = input.lines.findIndex(
          (l) => l.quotationLineId && !lowest.has(l.quotationLineId) && !l.reason,
        );
        if (missing >= 0)
          return error(route, 422, 'BUSINESS_RULE', 'Not the lowest offer: say why it is chosen', {
            rule: 'reason_required',
            details: [
              {
                path: `lines[${missing}].reason`,
                code: 'reason_required',
                message: 'Not the lowest offer: say why it is chosen',
              },
            ],
          });
        this.draftVersion += 1;
        this.draftPicks = Object.fromEntries(
          input.lines
            .filter((l) => l.quotationLineId)
            .map((l) => [
              l.requisitionLineId,
              { quotationLineId: l.quotationLineId!, reason: l.reason ?? null },
            ]),
        );
        return json(
          route,
          200,
          statement(DRAFT_CS_ID, 'draft', this.draftVersion, this.draftPicks, []),
        );
      }
      if (cs[2] === 'orders' && method === 'POST') {
        this.approvedOrders = [
          {
            id: PO_IDS[0]!,
            docNo: 'PO-00001',
            supplier: 'Akij Cement',
            status: 'draft',
            total: '109650.00',
          },
          {
            id: PO_IDS[1]!,
            docNo: 'PO-00002',
            supplier: 'Bashundhara Steel',
            status: 'draft',
            total: '1134000.00',
          },
        ];
        return json(route, 201, { orders: this.approvedOrders });
      }
    }

    const meta = /^\/meta\/(entities|forms|views)\/(purchase\.[a-z_]+)$/.exec(path);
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
      const wf = md.workflows.find((w) => w.entity === key);
      return json(route, 200, {
        entity: def,
        fieldAccess: Object.fromEntries(def.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: false, export: true, import: false },
        children,
        workflow: wf ? { key: wf.key, stateField: wf.stateField, states: wf.states } : null,
      });
    }

    const rec = /^\/e\/(purchase\.[a-z_]+)(?:\/([0-9a-f-]{36}))?(\/[a-z]+)?$/.exec(path);
    if (rec) {
      if (path.endsWith('/lookup')) return json(route, 200, { data: [] });
      const rows = this.records()[rec[1]!] ?? [];
      if (!rec[2])
        return json(route, 200, {
          data: rows,
          meta: { page: 1, pageSize: 50, total: rows.length },
          titles: this.titles(),
        });
      const row = rows.find((r) => r.id === rec[2]);
      if (!row) return error(route, 404, 'NOT_FOUND', 'Record not found');
      if (rec[3] === '/history' || rec[3] === '/comments') return json(route, 200, { data: [] });
      if (rec[3] === '/attachments') return json(route, 200, { items: [] });
      if (rec[3] === '/workflow') {
        const wf = md.workflows.find((w) => w.entity === rec[1])!;
        return json(route, 200, {
          workflow: { key: wf.key, stateField: wf.stateField, states: wf.states },
          state: row['status'],
          transitions: [],
          pending: null,
          history: [],
        });
      }
      if (method !== 'GET') return error(route, 405, 'NOT_ALLOWED', `Unexpected ${method} ${path}`);
      return json(route, 200, { data: row, titles: this.titles() });
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }

  private titles() {
    return {
      warehouse_id: { [SITE]: 'Banani site' },
      requisition_id: { [REQUISITION_ID]: 'PR-00001' },
    };
  }
}
