// Mock of the purchase API for browser flows (P6-03): entities, forms (with the coded
// `pur.ComparativeStatement` and `pur.RequisitionOrdering` cards) and views come from the REAL
// @nexus/module-purchase manifest merged with its dependencies. A sample requisition for the
// Banani site (cement and rod), two suppliers' quotations, a draft statement and an approved one.
// P6-04: an approved order (cement, a soil test) with one posted goods receipt, and a draft
// supplier bill with one line priced above the order — its match card and journal.
// P6-06: an approved work order (RCC frame and brickwork) with RA-1 posted and an advance paid,
// a draft RA-2 with its measurement, deductions and journal; new running bills and advances.
// P6-07: the purchase report index and a run of the pending deliveries report.
// erp-api's test/api/purchase.test.ts covers the server (approvals, quantities, refusals).
import type {
  BillMatch,
  ComparisonStatement,
  OrderReceiving,
  RequisitionProgress,
  RunningBillMeasure,
  WorkOrderProgress,
} from '@nexus/contracts';
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as inventory } from '@nexus/module-inventory';
import { manifest as purchase, purchaseReports } from '@nexus/module-purchase';
import type { Route } from '@playwright/test';

const md = mergeMetadata(
  resolveModules([coreAdmin, accounting, inventory, purchase], {
    modules: ['core_admin', 'accounting', 'inventory', 'purchase'],
    features: ['purchase.work_orders'],
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;

const reportSummary = (r: (typeof purchaseReports)[number]) => ({
  key: r.key,
  label: r.label,
  description: r.description ?? null,
  category: r.category,
  params: (r.params ?? []).map((p) => ({ ...p, required: false })),
  columns: r.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
  chart: r.chart ?? null,
});
/** Pending deliveries of the sample company: one line late, one due next week. */
const PENDING_ROWS = [
  {
    due_date: '2026-12-01',
    doc_no: 'PO-2026-27-00007',
    supplier_name: 'Akij Cement',
    warehouse_code: 'BAN',
    item_code: 'CEM-OPC',
    item_name: 'Cement (OPC)',
    uom: 'kg',
    ordered_qty: '5000.0000',
    received_qty: '2000.0000',
    pending_qty: '3000.0000',
    days_overdue: 7,
    overdue: 1,
  },
  {
    due_date: '2026-12-15',
    doc_no: 'PO-2026-27-00009',
    supplier_name: 'BSRM Steels',
    warehouse_code: 'BAN',
    item_code: 'MS-ROD',
    item_name: 'MS rod',
    uom: 'kg',
    ordered_qty: '8000.0000',
    received_qty: '0.0000',
    pending_qty: '8000.0000',
    days_overdue: 0,
    overdue: 0,
  },
];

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
export const ORDER_ID = PO_IDS[0]!;
export const BILL_ID = '0190f5a2-0000-7000-8000-00000000f801';
const GRN_ID = '0190f5a2-0000-7000-8000-00000000f901';
const NEW_GRN_ID = '0190f5a2-0000-7000-8000-00000000f902';
const OL_CEM = '0190f5a2-0000-7000-8000-00000000fa01';
const OL_SOIL = '0190f5a2-0000-7000-8000-00000000fa02';
export const WORK_ORDER_ID = '0190f5a2-0000-7000-8000-00000000fc01';
export const RUNNING_BILL_ID = '0190f5a2-0000-7000-8000-00000000fc12';
const POSTED_RB_ID = '0190f5a2-0000-7000-8000-00000000fc11';
const NEW_RB_ID = '0190f5a2-0000-7000-8000-00000000fc13';
const ADVANCE_ID = '0190f5a2-0000-7000-8000-00000000fc21';
const NEW_ADVANCE_ID = '0190f5a2-0000-7000-8000-00000000fc22';
const CONTRACTOR = '0190f5a2-0000-7000-8000-00000000fc31';
const CC_SITE = '0190f5a2-0000-7000-8000-00000000fc41';
const WL_RCC = '0190f5a2-0000-7000-8000-00000000fc51';
const WL_BRICK = '0190f5a2-0000-7000-8000-00000000fc52';
const BANK = '0190f5a2-0000-7000-8000-00000000fc61';
const CASH = '0190f5a2-0000-7000-8000-00000000fc62';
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
  /** Serve the purchase reports in `/reports` (P6-07; off: other specs keep their own). */
  reportsOn = false;
  saves: unknown[] = [];
  private draftVersion = 1;
  private draftPicks: Record<string, { quotationLineId: string; reason: string | null }> = {};
  private approvedOrders: Order[] = [];
  private directOrders: Order[] = [];
  /** Bodies of "make draft bill" requests. */
  bills: unknown[] = [];
  private newReceipt = false;
  /** Bodies of "pay an advance" requests. */
  advances: unknown[] = [];
  /** Running bills made from the work order card. */
  runningBills = 0;

  claims(path: string) {
    return (
      path.startsWith('/purchase/') ||
      path.startsWith('/e/purchase.') ||
      /^\/meta\/(entities|forms|views)\/purchase\./.test(path) ||
      (this.suppliersOn && path === '/e/core_admin.party/lookup') ||
      (this.reportsOn && (path === '/reports' || path.startsWith('/reports/pur.')))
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
      'purchase.order': [
        {
          id: ORDER_ID,
          version: 5,
          doc_no: 'PO-00001',
          order_date: TODAY,
          supplier_id: SUP_A,
          warehouse_id: SITE,
          expected_date: '2026-12-11',
          comparison_id: APPROVED_CS_ID,
          supplier_ref: null,
          payment_terms: '30 days after delivery',
          terms: null,
          note: null,
          status: 'approved',
          receipt_status: 'partial',
          bill_status: 'none',
          line_count: 2,
          subtotal: '58000.00',
          discount_total: '2400.00',
          vat_total: '4920.00',
          total: '60520.00',
          approved_on: TODAY,
          lines: [],
          ...base,
        },
      ],
      'purchase.grn': [
        {
          id: GRN_ID,
          version: 3,
          doc_no: 'GRN-00001',
          grn_date: TODAY,
          order_id: ORDER_ID,
          supplier_id: SUP_A,
          warehouse_id: SITE,
          challan_no: 'CH-7781',
          status: 'posted',
          line_count: 1,
          total_value: '26448.00',
          lines: [],
          ...base,
        },
        {
          id: NEW_GRN_ID,
          version: 1,
          doc_no: 'GRN-00002',
          grn_date: TODAY,
          order_id: ORDER_ID,
          supplier_id: SUP_A,
          warehouse_id: SITE,
          challan_no: null,
          status: 'draft',
          line_count: 2,
          total_value: '19152.00',
          lines: [],
          ...base,
        },
      ],
      'purchase.bill': [
        {
          id: BILL_ID,
          version: 4,
          doc_no: 'PB-00001',
          bill_date: TODAY,
          order_id: ORDER_ID,
          supplier_id: SUP_A,
          supplier_invoice_no: 'AK-1001',
          supplier_invoice_date: TODAY,
          due_date: null,
          note: null,
          status: 'draft',
          line_count: 2,
          mismatch_count: 1,
          taxable_total: '46188.00',
          vat_total: '3464.10',
          vds_total: '1500.00',
          tds_total: '1987.00',
          total: '49652.10',
          payable: '46165.10',
          lines: [],
          ...base,
        },
      ],
      'purchase.work_order': [
        {
          id: WORK_ORDER_ID,
          version: 6,
          doc_no: 'WO-00001',
          wo_date: TODAY,
          contractor_id: CONTRACTOR,
          cost_center_id: CC_SITE,
          title: 'RCC frame and brickwork, level 4',
          scope: null,
          start_date: TODAY,
          end_date: '2027-03-31',
          retention_pct: '5.00',
          security_pct: '2.50',
          advance_recovery_pct: '10.00',
          advance_agreed: '300000.00',
          terms: null,
          note: null,
          status: 'approved',
          line_count: 2,
          total: '1330000.00',
          billed_total: '460000.00',
          bill_count: 1,
          advance_paid: '200000.00',
          advance_recovered: '46000.00',
          retention_held: '23000.00',
          security_held: '11500.00',
          approved_on: TODAY,
          completed_on: null,
          closed_on: null,
          cancel_reason: null,
          lines: [],
          ...base,
        },
      ],
      'purchase.running_bill': [
        {
          id: RUNNING_BILL_ID,
          version: 2,
          doc_no: 'RB-00002',
          bill_no: 2,
          bill_date: TODAY,
          period_from: null,
          work_order_id: WORK_ORDER_ID,
          contractor_id: CONTRACTOR,
          cost_center_id: CC_SITE,
          contractor_ref: null,
          note: null,
          status: 'draft',
          line_count: 2,
          previous_gross: '460000.00',
          gross: '870000.00',
          retention_pct: '5.00',
          retention: '43500.00',
          security_pct: '2.50',
          security: '21750.00',
          advance_recovery_pct: '10.00',
          advance_recovery: '87000.00',
          vds_pct: '7.50',
          vds: '65250.00',
          tds_pct: '5.00',
          tds: '43500.00',
          net_payable: '609000.00',
          posted_on: null,
          cancel_reason: null,
          lines: [],
          ...base,
        },
        {
          id: NEW_RB_ID,
          version: 1,
          doc_no: 'RB-00003',
          bill_no: 3,
          bill_date: TODAY,
          period_from: null,
          work_order_id: WORK_ORDER_ID,
          contractor_id: CONTRACTOR,
          cost_center_id: CC_SITE,
          contractor_ref: null,
          note: null,
          status: 'draft',
          line_count: 2,
          previous_gross: '460000.00',
          gross: '0.00',
          retention_pct: '5.00',
          retention: '0.00',
          security_pct: '2.50',
          security: '0.00',
          advance_recovery_pct: '10.00',
          advance_recovery: '0.00',
          vds_pct: '7.50',
          vds: '0.00',
          tds_pct: '5.00',
          tds: '0.00',
          net_payable: '0.00',
          posted_on: null,
          cancel_reason: null,
          lines: [],
          ...base,
        },
      ],
      'purchase.contractor_advance': [
        {
          id: NEW_ADVANCE_ID,
          version: 1,
          doc_no: 'CA-00002',
          advance_date: TODAY,
          work_order_id: WORK_ORDER_ID,
          contractor_id: CONTRACTOR,
          cost_center_id: CC_SITE,
          amount: '50000.00',
          pay_from_account_id: BANK,
          reference_no: null,
          note: null,
          status: 'draft',
          posted_on: null,
          cancel_reason: null,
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

  private receiving(): OrderReceiving {
    return {
      order: {
        id: ORDER_ID,
        docNo: 'PO-00001',
        status: 'approved',
        receiptStatus: 'partial',
        billStatus: 'none',
        supplier: 'Akij Cement',
      },
      lines: [
        {
          id: OL_CEM,
          itemCode: 'CEM-OPC',
          itemName: 'Cement (OPC)',
          stocked: true,
          uom: 'bag',
          ordered: '100.0000',
          received: '58.0000',
          billed: '0.0000',
          toReceive: '42.0000',
        },
        {
          id: OL_SOIL,
          itemCode: 'SRV-SOIL',
          itemName: 'Soil test',
          stocked: false,
          uom: 'job',
          ordered: '1.0000',
          received: '0.0000',
          billed: '0.0000',
          toReceive: '1.0000',
        },
      ],
      receipts: [
        {
          id: GRN_ID,
          docNo: 'GRN-00001',
          date: TODAY,
          challanNo: 'CH-7781',
          status: 'posted',
          value: '26448.00',
        },
        ...(this.newReceipt
          ? [
              {
                id: NEW_GRN_ID,
                docNo: 'GRN-00002',
                date: TODAY,
                challanNo: null,
                status: 'draft' as const,
                value: '19152.00',
              },
            ]
          : []),
      ],
      bills: [],
      canReceive: true,
      canBill: true,
    };
  }

  /** The work order card: RA-1 posted; RA-2 open unless `openBill` is false. */
  workOrder(openBill = true): WorkOrderProgress {
    return {
      workOrder: {
        id: WORK_ORDER_ID,
        docNo: 'WO-00001',
        status: 'approved',
        title: 'RCC frame and brickwork, level 4',
        contractor: 'Rahim Construction',
        total: '1330000.00',
        billedTotal: '460000.00',
        billCount: 1,
        retentionPct: '5.00',
        securityPct: '2.50',
        advanceRecoveryPct: '10.00',
        advanceAgreed: '300000.00',
        advancePaid: '200000.00',
        advanceRecovered: '46000.00',
        advanceOutstanding: '154000.00',
        retentionHeld: '23000.00',
        securityHeld: '11500.00',
      },
      lines: [
        {
          id: WL_RCC,
          boqCode: '4.1',
          description: 'RCC in columns and slab',
          uom: 'cum',
          qty: '100.0000',
          rate: '8500.0000',
          amount: '850000.00',
          billedQty: '40.0000',
          billedValue: '340000.00',
          donePct: '40.00',
        },
        {
          id: WL_BRICK,
          boqCode: '4.2',
          description: 'Brickwork 250 mm',
          uom: 'sqm',
          qty: '400.0000',
          rate: '1200.0000',
          amount: '480000.00',
          billedQty: '100.0000',
          billedValue: '120000.00',
          donePct: '25.00',
        },
      ],
      bills: [
        {
          id: POSTED_RB_ID,
          docNo: 'RB-00001',
          billNo: 1,
          date: TODAY,
          status: 'posted',
          gross: '460000.00',
          netPayable: '322000.00',
        },
        ...(openBill
          ? [
              {
                id: RUNNING_BILL_ID,
                docNo: 'RB-00002',
                billNo: 2,
                date: TODAY,
                status: 'draft' as const,
                gross: '870000.00',
                netPayable: '609000.00',
              },
            ]
          : []),
      ],
      advances: [
        { id: ADVANCE_ID, docNo: 'CA-00001', date: TODAY, status: 'posted', amount: '200000.00' },
      ],
      openBill: openBill ? { id: RUNNING_BILL_ID, docNo: 'RB-00002' } : null,
      canBill: !openBill,
      canAdvance: true,
      advanceLeft: '100000.00',
      payFrom: [
        { id: BANK, code: '1111', name: 'Bank — current account', nameBn: 'ব্যাংক — চলতি হিসাব' },
        { id: CASH, code: '1101', name: 'Cash in hand', nameBn: 'হাতে নগদ' },
      ],
    };
  }
  /** Close RA-2 in the card so a new bill can be made. */
  billClosed = false;

  private measure(): RunningBillMeasure {
    const account = (
      code: string,
      name: string,
      nameBn: string,
      debit: string,
      credit: string,
    ) => ({
      code,
      name,
      nameBn,
      debit,
      credit,
    });
    return {
      bill: {
        id: RUNNING_BILL_ID,
        docNo: 'RB-00002',
        billNo: 2,
        status: 'draft',
        billDate: TODAY,
        workOrderId: WORK_ORDER_ID,
        workOrderNo: 'WO-00001',
        workOrderTitle: 'RCC frame and brickwork, level 4',
        contractor: 'Rahim Construction',
        overrunPct: '0.00',
      },
      lines: [
        {
          id: '0190f5a2-0000-7000-8000-00000000fc71',
          description: 'RCC in columns and slab',
          uom: 'cum',
          boqQty: '100.0000',
          rate: '8500.0000',
          previousQty: '40.0000',
          cumulativeQty: '100.0000',
          thisQty: '60.0000',
          amount: '510000.00',
          limit: '100.0000',
        },
        {
          id: '0190f5a2-0000-7000-8000-00000000fc72',
          description: 'Brickwork 250 mm',
          uom: 'sqm',
          boqQty: '400.0000',
          rate: '1200.0000',
          previousQty: '100.0000',
          cumulativeQty: '400.0000',
          thisQty: '300.0000',
          amount: '360000.00',
          limit: '400.0000',
        },
      ],
      totals: {
        previousGross: '460000.00',
        gross: '870000.00',
        cumulativeGross: '1330000.00',
        retentionPct: '5.00',
        retention: '43500.00',
        securityPct: '2.50',
        security: '21750.00',
        advanceRecoveryPct: '10.00',
        advanceRecovery: '87000.00',
        advanceOutstanding: '154000.00',
        vdsPct: '7.50',
        vds: '65250.00',
        tdsPct: '5.00',
        tds: '43500.00',
        netPayable: '609000.00',
      },
      journal: [
        account('1142', 'Construction work in progress', 'চলমান নির্মাণ কাজ', '870000.00', '0.00'),
        account('2105', 'Retention money payable', 'জামানত (রিটেনশন) পাওনা', '0.00', '43500.00'),
        account('2109', 'Contractor security money', 'ঠিকাদারের জামানত', '0.00', '21750.00'),
        account('1132', 'Advance to contractors', 'ঠিকাদারকে অগ্রিম', '0.00', '87000.00'),
        account(
          '2123',
          'VAT deducted at source (VDS) payable',
          'উৎসে কর্তিত ভ্যাট প্রদেয়',
          '0.00',
          '65250.00',
        ),
        account(
          '2122',
          'Tax deducted at source (TDS) payable',
          'উৎসে কর্তিত কর প্রদেয়',
          '0.00',
          '43500.00',
        ),
        account('2102', 'Contractor payables', 'ঠিকাদারের পাওনা', '0.00', '609000.00'),
      ],
      journalProblem: null,
    };
  }

  private match(): BillMatch {
    return {
      bill: {
        id: BILL_ID,
        docNo: 'PB-00001',
        status: 'draft',
        supplier: 'Akij Cement',
        supplierInvoiceNo: 'AK-1001',
        orderId: ORDER_ID,
        orderNo: 'PO-00001',
        tolerancePct: '0.00',
        mismatchCount: 1,
      },
      lines: [
        {
          id: '0190f5a2-0000-7000-8000-00000000fb01',
          itemCode: 'CEM-OPC',
          itemName: 'Cement (OPC)',
          uom: 'bag',
          way: 'three_way',
          ordered: '100.0000',
          receipt: { id: GRN_ID, docNo: 'GRN-00001', accepted: '58.0000' },
          billedOnOrder: '0.0000',
          qty: '58.0000',
          rate: '470.0000',
          poRate: '456.0000',
          variancePct: '3.07',
          matchStatus: 'mismatch',
          taxable: '27260.00',
          vatPct: '7.50',
          vat: '2044.50',
          vdsPct: '0.00',
          vds: '0.00',
          tdsPct: '5.00',
          tds: '1363.00',
        },
        {
          id: '0190f5a2-0000-7000-8000-00000000fb02',
          itemCode: 'SRV-SOIL',
          itemName: 'Soil test',
          uom: 'job',
          way: 'two_way',
          ordered: '1.0000',
          receipt: null,
          billedOnOrder: '0.0000',
          qty: '1.0000',
          rate: '10000.0000',
          poRate: '10000.0000',
          variancePct: '0.00',
          matchStatus: 'matched',
          taxable: '10000.00',
          vatPct: '15.00',
          vat: '1500.00',
          vdsPct: '15.00',
          vds: '1500.00',
          tdsPct: '10.00',
          tds: '1000.00',
        },
      ],
      totals: {
        taxable: '37260.00',
        vat: '3544.50',
        vds: '1500.00',
        tds: '2363.00',
        total: '40804.50',
        payable: '36941.50',
      },
      journal: [
        {
          code: '2108',
          name: 'Goods received not billed (GRN clearing)',
          nameBn: 'গৃহীত পণ্য, বিল হয়নি (জিআরএন ক্লিয়ারিং)',
          debit: '26448.00',
          credit: '0.00',
        },
        {
          code: '5107',
          name: 'Purchase price difference',
          nameBn: 'ক্রয়মূল্যের পার্থক্য',
          debit: '812.00',
          credit: '0.00',
        },
        {
          code: '5103',
          name: 'Construction materials consumed',
          nameBn: 'ব্যবহৃত নির্মাণ সামগ্রী',
          debit: '10000.00',
          credit: '0.00',
        },
        {
          code: '1137',
          name: 'VAT current account',
          nameBn: 'ভ্যাট চলতি হিসাব',
          debit: '3544.50',
          credit: '0.00',
        },
        {
          code: '2123',
          name: 'VAT deducted at source (VDS) payable',
          nameBn: 'উৎসে কর্তিত ভ্যাট প্রদেয়',
          debit: '0.00',
          credit: '1500.00',
        },
        {
          code: '2122',
          name: 'Tax deducted at source (TDS) payable',
          nameBn: 'উৎসে কর্তিত কর প্রদেয়',
          debit: '0.00',
          credit: '2363.00',
        },
        {
          code: '2101',
          name: 'Supplier payables',
          nameBn: 'সরবরাহকারীর পাওনা',
          debit: '0.00',
          credit: '36941.50',
        },
      ],
      journalProblem: null,
    };
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (path === '/reports') return json(route, 200, { items: purchaseReports.map(reportSummary) });
    const report = /^\/reports\/(pur\.[a-z_]+)(\/run)?$/.exec(path);
    if (report) {
      const def = purchaseReports.find((r) => r.key === report[1]);
      if (!def)
        return json(route, 404, { error: { code: 'NOT_FOUND', message: 'Unknown report' } });
      if (!report[2]) return json(route, 200, reportSummary(def));
      return json(route, 200, {
        columns: def.columns.map((c) => ({
          key: c.key,
          label: c.label,
          format: c.format ?? null,
          aggregate: c.aggregate ?? null,
        })),
        rows: def.key === 'pur.pending_deliveries' ? PENDING_ROWS : [],
        truncated: false,
      });
    }
    if (path === `/purchase/work-orders/${WORK_ORDER_ID}/progress`)
      return json(route, 200, this.workOrder(!this.billClosed));
    if (path === `/purchase/work-orders/${WORK_ORDER_ID}/running-bills` && method === 'POST') {
      this.runningBills += 1;
      // The refetched card shows a bill open again (the button goes away).
      this.billClosed = false;
      return json(route, 201, { id: NEW_RB_ID, docNo: 'RB-00003' });
    }
    if (path === `/purchase/work-orders/${WORK_ORDER_ID}/advances` && method === 'POST') {
      this.advances.push(body);
      const amount = Number((body as { amount?: string }).amount ?? 0);
      if (amount > 100000)
        return error(
          route,
          422,
          'BUSINESS_RULE',
          'More than the advance agreed: 100,000.00 is left to pay',
          { rule: 'advance_over_agreed' },
        );
      return json(route, 201, { id: NEW_ADVANCE_ID, docNo: 'CA-00002' });
    }
    if (path === `/purchase/running-bills/${RUNNING_BILL_ID}/measurement`)
      return json(route, 200, this.measure());
    if (path === `/purchase/running-bills/${NEW_RB_ID}/measurement`)
      return json(route, 200, {
        ...this.measure(),
        bill: { ...this.measure().bill, id: NEW_RB_ID, docNo: 'RB-00003', billNo: 3 },
      });
    if (path === `/purchase/orders/${ORDER_ID}/receiving`)
      return json(route, 200, this.receiving());
    if (path === `/purchase/orders/${ORDER_ID}/receipts` && method === 'POST') {
      this.newReceipt = true;
      return json(route, 201, { id: NEW_GRN_ID, docNo: 'GRN-00002' });
    }
    if (path === `/purchase/orders/${ORDER_ID}/bills` && method === 'POST') {
      this.bills.push(body);
      const no = (body as { supplierInvoiceNo?: string }).supplierInvoiceNo ?? '';
      if (no.toLowerCase() === 'ak-1001')
        return error(
          route,
          422,
          'BUSINESS_RULE',
          'This supplier invoice is already entered on PB-00001',
          { rule: 'duplicate_invoice' },
        );
      return json(route, 201, { id: BILL_ID, docNo: 'PB-00001' });
    }
    if (path === `/purchase/bills/${BILL_ID}/match`) return json(route, 200, this.match());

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
      supplier_id: { [SUP_A]: 'Akij Cement' },
      order_id: { [ORDER_ID]: 'PO-00001' },
      comparison_id: { [APPROVED_CS_ID]: 'CS-00002' },
      requisition_id: { [REQUISITION_ID]: 'PR-00001' },
      contractor_id: { [CONTRACTOR]: 'Rahim Construction' },
      cost_center_id: { [CC_SITE]: 'Banani tower' },
      work_order_id: { [WORK_ORDER_ID]: 'WO-00001' },
      pay_from_account_id: { [BANK]: '1111 Bank — current account' },
    };
  }
}
