// Mock of the member portal (P5b-12) for browser flows: the signed-in member's home,
// installments with the ledger, receipts (another member's receipt is "not found", like the API),
// apartment, progress and account (contact edit); and the office's portal access of a member
// (invite → link). erp-api's test/api/group-housing-portal.test.ts covers the isolation.
import type { MeResponse, PortalAccess } from '@nexus/contracts';
import type { Route } from '@playwright/test';

import { meFixture } from '../test/fixtures/me';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
export const OWN_RECEIPT = uuid(0x9e01);
export const OTHER_RECEIPT = uuid(0x9e02);
const TODAY = '2026-12-07';

export const PORTAL_PERMISSIONS = [
  'gh.portal.account.read',
  'gh.portal.account.update',
  'gh.portal.installments.read',
  'gh.portal.apartment.read',
  'gh.portal.progress.read',
  'gh.portal.pay',
];

/** `/auth/me` of a member user (kind `member`, only the portal permissions). */
export function memberMe(): MeResponse {
  const me = meFixture({ permissions: PORTAL_PERMISSIONS });
  return {
    ...me,
    user: { ...me.user, username: 'mem-00042', fullName: 'Rahim Uddin', kind: 'member' },
    roles: [{ key: 'member_portal', name: { en: 'Member portal', bn: 'সদস্য পোর্টাল' } }],
  };
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export class MockGroupPortal {
  calls: { action: string; body: unknown }[] = [];
  private phone = '01711-000111';
  private access: PortalAccess = { user: null, invitationExpiresAt: null };

  claims(path: string) {
    return (
      path.startsWith('/group-housing/portal/') ||
      /^\/group-housing\/members\/[0-9a-f-]{36}\/portal/.test(path)
    );
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    const P = '/group-housing/portal';
    if (path === `${P}/home`)
      return json(route, 200, {
        member: { memberNo: 'M-0042', name: 'Rahim Uddin', nameBn: 'রহিম উদ্দিন' },
        projects: [{ id: uuid(0x9e10), code: 'LVT', name: 'Lake View Tower' }],
        next: { month: '2026-12', amount: '35000.00' },
        overdue: { amount: '0.00', months: 0 },
        paidSoFar: '840000.00',
        hasPlan: true,
        onlinePayment: false,
        apartment: { status: 'not_allocated', units: [] },
        progress: { reached: 7, total: 12, now: '4th floor slab', next: 'Lift installation' },
        recent: [
          { id: OWN_RECEIPT, docNo: 'DP-2026-00312', date: '2026-11-14', amount: '35000.00' },
        ],
      });
    if (path === `${P}/installments`)
      return json(route, 200, {
        summary: {
          scheduled: '1260000.00',
          dueToDate: '875000.00',
          paid: '840000.00',
          overdue: '0.00',
          advance: '0.00',
        },
        rows: [
          {
            month: '2026-11',
            amount: '35000.00',
            paid: '35000.00',
            status: 'paid',
            kind: 'plan',
            project: 'Lake View Tower',
          },
          {
            month: '2026-12',
            amount: '35000.00',
            paid: '0.00',
            status: 'due',
            kind: 'plan',
            project: 'Lake View Tower',
          },
          {
            month: '2027-01',
            amount: '35000.00',
            paid: '0.00',
            status: 'upcoming',
            kind: 'plan',
            project: 'Lake View Tower',
          },
        ],
        ledger: [
          {
            date: '2026-11-14',
            docNo: 'RV-2026-00312',
            debit: '0.00',
            credit: '35000.00',
            balance: '840000.00',
          },
        ],
        deposits: [
          {
            id: OWN_RECEIPT,
            docNo: 'DP-2026-00312',
            date: '2026-11-14',
            amount: '35000.00',
            status: 'received',
          },
        ],
      });
    if (path === `${P}/receipts/${OWN_RECEIPT}`)
      return json(route, 200, {
        id: OWN_RECEIPT,
        docNo: 'DP-2026-00312',
        date: '2026-11-14',
        amount: '35000.00',
        mode: 'cash',
        chequeNo: null,
        bankName: null,
        referenceNo: null,
        status: 'received',
        member: { memberNo: 'M-0042', name: 'Rahim Uddin' },
        project: { name: 'Lake View Tower' },
        company: { name: 'Nexus Developers Ltd.' },
        voucherNo: 'RV-2026-00312',
        allocations: [{ month: '2026-11', amount: '35000.00' }],
      });
    if (path.startsWith(`${P}/receipts/`))
      return json(route, 404, {
        error: { code: 'NOT_FOUND', message: 'Receipt not found', requestId: 'req_e2e' },
      });
    if (path === `${P}/apartment`)
      return json(route, 200, {
        entitlements: [{ project: 'Lake View Tower', units: 2, type: '3B' }],
        allocations: [],
        draws: [],
      });
    if (path === `${P}/progress`)
      return json(route, 200, {
        projects: [
          {
            project: { id: uuid(0x9e10), code: 'LVT', name: 'Lake View Tower' },
            milestones: [
              { name: 'Piling', plannedDate: '2026-03-01', reachedOn: '2026-03-10' },
              { name: 'Roof', plannedDate: '2027-06-01', reachedOn: null },
            ],
            tasks: { planned: 3, funded: 1, inProgress: 1, done: 14 },
            now: ['4th floor slab'],
            next: ['Lift installation'],
          },
        ],
      });
    if (path === `${P}/account`) {
      if (method === 'PATCH') {
        this.calls.push({ action: 'account', body });
        this.phone = (body as { phone: string }).phone;
      }
      return json(route, 200, {
        memberNo: 'M-0042',
        name: 'Rahim Uddin',
        nameBn: 'রহিম উদ্দিন',
        phone: this.phone,
        email: null,
        address: 'Mirpur, Dhaka',
        units: 2,
        groups: [{ code: 'GRP-0004', name: 'River Bank Group', land: 'LND-0009' }],
        purchases: [
          {
            docNo: 'LUS-2026-00007',
            date: '2026-02-10',
            land: 'LND-0009',
            units: 2,
            price: '7000000.00',
          },
        ],
      });
    }
    const office = /^\/group-housing\/members\/([0-9a-f-]{36})\/portal(\/[a-z]+)?$/.exec(path);
    if (office) {
      if (office[2] === '/invite') {
        this.calls.push({ action: 'invite', body });
        this.access = {
          user: { username: 'mem-00003', status: 'active', lastLoginAt: null },
          invitationExpiresAt: `${TODAY}T06:00:00.000Z`,
        };
        return json(route, 200, {
          access: this.access,
          link: 'http://localhost:3000/portal/invite?token=e2e-token-0123456789abcdef',
          expiresAt: '2026-12-14T06:00:00.000Z',
          sentTo: '01711-000333',
        });
      }
      return json(route, 200, this.access);
    }
    return null;
  }
}
