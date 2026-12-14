// Mock of the accounting API for browser flows (P4-03): the voucher entity, form and workflow,
// the account picker, parties and cost centres — built from the REAL accounting metadata
// (@nexus/module-accounting) and its posting rules (`checkVoucher`), so the screen behaves as
// erp-api does. erp-api's own tests (test/api/accounting.test.ts) cover the database side.
import type { AccountPickerItem, ApprovalRequestView } from '@nexus/contracts';
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import {
  checkVoucher,
  manifest as accounting,
  REAL_ESTATE_BD,
  type RuleAccount,
  type VoucherType,
} from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import type { Route } from '@playwright/test';

import { MockBanking } from './mock-banking';
import { MockFundBooks } from './mock-fund-books';
import { MockPeriodEnd } from './mock-period-end';

const NOW = '2026-12-05T06:00:00.000Z';
const md = mergeMetadata(
  resolveModules([coreAdmin, accounting], {
    modules: ['core_admin', 'accounting'],
    features: [],
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;
const VOUCHER = entity('accounting.voucher');
const LINE = entity('accounting.voucher_line');
const FORM = md.forms.find((f) => f.key === 'voucher.default')!;
const WORKFLOW = md.workflows.find((w) => w.key === 'voucher')!;

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const ACCOUNTS: AccountPickerItem[] = REAL_ESTATE_BD.accounts.map((a, i) => ({
  id: uuid(0xa000 + i),
  code: a.code,
  name: a.name,
  nameBn: a.nameBn,
  accountType: a.type,
  parentId: null,
  isGroup: a.group === true,
  control: a.control ?? 'none',
  cashBank: a.cashBank ?? 'none',
  requiresCostCenter: a.costCenter === true,
  active: true,
}));
const RULE_ACCOUNTS = new Map<string, RuleAccount>(
  ACCOUNTS.map((a) => [
    a.id,
    {
      ...a,
      control: a.control,
      cashBank: a.cashBank,
    },
  ]),
);
export const COST_CENTERS = [
  { id: uuid(0xc001), title: 'Lake View', subtitle: 'LV' },
  { id: uuid(0xc002), title: 'Head office', subtitle: 'HO' },
];
export const PARTIES = [{ id: uuid(0xd001), title: 'Desco Ltd', subtitle: 'S-001' }];
const APPROVAL_ID = uuid(0xe001);

type Row = Record<string, unknown> & {
  id: string;
  version: number;
  lines: Record<string, unknown>[];
};

export class MockAccounting {
  vouchers: Row[] = [];
  readonly banking = new MockBanking();
  readonly fundBooks = new MockFundBooks(ACCOUNTS.filter((a) => !a.isGroup));
  readonly periodEnd = new MockPeriodEnd(ACCOUNTS, COST_CENTERS, PARTIES);
  /** Shared with MockMeta: the approval inbox shows the voucher's request. */
  constructor(private readonly approvals: ApprovalRequestView[]) {}

  /** A posted payment voucher (phone: view only). */
  seedPosted() {
    const elec = ACCOUNTS.find((a) => a.code === '5203')!;
    const bank = ACCOUNTS.find((a) => a.code === '1111')!;
    const row: Row = {
      id: uuid(0xb0ff),
      version: 3,
      voucher_type: 'payment',
      posting_date: '2026-12-05',
      narration: 'Site office electricity bill',
      doc_no: 'PV-2026-27-00007',
      status: 'posted',
      currency: 'BDT',
      exchange_rate: '1',
      lines: [
        {
          id: uuid(0xf0f1),
          account_id: elec.id,
          cost_center_id: COST_CENTERS[0]!.id,
          debit: '57500.00',
          credit: '0.00',
        },
        { id: uuid(0xf0f2), account_id: bank.id, debit: '0.00', credit: '57500.00' },
      ],
    };
    Object.assign(row, this.totals(row));
    this.vouchers.push(row);
    return row.id;
  }

  claims(path: string) {
    return (
      path.startsWith('/accounting/') ||
      path.startsWith('/e/accounting.') ||
      path.startsWith('/e/core_admin.') ||
      path.startsWith('/meta/entities/accounting.') ||
      path.startsWith('/meta/forms/accounting.') ||
      path.startsWith('/meta/views/accounting.')
    );
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, message: string, details?: unknown[]) {
    return this.json(route, status, { error: { code, message, details, requestId: 'req_e2e' } });
  }

  private totals(row: Row) {
    const r = checkVoucher(row['voucher_type'] as VoucherType, this.lines(row), RULE_ACCOUNTS, {
      balanced: false,
    });
    return { total_debit: r.totalDebit, total_credit: r.totalCredit, amount: r.totalDebit };
  }

  private lines(row: Row) {
    return row.lines.map((l) => ({
      accountId: typeof l['account_id'] === 'string' ? l['account_id'] : '',
      partyId: (l['party_id'] as string | null) ?? null,
      costCenterId: (l['cost_center_id'] as string | null) ?? null,
      debit: (l['debit'] as string) || '0',
      credit: (l['credit'] as string) || '0',
    }));
  }

  private state(row: Row): string {
    const req = this.approvals.find((a) => a.recordId === row.id);
    if (row['status'] === 'draft' && req?.status === 'approved') row['status'] = 'approved';
    return String(row['status']);
  }

  private titles() {
    return {
      'lines.party_id': Object.fromEntries(PARTIES.map((p) => [p.id, p.title])),
      'lines.cost_center_id': Object.fromEntries(COST_CENTERS.map((c) => [c.id, c.title])),
    };
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    if (this.banking.claims(path)) return this.banking.handle(route, method, path, body, query);
    if (this.fundBooks.claims(path)) return this.fundBooks.handle(route, method, path, body, query);
    if (this.periodEnd.claims(path)) return this.periodEnd.handle(route, method, path, body, query);
    if (path === '/accounting/accounts') return this.json(route, 200, { items: ACCOUNTS });
    if (path === '/accounting/mappings' && method === 'GET') {
      // The REAL declarations of the accounting manifest; the bank one mapped, the rest open.
      const bank = ACCOUNTS.find((a) => a.code === '1111');
      return this.json(route, 200, {
        items: (accounting.accountMappings ?? []).map((d, i) => ({
          key: d.key,
          module: 'accounting',
          label: d.label,
          accountType: d.accountType ?? null,
          mappingId: d.key === 'acc.bank' ? uuid(0xa900 + i) : null,
          accountId: d.key === 'acc.bank' ? (bank?.id ?? null) : null,
          version: d.key === 'acc.bank' ? 1 : null,
        })),
      });
    }
    if (path === '/meta/entities/accounting.voucher') {
      return this.json(route, 200, {
        entity: VOUCHER,
        fieldAccess: Object.fromEntries(VOUCHER.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: true, export: true, import: false },
        children: { lines: LINE },
        workflow: { key: WORKFLOW.key, stateField: WORKFLOW.stateField, states: WORKFLOW.states },
      });
    }
    if (path === '/meta/forms/accounting.voucher')
      return this.json(route, 200, { form: FORM, generated: false });
    if (path === '/e/core_admin.cost_center/lookup') {
      const q = (query.get('q') ?? '').toLowerCase();
      return this.json(route, 200, {
        data: COST_CENTERS.filter((c) => `${c.title} ${c.subtitle}`.toLowerCase().includes(q)),
      });
    }
    if (path === '/e/core_admin.party/lookup') return this.json(route, 200, { data: PARTIES });

    const base = '/e/accounting.voucher';
    if (path === base && method === 'POST') {
      const values = body as Record<string, unknown>;
      const row: Row = {
        doc_no: null,
        status: 'draft',
        currency: 'BDT',
        exchange_rate: '1',
        ...values,
        lines: ((values['lines'] as Record<string, unknown>[] | undefined) ?? []).map((l, i) => ({
          ...l,
          id: uuid(0xf000 + this.vouchers.length * 50 + i),
        })),
        id: uuid(0xb001 + this.vouchers.length),
        version: 1,
        created_at: NOW,
      };
      const r = checkVoucher(row['voucher_type'] as VoucherType, this.lines(row), RULE_ACCOUNTS, {
        balanced: false,
      });
      if (r.problems.length)
        return this.error(route, 400, 'VALIDATION_FAILED', r.problems[0]!.message, r.problems);
      Object.assign(row, this.totals(row));
      this.vouchers.push(row);
      return this.json(route, 201, { data: row, titles: this.titles() });
    }
    const m = /^\/e\/accounting\.voucher\/([0-9a-f-]{36})(\/.*)?$/.exec(path);
    if (!m) return this.error(route, 404, 'NOT_FOUND', 'Route not found');
    const row = this.vouchers.find((v) => v.id === m[1]);
    if (!row) return this.error(route, 404, 'NOT_FOUND', 'Record not found');
    const rest = m[2] ?? '';
    if (rest === '' && method === 'GET') {
      this.state(row);
      return this.json(route, 200, { data: row, titles: this.titles() });
    }
    if (rest === '/history') return this.json(route, 200, { data: [] });
    if (rest === '/comments') return this.json(route, 200, { data: [] });
    if (rest === '/attachments') return this.json(route, 200, { items: [] });
    if (rest === '/transition') {
      const { transition } = body as { transition: string };
      if (transition === 'submit') {
        const r = checkVoucher(row['voucher_type'] as VoucherType, this.lines(row), RULE_ACCOUNTS);
        if (r.problems.length)
          return this.error(route, 409, 'INVALID_STATE', 'The conditions for "submit" are not met');
        this.approvals.push(this.request(row));
        return this.json(route, 202, {
          outcome: 'pending',
          state: 'draft',
          request: this.request(row),
        });
      }
      if (transition === 'post' && this.state(row) === 'approved') {
        row['status'] = 'posted';
        row['doc_no'] = 'PV-2026-27-00001';
        row['posted_at'] = NOW;
        row.version += 1;
        return this.json(route, 200, { outcome: 'done', state: 'posted', request: null });
      }
      return this.error(route, 409, 'INVALID_STATE', 'Not allowed now');
    }
    if (rest === '/workflow') {
      const state = this.state(row);
      const pending =
        this.approvals.find((a) => a.recordId === row.id && a.status === 'pending') ?? null;
      const transitions = pending
        ? []
        : WORKFLOW.transitions
            .filter((t) => t.from.includes(state) && t.key !== 'reverse' && t.key !== 'return')
            // Like the engine: a transition whose condition fails (unbalanced) isn't offered.
            .filter(
              (t) =>
                t.key !== 'submit' ||
                checkVoucher(row['voucher_type'] as VoucherType, this.lines(row), RULE_ACCOUNTS)
                  .problems.length === 0,
            )
            .map((t) => ({
              key: t.key,
              label: t.label,
              to: t.to,
              requireComment: t.requireComment ?? false,
              needsApproval: Boolean(t.approval),
            }));
      return this.json(route, 200, {
        workflow: { key: WORKFLOW.key, stateField: WORKFLOW.stateField, states: WORKFLOW.states },
        state,
        transitions,
        pending: pending ? { ...pending, mine: true } : null,
        history: [],
      });
    }
    return this.error(route, 404, 'NOT_FOUND', 'Route not found');
  }

  private request(row: Row): ApprovalRequestView {
    return {
      id: APPROVAL_ID,
      entity: 'accounting.voucher',
      entityLabel: VOUCHER.label,
      recordId: row.id,
      title: typeof row['narration'] === 'string' ? row['narration'] : 'Voucher',
      workflow: 'voucher',
      transition: 'submit',
      transitionLabel: { en: 'Submit', bn: 'জমা দিন' },
      fromState: 'draft',
      toState: 'approved',
      status: 'pending',
      stepIndex: 0,
      steps: [
        {
          name: { en: 'Accounts approval', bn: 'হিসাব বিভাগের অনুমোদন' },
          rule: 'any',
          approvers: [{ type: 'permission', value: 'acc.voucher.approve' }],
          escalated: false,
          slaHours: 48,
          decisions: [],
        },
      ],
      amount: String(row['amount']),
      requestedBy: '0190f5a2-0000-7000-8000-0000000000bb',
      requesterName: 'Salma Begum',
      requestedAt: NOW,
      dueAt: '2026-12-07T06:00:00.000Z',
      overdue: false,
      comment: null,
      canDecide: true,
      mine: false,
    };
  }
}
