// Mock of the group-housing API (P5b-02 … P5b-06) for browser flows: a deal land whose units are
// generated with the REAL `planLandUnits` (the last units are the landowner's), reserved and
// released; member registration with the duplicate-person check; a Group whose builder adds
// and removes members; land unit sales priced with the REAL `unitSalePrice` and their payments
// (never more than is due); group projects with their joint account and the unassigned list.
// Entities and forms come from the REAL @nexus/module-group-housing metadata. erp-api's
// test/api/group-housing*.test.ts cover the database side (concurrent sale, postings, roster,
// committee seats).
import {
  Decimal,
  type GroupPreview,
  type GroupProjectDetail,
  type GroupProjectSummary,
  type LandSummary,
  type LandUnit,
  type MemberSummary,
  type UnitSaleDetail,
} from '@nexus/contracts';
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import {
  manifest as groupHousing,
  planLandUnits,
  unitSalePrice,
} from '@nexus/module-group-housing';
import { manifest as realEstate } from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

import { MockGroupAlloc } from './mock-group-alloc';
import { MockGroupPlan } from './mock-group-plan';
import { MockGroupPortal } from './mock-group-portal';
import { MockGroupReports } from './mock-group-reports';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const NOW = '2026-12-07T06:00:00.000Z';
const TODAY = '2026-12-07';

const md = mergeMetadata(
  resolveModules([coreAdmin, accounting, realEstate, groupHousing], {
    modules: ['core_admin', 'accounting', 'real_estate', 'group_housing'],
    features: groupHousing.features.map((f) => f.key),
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;
const formOf = (key: string) => md.forms.find((f) => f.key === key)!;
const META: Record<
  string,
  { entity: EntityDefinition; form: string; children: Record<string, EntityDefinition> }
> = {
  'group_housing.land': {
    entity: entity('group_housing.land'),
    form: 'gh_land.default',
    children: { owners: entity('group_housing.land_owner') },
  },
  'group_housing.member': {
    entity: entity('group_housing.member'),
    form: 'gh_member.default',
    children: {},
  },
  'group_housing.group': {
    entity: entity('group_housing.group'),
    form: 'gh_group.default',
    children: {},
  },
};

export const LAND_ID = uuid(0x9a01);
export const GROUP_ID = uuid(0x9a02);
export const PROJECT_ID = uuid(0x9a04);
export const STAYED_GROUP_ID = uuid(0x9a05);
const CASH = { id: uuid(0x9a06), code: '1101', name: 'Cash in hand' };
/** A customer already on file (phone 01711-000111) who isn't a member yet. */
export const KNOWN_PARTY = {
  id: uuid(0x9a03),
  code: 'C-0042',
  name: 'Rahim Uddin',
  phone: '01711-000111',
};

type Row = Record<string, unknown> & { id: string; version: number };
const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string, extra: object = {}) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e', ...extra } });

interface Unit extends LandUnit {
  reservedBy?: string;
}

export class MockGroupHousing {
  readonly calls: { action: string; body: unknown }[] = [];
  /** Planning, joint account and task board of a second project (P5b-07 … P5b-09). */
  readonly plan = new MockGroupPlan();
  /** Defaults & replacement, lottery & allocation of a third project (P5b-10, P5b-11). */
  readonly alloc = new MockGroupAlloc();
  /** The member portal and the office portal-access card (P5b-12). */
  readonly portal = new MockGroupPortal();
  /** Overview dashboard and report index (P5b-13). */
  readonly reports = new MockGroupReports();
  private seq = 0x9b00;
  readonly members: MemberSummary[] = [
    this.member('M-0001', 'Nasima Akter', '01811-000222'),
    this.member('M-0002', 'Kamal Hossain', '01911-000333'),
    this.member('M-0003', 'Shirin Sultana', '01611-000444'),
  ];
  readonly land: Row = {
    id: LAND_ID,
    version: 1,
    doc_no: 'LND-0007',
    name: 'Lake View plot 7',
    acquisition_type: 'deal',
    status: 'acquiring',
    owner_share_units: 2,
    company_share_units: 8,
    unit_price: '3500000.00',
    project_id: null,
    owners: [],
    created_at: NOW,
    updated_at: NOW,
  };
  units: Unit[] = [];
  /** The Group's members on the land: who joined when, and who left (history). */
  readonly group: Row = {
    id: GROUP_ID,
    version: 1,
    code: 'GRP-0003',
    name: 'Lake View Group',
    land_id: LAND_ID,
    formed_on: TODAY,
    status: 'forming',
    project_id: null,
    created_at: NOW,
    updated_at: NOW,
  };
  private inGroup: { memberId: string; joinedOn: string; leftOn?: string; reason?: string }[] = [];
  readonly sales: UnitSaleDetail[] = [];
  project: GroupProjectDetail | null = null;
  /** A Group that decided to stay but has no project yet (the unassigned list). */
  readonly stayed = {
    id: STAYED_GROUP_ID,
    code: 'GRP-0004',
    name: 'River Bank Group',
    status: 'stayed' as const,
    membersCount: 3,
    unitsCount: 5,
    land: { id: uuid(0x9a07), docNo: 'LND-0009', name: 'River Bank plot 9' },
  };

  private nextId() {
    return uuid((this.seq += 1));
  }

  private member(memberNo: string, name: string, phone: string): MemberSummary {
    return {
      id: this.nextId(),
      memberNo,
      partyId: this.nextId(),
      name,
      nameBn: null,
      phone,
      nid: null,
      status: 'registered',
      registeredOn: TODAY,
    };
  }

  /** The land with its units already generated and two of them sold (Group builder flows). */
  withSoldUnits() {
    this.generate(10, 2);
    const [a, b] = this.members;
    this.sell(this.units[0]!, a!);
    this.sell(this.units[1]!, a!);
    this.sell(this.units[2]!, b!);
    return this;
  }

  /** A confirmed sale of the first available unit to the first member (detail screens). */
  withSale() {
    if (!this.units.length) this.generate(10, 2);
    const unit = this.units.find((u) => u.status === 'available')!;
    return this.recordSale({
      unitIds: [unit.id],
      memberId: this.members[0]!.id,
      saleDate: '2026-12-01',
      unitPrice: '2500000',
    }).id;
  }

  /** More group projects in the list (tests of the project picker). */
  extraProjects: GroupProjectSummary[] = [];

  /** The land made into a project (detail screens). */
  withProject() {
    this.createProject({ code: 'GVP', name: 'Green Valley Project', landIds: [LAND_ID] });
    return PROJECT_ID;
  }

  private createProject(b: { code: string; name: string; landIds: string[] }) {
    const lands = b.landIds.includes(LAND_ID) ? this.unassigned().lands : [];
    for (const l of lands) l.status = 'in_project';
    if (lands.length) this.land['project_id'] = PROJECT_ID;
    this.project = {
      project: {
        id: PROJECT_ID,
        code: b.code,
        name: b.name,
        nameBn: null,
        status: 'planning',
        fundBook: { id: this.nextId(), code: `${b.code}-JA`, name: `${b.name} joint account` },
      },
      lands,
      groups: [],
      pendingGroups: [],
      roster: { total: 0, active: 0, units: 0 },
      requirementId: null,
      committees: [],
    };
    return this.project;
  }

  private recordSale(b: {
    unitIds: string[];
    memberId: string;
    saleDate: string;
    unitPrice: string;
  }) {
    const m = this.members.find((x) => x.id === b.memberId)!;
    const picked = this.units.filter((u) => b.unitIds.includes(u.id));
    for (const u of picked) this.sell(u, m);
    const price = unitSalePrice(b.unitPrice, picked.length);
    const sale: UnitSaleDetail = {
      id: this.nextId(),
      docNo: `LUS-${String(this.sales.length + 1).padStart(5, '0')}`,
      version: 1,
      saleDate: b.saleDate,
      status: 'confirmed',
      land: { id: LAND_ID, docNo: String(this.land['doc_no']), name: String(this.land['name']) },
      member: { id: m.id, memberNo: m.memberNo, name: m.name, phone: m.phone },
      group: null,
      units: picked.map((u) => ({ id: u.id, code: u.code })),
      unitPrice: new Decimal(b.unitPrice).toFixed(2),
      price,
      landCost: '0.00',
      collected: '0.00',
      due: price,
      voucher: { id: this.nextId(), docNo: 'JV-2026-00031' },
      cancelledOn: null,
      cancelReason: null,
      notes: null,
      payments: [],
    };
    this.sales.push(sale);
    return sale;
  }

  private sell(u: Unit, m: MemberSummary) {
    u.status = 'sold';
    u.member = { id: m.id, memberNo: m.memberNo, name: m.name };
    u.saleId = this.nextId();
  }

  private generate(total: number, owner: number) {
    this.units = planLandUnits(String(this.land['doc_no']), total, owner).map((p) => ({
      id: this.nextId(),
      seq: p.seq,
      code: p.code,
      ownerType: p.ownerType,
      shareBasis: 'equal',
      sizeDecimal: null,
      status: 'available',
      reservedUntil: null,
      member: null,
      saleId: null,
    }));
    this.land['status'] = 'selling';
  }

  private summary(): LandSummary {
    const company = this.units.filter((u) => u.ownerType === 'company');
    return {
      id: LAND_ID,
      docNo: String(this.land['doc_no']),
      name: String(this.land['name']),
      acquisitionType: 'deal',
      status: this.land['status'] as LandSummary['status'],
      totalUnits: this.units.length,
      companyUnits: company.length,
      ownerUnits: this.units.length - company.length,
      unitsReserved: company.filter((u) => u.status === 'reserved').length,
      unitsSold: company.filter((u) => u.status === 'sold').length,
      unitPrice: '3500000.00',
      projectId: null,
    };
  }

  private preview(): GroupPreview {
    const unitsOf = (memberId: string) =>
      this.units.filter((u) => u.member?.id === memberId).map((u) => ({ id: u.id, code: u.code }));
    const person = (id: string) => this.members.find((m) => m.id === id)!;
    const current = this.inGroup.filter((g) => !g.leftOn);
    const holders = [...new Set(this.units.flatMap((u) => (u.member ? [u.member.id] : [])))];
    const members = current.map((g) => {
      const m = person(g.memberId);
      return {
        memberId: m.id,
        memberNo: m.memberNo,
        name: m.name,
        units: unitsOf(m.id),
        joinedOn: g.joinedOn,
      };
    });
    const summary = this.summary();
    return {
      group: {
        id: GROUP_ID,
        code: String(this.group['code']),
        name: String(this.group['name']),
        status: this.group['status'] as GroupPreview['group']['status'],
        version: this.group.version,
        projectId: null,
      },
      land: summary,
      members,
      candidates: holders
        .filter((id) => !current.some((g) => g.memberId === id))
        .map((id) => {
          const m = person(id);
          return { memberId: m.id, memberNo: m.memberNo, name: m.name, units: unitsOf(m.id) };
        }),
      totals: {
        members: members.length,
        units: members.reduce((n, m) => n + m.units.length, 0),
        landCompanyUnits: summary.companyUnits,
        landSold: summary.unitsSold,
      },
      history: this.inGroup
        .filter((g) => g.leftOn)
        .map((g) => {
          const m = person(g.memberId);
          return {
            memberId: m.id,
            memberNo: m.memberNo,
            name: m.name,
            joinedOn: g.joinedOn,
            leftOn: g.leftOn!,
            leftReason: g.reason ?? null,
          };
        }),
    };
  }

  private saleOf(id: string) {
    return this.sales.find((s) => s.id === id) ?? null;
  }

  private unassigned() {
    return {
      lands:
        this.project || this.land['project_id']
          ? []
          : [
              {
                id: LAND_ID,
                docNo: String(this.land['doc_no']),
                name: String(this.land['name']),
                status: this.summary().status,
                companyUnits: this.summary().companyUnits,
                ownerUnits: this.summary().ownerUnits,
                unitsSold: this.summary().unitsSold,
                unitsReserved: this.summary().unitsReserved,
              },
            ],
      groups: this.project?.groups.some((g) => g.id === STAYED_GROUP_ID) ? [] : [this.stayed],
    };
  }

  private handleSales(route: Route, method: string, path: string, body: unknown) {
    if (path === '/group-housing/unit-sales/options')
      return json(route, 200, { lands: [this.summary()], accounts: [CASH] });
    if (path === '/group-housing/unit-sales' && method === 'POST') {
      this.calls.push({ action: 'sell', body });
      const b = body as {
        unitIds: string[];
        memberId: string;
        saleDate: string;
        unitPrice: string;
      };
      const picked = this.units.filter((u) => b.unitIds.includes(u.id));
      if (picked.some((u) => u.status !== 'available'))
        return error(route, 422, 'BUSINESS_RULE', 'A unit was taken meanwhile', {
          rule: 'unit_unavailable',
        });
      const sale = this.recordSale(b);
      return json(route, 201, { sale });
    }
    const one = /^\/group-housing\/unit-sales\/([0-9a-f-]{36})(\/.*)?$/.exec(path);
    if (!one) return null;
    const sale = this.saleOf(one[1]!);
    if (!sale) return error(route, 404, 'NOT_FOUND', 'Unit sale not found');
    if (!one[2] && method === 'GET') return json(route, 200, { sale });
    if (one[2] === '/payments' && method === 'POST') {
      this.calls.push({ action: 'receive', body });
      const b = body as { amount: string; date: string; mode: 'cash'; version: number };
      if (b.version !== sale.version)
        return error(route, 409, 'VERSION_CONFLICT', 'Someone else changed this sale.');
      if (new Decimal(b.amount).gt(sale.due))
        return error(route, 400, 'VALIDATION_FAILED', `More than is due (${sale.due})`);
      sale.payments.unshift({
        id: this.nextId(),
        docNo: `LR-${String(sale.payments.length + 1).padStart(5, '0')}`,
        paymentDate: b.date,
        amount: new Decimal(b.amount).toFixed(2),
        mode: b.mode,
        account: CASH,
        chequeNo: null,
        chequeDate: null,
        bankName: null,
        referenceNo: null,
        remarks: null,
        status: 'received',
        cancelledOn: null,
        cancelReason: null,
        voucher: { id: this.nextId(), docNo: 'RV-2026-00012' },
      });
      sale.collected = new Decimal(sale.collected).plus(b.amount).toFixed(2);
      sale.due = new Decimal(sale.price).minus(sale.collected).toFixed(2);
      sale.version += 1;
      return json(route, 201, { sale });
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }

  private handleProjects(route: Route, method: string, path: string, body: unknown) {
    if (path === '/group-housing/unassigned') return json(route, 200, this.unassigned());
    if (path === '/group-housing/projects' && method === 'GET')
      return json(route, 200, {
        items: [
          ...(this.project
            ? [
                {
                  ...this.project.project,
                  lands: this.project.lands.length,
                  groups: this.project.groups.length,
                  roster: this.project.roster.active,
                },
              ]
            : []),
          ...this.extraProjects,
        ],
      });
    if (path === '/group-housing/projects' && method === 'POST') {
      this.calls.push({ action: 'project', body });
      return json(
        route,
        201,
        this.createProject(body as { code: string; name: string; landIds: string[] }),
      );
    }
    if (path === `/group-housing/projects/${PROJECT_ID}` && this.project)
      return json(route, 200, this.project);
    if (path === `/group-housing/projects/${PROJECT_ID}/groups` && this.project) {
      this.calls.push({ action: 'joinGroup', body });
      const { status: _status, ...g } = this.stayed;
      void _status;
      this.project.groups.push({
        ...g,
        status: 'in_project',
        addedOn: TODAY,
        membersAdded: g.membersCount,
      });
      this.project.roster = {
        total: g.membersCount,
        active: g.membersCount,
        units: g.unitsCount,
      };
      return json(route, 200, this.project);
    }
    return null;
  }

  claims(path: string) {
    return (
      this.reports.claims(path) ||
      path.startsWith('/group-housing/') ||
      path.startsWith('/e/group_housing.') ||
      /^\/meta\/(entities|forms|views)\/group_housing\./.test(path)
    );
  }

  private record(key: string, id: string): Row | null {
    if (key === 'group_housing.land' && id === LAND_ID) return this.land;
    if (key === 'group_housing.group' && id === GROUP_ID) return this.group;
    if (key === 'group_housing.member') {
      const m = this.members.find((x) => x.id === id);
      return m
        ? {
            id: m.id,
            version: 1,
            member_no: m.memberNo,
            party_id: m.partyId,
            status: m.status,
            registered_on: m.registeredOn,
            created_at: NOW,
          }
        : null;
    }
    return null;
  }

  private titles() {
    return {
      land_id: { [LAND_ID]: `${String(this.land['doc_no'])} · ${String(this.land['name'])}` },
      party_id: Object.fromEntries(this.members.map((m) => [m.partyId, m.name])),
    };
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (this.reports.claims(path)) return this.reports.handle(route, path);
    if (this.portal.claims(path)) {
      const done = this.portal.handle(route, method, path, body);
      if (done) return done;
    }
    if (this.alloc.claims(path)) {
      const done = this.alloc.handle(route, method, path, body);
      if (done) return done;
    }
    if (this.plan.claims(path)) {
      const planned = this.plan.handle(route, method, path, body);
      if (planned) return planned;
    }
    const meta = /^\/meta\/(entities|forms|views)\/(group_housing\.[a-z_]+)$/.exec(path);
    if (meta) {
      const m = META[meta[2]!];
      if (!m) return error(route, 404, 'NOT_FOUND', 'Unknown entity');
      if (meta[1] === 'forms') return json(route, 200, { form: formOf(m.form), generated: false });
      if (meta[1] === 'views')
        return json(route, 200, { views: md.views.filter((v) => v.entity === meta[2]), saved: [] });
      return json(route, 200, {
        entity: m.entity,
        fieldAccess: Object.fromEntries(m.entity.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: false, export: true, import: false },
        children: m.children,
        workflow: null,
      });
    }
    const rec = /^\/e\/(group_housing\.[a-z_]+)(?:\/([0-9a-f-]{36}))?(\/[a-z]+)?$/.exec(path);
    if (rec) {
      if (path.endsWith('/lookup'))
        return json(route, 200, {
          data:
            rec[1] === 'group_housing.member'
              ? this.members.map((m) => ({ id: m.id, title: m.memberNo, subtitle: m.name }))
              : [],
        });
      if (!rec[2])
        return json(route, 200, {
          data: [],
          meta: { page: 1, pageSize: 50, total: 0 },
          titles: {},
        });
      const row = this.record(rec[1]!, rec[2]);
      if (!row) return error(route, 404, 'NOT_FOUND', 'Record not found');
      if (rec[3] === '/history' || rec[3] === '/comments') return json(route, 200, { data: [] });
      if (rec[3] === '/attachments') return json(route, 200, { items: [] });
      // These flows never save the record itself (a nested dialog's submit must not either).
      if (method !== 'GET') return error(route, 405, 'NOT_ALLOWED', `Unexpected ${method} ${path}`);
      return json(route, 200, { data: row, titles: this.titles() });
    }

    const sales = this.handleSales(route, method, path, body);
    if (sales) return sales;
    const projects = this.handleProjects(route, method, path, body);
    if (projects) return projects;
    if (path === `/group-housing/lands/${LAND_ID}/units` && method === 'GET')
      return json(route, 200, { land: this.summary(), units: this.units });
    if (path === `/group-housing/lands/${LAND_ID}/units/generate`) {
      this.calls.push({ action: 'generate', body });
      const { totalUnits, ownerUnits = 0 } = body as { totalUnits: number; ownerUnits?: number };
      if (this.units.some((u) => u.status !== 'available'))
        return error(route, 422, 'BUSINESS_RULE', 'Units are in use', { rule: 'units_in_use' });
      this.generate(totalUnits, ownerUnits);
      return json(route, 200, { land: this.summary(), units: this.units });
    }
    if (
      path === '/group-housing/land-units/reserve' ||
      path === '/group-housing/land-units/release'
    ) {
      const reserve = path.endsWith('reserve');
      this.calls.push({ action: reserve ? 'reserve' : 'release', body });
      const { unitIds } = body as { unitIds: string[] };
      const picked = this.units.filter((u) => unitIds.includes(u.id));
      if (picked.some((u) => u.ownerType === 'landowner'))
        return error(route, 422, 'BUSINESS_RULE', 'Landowner units are not for sale', {
          rule: 'landowner_unit',
        });
      if (picked.some((u) => u.status !== (reserve ? 'available' : 'reserved')))
        return error(route, 422, 'BUSINESS_RULE', 'A unit was taken meanwhile', {
          rule: 'unit_unavailable',
        });
      for (const u of picked) {
        u.status = reserve ? 'reserved' : 'available';
        u.reservedUntil = reserve ? '2026-12-09T06:00:00.000Z' : null;
      }
      return json(route, 200, { units: picked });
    }
    if (path === '/group-housing/members' && method === 'POST') {
      this.calls.push({ action: 'register', body });
      const b = body as Record<string, string | null>;
      if (!b['partyId'] && b['phone']?.replace(/\D/g, '') === KNOWN_PARTY.phone.replace(/\D/g, ''))
        return error(
          route,
          422,
          'BUSINESS_RULE',
          `${KNOWN_PARTY.name} (${KNOWN_PARTY.code}) has this phone: register that person instead`,
          {
            rule: 'duplicate_person',
            details: [
              {
                path: 'phone',
                code: 'duplicate_person',
                message: `${KNOWN_PARTY.code} ${KNOWN_PARTY.name}`,
              },
              { path: 'partyId', code: 'match', message: KNOWN_PARTY.id },
            ],
          },
        );
      const m: MemberSummary = {
        ...this.member(
          `M-${String(this.members.length + 1).padStart(4, '0')}`,
          b['name'] ?? KNOWN_PARTY.name,
          b['phone'] ?? KNOWN_PARTY.phone,
        ),
        ...(b['partyId'] ? { partyId: b['partyId'] } : {}),
      };
      this.members.push(m);
      return json(route, 201, { member: m });
    }
    if (path === `/group-housing/groups/${GROUP_ID}/preview`)
      return json(route, 200, this.preview());
    if (path === `/group-housing/groups/${GROUP_ID}/members` && method === 'POST') {
      this.calls.push({ action: 'add', body });
      const { memberId } = body as { memberId: string };
      if (this.inGroup.some((g) => g.memberId === memberId && !g.leftOn))
        return error(route, 422, 'BUSINESS_RULE', 'Already in the Group', {
          rule: 'already_in_group',
        });
      this.inGroup.push({ memberId, joinedOn: TODAY });
      return json(route, 200, this.preview());
    }
    const remove = new RegExp(
      `^/group-housing/groups/${GROUP_ID}/members/([0-9a-f-]{36})/remove$`,
    ).exec(path);
    if (remove) {
      this.calls.push({ action: 'remove', body });
      const g = this.inGroup.find((x) => x.memberId === remove[1] && !x.leftOn);
      if (!g) return error(route, 404, 'NOT_FOUND', 'Not in the Group');
      g.leftOn = TODAY;
      g.reason = (body as { reason: string }).reason;
      return json(route, 200, this.preview());
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
