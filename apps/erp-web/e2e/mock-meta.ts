// Mock of the metadata API for browser flows (P2-11): /meta/*, the generic /e/:entity routes
// and /admin/settings, backed by in-memory records and the SAME shared rules the real API runs
// (@nexus/core-metadata `validateRecord`), so the screen's behaviour matches erp-api. erp-api's
// own tests cover the database side (test/api/entities.test.ts, meta.test.ts).
import type {
  ApprovalRequestView,
  MetaBootstrapResponse,
  SettingsResponse,
} from '@nexus/contracts';
import {
  defaultForm,
  defaultView,
  type EntityDefinition,
  validateRecord,
  withFormulas,
} from '@nexus/core-metadata';
import type { Route } from '@playwright/test';

import { EMPLOYEES, siteVisit, visitLine } from '../../../packages/ui/src/stories/metadata-fixture';
import { bootstrapFixture } from '../test/fixtures/bootstrap';

const SITE_VISIT = 'x.site_visit';
const NOW = '2026-12-04T06:00:00.000Z';
const IMPORT_FILE = '0190f5a2-0000-7000-8000-00000000f010';
const IMPORT_JOB = '0190f5a2-0000-7000-8000-00000000d002';
let seq = 0;
const newId = () => `0190f5a2-0000-7000-8000-${String(0x7e00 + ++seq).padStart(12, '0')}`;

type Row = Record<string, unknown> & { id: string; version: number };

const ROWS = [
  { project: 'Green View', collected: '1250000.00', due: '300000.00' },
  { project: 'Lake Side', collected: '845000.50', due: '120000.00' },
  { project: 'Sky Tower', collected: '2100000.00', due: '650000.00' },
];
const REPORT = {
  key: 'collection.monthly',
  label: { en: 'Monthly collection', bn: 'মাসিক আদায়' },
  category: 'collections',
  params: [
    { key: 'from', type: 'date', label: { en: 'From', bn: 'শুরু' }, required: true },
    { key: 'to', type: 'date', label: { en: 'To', bn: 'শেষ' }, required: true },
  ],
  columns: [
    { key: 'project', label: { en: 'Project', bn: 'প্রকল্প' }, format: 'text' },
    { key: 'collected', label: { en: 'Collected', bn: 'আদায়' }, format: 'money' },
    { key: 'due', label: { en: 'Due', bn: 'বকেয়া' }, format: 'money' },
  ],
  chart: { type: 'bar', x: 'project', y: ['collected', 'due'] },
};
const DASHBOARD = {
  key: 'mgmt.home',
  label: { en: 'Management', bn: 'ব্যবস্থাপনা' },
  refreshSeconds: 0,
  range: { from: '2026-12-01', to: '2026-12-31', preset: 'this_month' },
  widgets: [
    {
      key: 'collected',
      type: 'kpi',
      title: { en: 'Collected this month', bn: 'এই মাসে আদায়' },
      layout: { x: 0, y: 0, w: 4, h: 2 },
      link: null,
      report: 'collection.monthly',
      columns: [],
      rows: [],
      chart: null,
      value: '4195000.50',
      previous: '3500000.00',
      format: 'money',
      error: null,
    },
    {
      key: 'by_project',
      type: 'chart',
      title: { en: 'By project', bn: 'প্রকল্প অনুযায়ী' },
      layout: { x: 4, y: 0, w: 8, h: 4 },
      link: '/reports/collection.monthly',
      report: 'collection.monthly',
      columns: REPORT.columns,
      rows: ROWS,
      chart: REPORT.chart,
      value: null,
      previous: null,
      format: null,
      error: null,
    },
  ],
};

export class MockMeta {
  /** A management dashboard and the collection report (P2-15/16). */
  withDashboard = false;
  /** Simulates an installed config package that added the custom "Site visit" entity. */
  customEntity = false;
  /** Feature flags the client changed (bootstrap `featureFlags`), e.g. feedback switched off. */
  featureFlags: Record<string, boolean> = {};
  /** Entities added to the bootstrap (e.g. accounting.budget to switch on the budget check). */
  extraEntities: MetaBootstrapResponse['entities'] = [];
  /** The last import request and how often its job was polled (P2-17). */
  importBody: unknown = null;
  importPolls = 0;
  readonly visits: Row[] = [];
  readonly comments: { id: string; recordId: string; body: string; version: number }[] = [];
  readonly history: {
    recordId: string;
    action: string;
    diff: Record<string, { from: unknown; to: unknown }> | null;
    at: string;
  }[] = [];
  settings: SettingsResponse = {
    modules: [
      {
        key: 'hr_payroll',
        label: { en: 'HR & payroll', bn: 'এইচআর ও বেতন' },
        settings: [
          {
            key: 'hr_payroll.probation_months',
            type: 'int',
            label: { en: 'Probation (months)', bn: 'শিক্ষানবিশকাল (মাস)' },
            group: 'employment',
            min: 0,
            max: 12,
            default: 6,
            value: 6,
            source: 'default',
            vendorLocked: false,
            readonly: false,
            editable: true,
            version: null,
          },
          {
            key: 'hr_payroll.payroll.basic_percent',
            type: 'percent',
            label: { en: 'Basic as % of gross', bn: 'মূল বেতন (মোটের %)' },
            group: 'payroll',
            min: 50,
            max: 60,
            default: 60,
            value: 55,
            source: 'package',
            vendorLocked: true,
            readonly: false,
            editable: false,
            version: null,
          },
        ],
        flags: [
          {
            key: 'hr_payroll.attendance_location',
            label: { en: 'Record attendance location', bn: 'হাজিরার অবস্থান সংরক্ষণ' },
            default: false,
            value: false,
            source: 'default',
            editable: true,
            version: null,
          },
        ],
      },
    ],
  };

  /** Workflow state of each site visit (P2-12 bar): draft → confirmed (comment required). */
  readonly states = new Map<string, string>();
  readonly approvals: ApprovalRequestView[] = [];

  /** One request waiting for the signed-in user (P2-12 inbox). */
  seedApproval() {
    this.approvals.push({
      id: '0190f5a2-0000-7000-8000-00000000a001',
      entity: 'x.purchase_request',
      entityLabel: { en: 'Purchase request', bn: 'ক্রয় অনুরোধ' },
      recordId: '0190f5a2-0000-7000-8000-00000000b001',
      title: 'Cement 500 bags',
      workflow: 'pr.approval',
      transition: 'approve',
      transitionLabel: { en: 'Approve', bn: 'অনুমোদন' },
      fromState: 'submitted',
      toState: 'approved',
      status: 'pending',
      stepIndex: 0,
      steps: [
        {
          name: { en: 'Manager', bn: 'ম্যানেজার' },
          rule: 'any',
          approvers: [{ type: 'permission', value: 'x.pr.approve_manager' }],
          escalated: false,
          slaHours: 24,
          decisions: [],
        },
        {
          name: { en: 'Director', bn: 'পরিচালক' },
          rule: 'any',
          approvers: [{ type: 'permission', value: 'x.pr.approve_director' }],
          escalated: false,
          slaHours: null,
          decisions: [],
        },
      ],
      amount: '750000.00',
      requestedBy: '0190f5a2-0000-7000-8000-0000000000bb',
      requesterName: 'Rahim Uddin',
      requestedAt: NOW,
      dueAt: '2026-12-05T06:00:00.000Z',
      overdue: false,
      comment: 'Urgent for tower B',
      canDecide: true,
      mine: false,
    });
  }

  bootstrap(): MetaBootstrapResponse {
    const fixture = bootstrapFixture();
    const base = {
      ...fixture,
      entities: [...fixture.entities, ...this.extraEntities],
      featureFlags: { ...fixture.featureFlags, ...this.featureFlags },
    };
    if (!this.customEntity) return base;
    return {
      ...base,
      packageVersion: 1,
      menu: {
        ...base.menu,
        groups: base.menu.groups.map((g) =>
          g.key === 'crm'
            ? {
                ...g,
                items: [
                  ...g.items,
                  {
                    key: 'crm.site_visits',
                    label: { en: 'Site visits', bn: 'সাইট ভিজিট' },
                    path: '/e/x/site_visit',
                  },
                ],
              }
            : g,
        ),
      },
      entities: [
        {
          key: SITE_VISIT,
          label: siteVisit.label,
          labelPlural: siteVisit.labelPlural,
          isCustom: true,
          readonly: false,
          can: { create: true, update: true, delete: true, export: true, import: true },
        },
      ],
    };
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, message: string, details?: unknown[]) {
    return this.json(route, status, {
      error: { code, message, requestId: 'req_e2e', ...(details ? { details } : {}) },
    });
  }

  private entity(): EntityDefinition {
    return siteVisit;
  }

  private titles(rows: Row[]) {
    const host: Record<string, string> = {};
    for (const r of rows) {
      const e = EMPLOYEES.find((x) => x.id === r['host_id']);
      if (e) host[e.id] = e.title;
    }
    return Object.keys(host).length ? { host_id: host } : {};
  }

  private shape(row: Row): Row {
    const lines = (row['lines'] as Record<string, unknown>[] | undefined) ?? [];
    return { ...withFormulas(siteVisit, row, { today: '2026-12-04' }), lines } as unknown as Row;
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    if (path === '/meta/bootstrap') return this.json(route, 200, this.bootstrap());
    if (path === '/admin/settings' && method === 'GET') return this.json(route, 200, this.settings);
    if (path.startsWith('/admin/settings/') && method === 'PUT') {
      const key = decodeURIComponent(path.slice('/admin/settings/'.length));
      const { value } = body as { value: unknown };
      for (const m of this.settings.modules) {
        for (const s of m.settings) {
          if (s.key !== key) continue;
          if (
            typeof value === 'number' &&
            ((s.min !== undefined && value < s.min) || (s.max !== undefined && value > s.max))
          ) {
            return this.error(route, 400, 'VALIDATION_FAILED', `Must be at most ${s.max}`, [
              { path: 'value', code: 'invalid', message: `Must be at most ${s.max}` },
            ]);
          }
          Object.assign(
            s,
            value === null
              ? { value: s.default, source: 'default', version: null }
              : { value, source: 'client', version: (s.version ?? 0) + 1 },
          );
        }
        for (const f of m.flags) {
          if (`flag:${f.key}` === key)
            Object.assign(f, { value, source: 'client', version: (f.version ?? 0) + 1 });
        }
      }
      return this.json(route, 200, this.settings);
    }
    // Dashboards and reports (P2-15/16).
    if (path === '/dashboards') {
      return this.json(route, 200, {
        items: this.withDashboard
          ? [{ key: 'mgmt.home', label: { en: 'Management', bn: 'ব্যবস্থাপনা' } }]
          : [],
      });
    }
    if (path === '/dashboards/mgmt.home') return this.json(route, 200, DASHBOARD);
    if (path === '/reports')
      return this.json(route, 200, { items: this.withDashboard ? [REPORT] : [] });
    if (path === '/reports/collection.monthly') return this.json(route, 200, REPORT);
    if (path === '/reports/collection.monthly/run') {
      const { params, format } = body as { params: Record<string, unknown>; format: string };
      if (!params['from']) {
        return this.error(route, 400, 'VALIDATION_FAILED', 'Required', [
          { path: 'params.from', code: 'required', message: 'Required' },
        ]);
      }
      if (format === 'csv')
        return route.fulfill({
          status: 200,
          contentType: 'text/csv',
          body: 'Project,Collected\r\nGreen View,1250000.00\r\n',
        });
      return this.json(route, 200, {
        columns: REPORT.columns.map((c) => ({ ...c, aggregate: null })),
        rows: ROWS,
        truncated: false,
      });
    }
    // Printing (P2-14): one template; a job that is done at the first poll; a signed link.
    if (path === '/print/templates') {
      return this.json(route, 200, {
        items: this.customEntity
          ? [
              {
                key: 'site_visit.receipt',
                label: { en: 'Visit receipt', bn: 'ভিজিট রসিদ' },
                paper: 'A5',
                locale: 'user',
              },
            ]
          : [],
      });
    }
    if (path === '/print' && method === 'POST') {
      return this.json(route, 202, {
        status: 'queued',
        jobId: '0190f5a2-0000-7000-8000-00000000d001',
        fileId: null,
      });
    }
    // Import wizard (P2-17): an upload, a preview with a suggested mapping, a job that runs once
    // (40%) and then finishes with 2 rejected rows and an error file.
    if (path === '/files' && method === 'POST') {
      return this.json(route, 201, {
        file: {
          id: IMPORT_FILE,
          name: 'visits.csv',
          mime: 'text/csv',
          size: 120,
          sha256: 'e2e',
          scanStatus: 'clean',
          uploadedBy: null,
          createdAt: NOW,
        },
      });
    }
    if (path === `/e/${SITE_VISIT}/import/preview` && method === 'POST') {
      return this.json(route, 200, {
        headers: ['Visitor name', 'Budget', 'Remarks'],
        sample: [['Rahim Uddin', '125000.50', 'walk-in']],
        totalRows: 250,
        suggested: { 'Visitor name': null, Budget: 'budget', Remarks: null },
        fields: siteVisit.fields
          .filter((f) => !['table', 'rollup', 'formula'].includes(f.type))
          .map((f) => ({
            key: f.key,
            label: f.label,
            type: f.type,
            required: f.required === true,
          })),
      });
    }
    if (path === `/e/${SITE_VISIT}/import` && method === 'POST') {
      this.importBody = body;
      return this.json(route, 202, { jobId: IMPORT_JOB });
    }
    if (path === `/jobs/${IMPORT_JOB}`) {
      this.importPolls += 1;
      const done = this.importPolls > 1;
      return this.json(route, 200, {
        job: {
          id: IMPORT_JOB,
          kind: 'import',
          status: done ? 'done' : 'running',
          progress: done ? 100 : 40,
          resultFileId: done ? '0190f5a2-0000-7000-8000-00000000f002' : null,
          result: done ? { total: 250, imported: 248, failed: 2 } : null,
          error: null,
          createdAt: NOW,
          finishedAt: done ? NOW : null,
        },
      });
    }
    if (path.startsWith('/jobs/')) {
      return this.json(route, 200, {
        job: {
          id: path.slice(6),
          kind: 'print',
          status: 'done',
          progress: 100,
          resultFileId: '0190f5a2-0000-7000-8000-00000000f001',
          result: null,
          error: null,
          createdAt: NOW,
          finishedAt: NOW,
        },
      });
    }
    if (/^\/files\/[0-9a-f-]{36}\/link$/.test(path)) {
      return this.json(route, 200, {
        url: '/api/v1/files/0190f5a2-0000-7000-8000-00000000f001/content?sig=e2e',
        expiresAt: NOW,
      });
    }
    if (/^\/files\/[0-9a-f-]{36}\/content$/.test(path)) {
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 %%EOF' });
    }
    if (path === '/approvals') {
      const status = query.get('status') ?? 'pending';
      const items = this.approvals.filter((a) =>
        status === 'pending'
          ? a.status === 'pending' && a.canDecide
          : status === 'mine'
            ? a.mine
            : a.status !== 'pending',
      );
      return this.json(route, 200, { items });
    }
    const decision = /^\/approvals\/([0-9a-f-]{36})\/(approve|reject|cancel)$/.exec(path);
    if (decision) {
      const item = this.approvals.find((a) => a.id === decision[1]);
      if (!item) return this.error(route, 404, 'NOT_FOUND', 'Approval not found');
      const comment = (body as { comment?: string } | undefined)?.comment ?? null;
      if (decision[2] === 'reject' && !comment) {
        return this.error(route, 400, 'VALIDATION_FAILED', 'Say why you reject it', [
          { path: 'comment', code: 'required', message: 'Required' },
        ]);
      }
      item.steps[item.stepIndex]!.decisions.push({
        userId: 'me',
        userName: 'Salma Begum',
        decision: decision[2] === 'approve' ? 'approved' : 'rejected',
        comment,
        at: NOW,
      });
      if (decision[2] === 'approve' && item.stepIndex + 1 < item.steps.length) {
        item.stepIndex += 1;
        item.canDecide = false;
      } else {
        item.status =
          decision[2] === 'approve'
            ? 'approved'
            : decision[2] === 'reject'
              ? 'rejected'
              : 'cancelled';
        item.canDecide = false;
      }
      return this.json(route, 200, { request: item });
    }
    if (!this.customEntity) return this.error(route, 404, 'NOT_FOUND', 'Unknown entity');

    if (path === `/meta/entities/${SITE_VISIT}`) {
      return this.json(route, 200, {
        entity: siteVisit,
        fieldAccess: Object.fromEntries(siteVisit.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: true, export: true, import: true },
        children: { lines: visitLine },
        workflow: null,
      });
    }
    if (path === `/meta/forms/${SITE_VISIT}`)
      return this.json(route, 200, { form: defaultForm(siteVisit), generated: true });
    if (path === `/meta/views/${SITE_VISIT}`)
      return this.json(route, 200, { views: [defaultView(siteVisit)], saved: [] });
    if (path === '/e/hr_payroll.employee/lookup') {
      const q = (query.get('q') ?? '').toLowerCase();
      return this.json(route, 200, {
        data: EMPLOYEES.filter((e) => e.title.toLowerCase().includes(q)),
      });
    }

    const base = `/e/${SITE_VISIT}`;
    if (path === base && method === 'GET') {
      const rows = this.visits.map((r) => this.shape(r));
      return this.json(route, 200, {
        data: rows,
        meta: { page: 1, pageSize: 50, total: rows.length },
        titles: this.titles(rows),
      });
    }
    if (path === base && method === 'POST') {
      const values = body as Record<string, unknown>;
      const problems = validateRecord(
        this.entity(),
        values,
        { today: '2026-12-04' },
        { children: { lines: visitLine } },
      );
      if (problems.any)
        return this.error(
          route,
          400,
          'VALIDATION_FAILED',
          problems.details[0]!.message,
          problems.details,
        );
      const row: Row = {
        visited_on: '2026-12-04',
        ...values,
        id: newId(),
        version: 1,
        created_at: NOW,
        updated_at: NOW,
      };
      this.visits.push(row);
      this.history.push({ recordId: row.id, action: 'create', diff: null, at: NOW });
      return this.json(route, 201, { data: this.shape(row), titles: this.titles([row]) });
    }
    const match = new RegExp(`^${base.replace('.', '\\.')}/([0-9a-f-]{36})(/.*)?$`).exec(path);
    if (!match) return this.error(route, 404, 'NOT_FOUND', 'Route not found');
    const [, id, rest = ''] = match;
    const row = this.visits.find((r) => r.id === id);
    if (!row) return this.error(route, 404, 'NOT_FOUND', 'Record not found');
    if (rest === '' && method === 'GET')
      return this.json(route, 200, { data: this.shape(row), titles: this.titles([row]) });
    if (rest === '' && method === 'PATCH') {
      const { version, ...changes } = body as { version: number } & Record<string, unknown>;
      if (version !== row.version)
        return this.error(route, 409, 'VERSION_CONFLICT', 'Someone else changed this record');
      const diff = Object.fromEntries(
        Object.entries(changes).map(([k, v]) => [k, { from: row[k] ?? null, to: v }]),
      );
      Object.assign(row, changes, { version: row.version + 1, updated_at: NOW });
      this.history.push({ recordId: row.id, action: 'update', diff, at: NOW });
      return this.json(route, 200, { data: this.shape(row), titles: this.titles([row]) });
    }
    if (rest === '/history') {
      return this.json(route, 200, {
        data: this.history
          .filter((h) => h.recordId === id)
          .reverse()
          .map((h, i) => ({
            id: String(i + 1),
            at: h.at,
            userId: null,
            action: h.action,
            diff: h.diff,
          })),
      });
    }
    if (rest === '/comments' && method === 'POST') {
      this.comments.push({
        id: newId(),
        recordId: id!,
        body: (body as { body: string }).body,
        version: 1,
      });
    }
    if (rest === '/comments') {
      return this.json(route, method === 'POST' ? 201 : 200, {
        data: this.comments
          .filter((c) => c.recordId === id)
          .map((c) => ({
            id: c.id,
            body: c.body,
            createdAt: NOW,
            createdBy: null,
            authorName: 'Salma Begum',
            version: c.version,
            mine: true,
          })),
      });
    }
    if (rest === '/attachments') return this.json(route, 200, { items: [] });
    if (rest === '/workflow' || rest === '/transition') {
      if (rest === '/transition') {
        const { comment } = body as { transition: string; comment?: string };
        if (!comment) return this.error(route, 400, 'VALIDATION_FAILED', 'A comment is required');
        this.states.set(id!, 'confirmed');
        this.history.push({
          recordId: id!,
          action: 'update',
          diff: { status: { from: 'draft', to: 'confirmed' } },
          at: NOW,
        });
        return this.json(route, 200, { outcome: 'done', state: 'confirmed', request: null });
      }
      const state = this.states.get(id!) ?? 'draft';
      return this.json(route, 200, {
        workflow: {
          key: 'visit.flow',
          stateField: 'status',
          states: [
            { key: 'draft', label: { en: 'Draft', bn: 'খসড়া' }, color: 'neutral', editable: true },
            {
              key: 'confirmed',
              label: { en: 'Confirmed', bn: 'নিশ্চিত' },
              color: 'success',
              editable: false,
              final: true,
            },
          ],
        },
        state,
        transitions:
          state === 'draft'
            ? [
                {
                  key: 'confirm',
                  label: { en: 'Confirm', bn: 'নিশ্চিত করুন' },
                  to: 'confirmed',
                  requireComment: true,
                  needsApproval: false,
                },
              ]
            : [],
        pending: null,
        history: [],
      });
    }
    return this.error(route, 404, 'NOT_FOUND', 'Route not found');
  }
}
