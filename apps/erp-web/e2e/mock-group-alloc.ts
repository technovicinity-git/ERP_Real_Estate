// Mock of group housing defaults & replacement and lottery & allocation (P5b-10, P5b-11) for
// browser flows: the defaulters board and a submitted replacement whose settlement comes from the
// REAL `settlementOf`; a committed draw whose result comes from the REAL `drawPool` with a seed
// matching the REAL `seedHash`, then revealed; the allocation register and the closure checks.
// erp-api's test/api/group-housing-alloc.test.ts covers the database side.
import type { AllocationOverview, DrawDetail, ReplacementDetail } from '@nexus/contracts';
import { drawPool, seedHash, settlementOf } from '@nexus/module-group-housing';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
export const ALLOC_PROJECT_ID = uuid(0x9d01);
export const REPLACEMENT_ID = uuid(0x9d02);
const DRAW_ID = uuid(0x9d03);
const PROJECT = { id: ALLOC_PROJECT_ID, code: 'RVG', name: 'River View Group' };
const SEED = 'c0ffee'.repeat(10) + 'beef';
const NOW = '2026-12-07T06:00:00.000Z';
const R = [uuid(0x9d10), uuid(0x9d11), uuid(0x9d12)];
const BANK = { id: uuid(0x9d20), code: '1111', name: 'Joint account — bank' };

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export class MockGroupAlloc {
  calls: { action: string; body: unknown }[] = [];
  private repStatus: ReplacementDetail['status'] = 'submitted';
  private repVersion = 2;
  private draw: DrawDetail = {
    id: DRAW_ID,
    docNo: 'LD-2027-0001',
    version: 3,
    status: 'committed',
    project: PROJECT,
    algorithm: 'gh-lottery-v1',
    seedHash: seedHash(SEED),
    seed: null,
    pools: [{ type: '3B', tickets: 4, apartments: 4, drawn: false }],
    witnesses: [
      { id: uuid(0x9d30), name: 'M-0001 · Abdul Karim', seat: 'chairman' },
      { id: uuid(0x9d31), name: 'M-0002 · Nasima Akter', seat: 'secretary' },
    ],
    committedAt: NOW,
    drawnAt: null,
    revealedAt: null,
    verified: null,
    supersededReason: null,
    result: [],
  };
  private pool = {
    type: '3B',
    sizeSft: '1250',
    tickets: [
      { rosterId: R[0]!, memberNo: 'M-0001', name: 'Abdul Karim' },
      { rosterId: R[0]!, memberNo: 'M-0001', name: 'Abdul Karim' },
      { rosterId: R[1]!, memberNo: 'M-0002', name: 'Nasima Akter' },
      { rosterId: R[2]!, memberNo: 'M-0003', name: 'Rahim Uddin' },
    ],
    units: ['B-1', 'B-2', 'B-3', 'B-4'].map((code, i) => ({
      id: uuid(0x9d40 + i),
      code,
      floor: `Tower B / ${i + 2}`,
    })),
  };

  claims(path: string) {
    return (
      path.startsWith(`/group-housing/projects/${ALLOC_PROJECT_ID}/`) ||
      path.startsWith('/group-housing/replacements/') ||
      path.startsWith('/group-housing/draws/')
    );
  }

  private replacement(): ReplacementDetail {
    const s = settlementOf({
      paidIn: '840000',
      forfeiturePct: '10',
      forfeitureFixed: null,
      adminFee: '10000',
      direct: false,
    });
    return {
      id: REPLACEMENT_ID,
      docNo: 'RP-2026-00004',
      version: this.repVersion,
      status: this.repStatus,
      project: PROJECT,
      outgoing: {
        rosterId: R[2]!,
        memberNo: 'M-0042',
        name: 'Rahim Uddin',
        units: 2,
        status: 'defaulter',
        entitlement: '3B',
        overdue: '140000.00',
      },
      incoming: { memberId: uuid(0x9d50), memberNo: 'M-0107', name: 'Shirin Sultana' },
      units: 2,
      effectiveOn: '2027-01-01',
      payMode: 'joint_account',
      refundCount: 3,
      refundStart: '2027-02-01',
      submittedAt: NOW,
      decidedAt: null,
      comment: null,
      voucher: this.repStatus === 'approved' ? { id: uuid(0x9d51), docNo: 'JV-2026-00044' } : null,
      figures: {
        ...s,
        duesTransferred: '140000.00',
        futureMonths: 24,
        futureAmount: '840000.00',
        incomingPays: '980000.00',
        refunds: [],
        postings: [
          { side: 'debit', account: 'gh.member_deposits', party: 'Rahim Uddin', amount: s.paidIn },
          {
            side: 'credit',
            account: 'gh.refund_payable',
            party: 'Rahim Uddin',
            amount: s.refundOwed,
          },
          { side: 'credit', account: 'gh.forfeiture_income', party: null, amount: '94000.00' },
        ],
      },
      settlement:
        this.repStatus === 'approved'
          ? {
              id: uuid(0x9d52),
              status: 'open',
              refundPaid: '0.00',
              refunds: [1, 2, 3].map((seq) => ({
                id: uuid(0x9d60 + seq),
                seq,
                dueOn: `2027-0${seq + 1}-01`,
                amount: seq === 3 ? '248666.68' : '248666.66',
                paidOn: null,
                voucher: null,
              })),
            }
          : null,
      checklist: [],
      accounts: [BANK],
    };
  }

  private overview(): AllocationOverview {
    return {
      project: PROJECT,
      draws: [{ id: DRAW_ID, docNo: this.draw.docNo, status: this.draw.status, committedAt: NOW }],
      allocations: this.draw.result.map((r, i) => ({
        id: uuid(0x9d70 + i),
        drawNo: this.draw.docNo,
        rosterId: r.rosterId,
        memberNo: r.memberNo,
        name: r.name,
        unitId: r.unitId,
        unitCode: r.unitCode,
        floor: r.floor,
        type: '3B',
        status: 'allotted',
        handedOverOn: null,
        handoverException: null,
        memberDue: '0.00',
      })),
    };
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    const p = `/group-housing/projects/${ALLOC_PROJECT_ID}`;
    if (path === `${p}/defaulters`)
      return json(route, 200, {
        project: PROJECT,
        rule: { months: 2, amount: null },
        defaulters: [
          {
            rosterId: R[2],
            memberId: uuid(0x9d80),
            memberNo: 'M-0042',
            name: 'Rahim Uddin',
            phone: '01711-000111',
            units: 2,
            status: 'defaulter',
            overdueAmount: '140000.00',
            overdueMonths: 4,
            oldestDue: '2026-08',
            defaulterSince: '2026-10-01',
            replacement: { id: REPLACEMENT_ID, docNo: 'RP-2026-00004', status: this.repStatus },
          },
          {
            rosterId: R[1],
            memberId: uuid(0x9d81),
            memberNo: 'M-0017',
            name: 'Karim Mia',
            phone: null,
            units: 1,
            status: 'active',
            overdueAmount: '35000.00',
            overdueMonths: 1,
            oldestDue: '2026-11',
            defaulterSince: null,
            replacement: null,
          },
        ],
        upToDate: 118,
        replacements: [
          {
            id: REPLACEMENT_ID,
            docNo: 'RP-2026-00004',
            status: this.repStatus,
            outgoing: { rosterId: R[2], memberNo: 'M-0042', name: 'Rahim Uddin' },
            incoming: { memberId: uuid(0x9d50), memberNo: 'M-0107', name: 'Shirin Sultana' },
            units: 2,
            effectiveOn: '2027-01-01',
          },
        ],
      });
    if (path === `/group-housing/replacements/${REPLACEMENT_ID}` && method === 'GET')
      return json(route, 200, { replacement: this.replacement() });
    if (path === `/group-housing/replacements/${REPLACEMENT_ID}/approve`) {
      this.calls.push({ action: 'approve', body });
      this.repStatus = 'approved';
      this.repVersion += 1;
      return json(route, 200, { replacement: this.replacement() });
    }
    if (path === `${p}/inventory`)
      return json(route, 200, {
        project: PROJECT,
        rows: [
          { type: '3B', sizeSft: '1250.0000', apartments: 4, landowner: 1, entitled: 4, ok: true },
        ],
        missingEntitlement: [],
        unmatchedUnits: [],
        ready: true,
        minWitnesses: 2,
        seats: this.draw.witnesses,
      });
    if (path === `${p}/allocation`) return json(route, 200, this.overview());
    if (path === `${p}/closure`)
      return json(route, 200, {
        project: { ...PROJECT, status: 'construction' },
        checks: [
          {
            key: 'handovers',
            ok: false,
            detail: `0 of ${this.draw.result.length} apartments handed over`,
          },
          { key: 'fund_balance', ok: false, detail: 'Joint account balance 1840000.00' },
          { key: 'refunds', ok: true, detail: '0 settlements with refunds open' },
          { key: 'settlements', ok: true, detail: '1 settlements recorded' },
          { key: 'sign_off', ok: false, detail: 'Committee sign-off missing' },
        ],
        canClose: false,
        closedOn: null,
        signedOffOn: null,
      });
    if (path === `/group-housing/draws/${DRAW_ID}` && method === 'GET')
      return json(route, 200, { draw: this.draw });
    if (path === `/group-housing/draws/${DRAW_ID}/run`) {
      this.calls.push({ action: 'run', body });
      this.draw = {
        ...this.draw,
        version: this.draw.version + 1,
        status: 'drawn',
        drawnAt: NOW,
        pools: this.draw.pools.map((x) => ({ ...x, drawn: true })),
        result: drawPool(SEED, this.pool).map((x) => ({
          pool: x.pool,
          ticket: x.ticket,
          rosterId: x.rosterId,
          memberNo: x.memberNo,
          name: x.name,
          unitId: x.unit.id,
          unitCode: x.unit.code,
          floor: x.unit.floor,
        })),
      };
      return json(route, 200, { draw: this.draw });
    }
    if (path === `/group-housing/draws/${DRAW_ID}/reveal`) {
      this.calls.push({ action: 'reveal', body });
      this.draw = {
        ...this.draw,
        version: this.draw.version + 1,
        status: 'revealed',
        seed: SEED,
        revealedAt: NOW,
        verified: true,
      };
      return json(route, 200, { draw: this.draw });
    }
    return null;
  }
}
