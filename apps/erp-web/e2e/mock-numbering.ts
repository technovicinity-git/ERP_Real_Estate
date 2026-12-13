// Mock of /admin/number-series (P1-09) for the browser flows: the same format rules as erp-api
// (the pure part of @nexus/core-numbering), today = 2026-12-04, one company. erp-api's own tests
// cover the database side (locks, gap-free counters, audit).
import type {
  CreateNumberSeriesRequest,
  DocumentTypeView,
  FiscalYearLabelValue,
  NumberSeriesView,
  PreviewNumberFormatRequest,
  UpdateNumberSeriesRequest,
} from '@nexus/contracts';
import type { Route } from '@playwright/test';

import {
  parseBusinessDate,
  periodKey,
  renderNumber,
  validateFormat,
} from '../../../packages/core-numbering/src/format';
import { DEVELOPERS } from '../test/fixtures/me';

const TODAY = parseBusinessDate('2026-12-04');
const NOW = '2026-12-04T06:00:00.000Z';

export const DOC_TYPES: DocumentTypeView[] = [
  {
    key: 're.money_receipt',
    label: { en: 'Money receipt', bn: 'মানি রিসিট' },
    module: 'real_estate',
    prefix: 'MR',
    defaultFormat: '{PREFIX}-{FY}-{#####}',
    defaultReset: 'fiscal_yearly',
  },
  {
    key: 'acc.journal',
    label: { en: 'Journal voucher', bn: 'জার্নাল ভাউচার' },
    module: 'accounting',
    prefix: 'JV',
    defaultFormat: '{PREFIX}-{FY}-{#####}',
    defaultReset: 'fiscal_yearly',
  },
];

export const BRANCH = {
  id: '0190f5a2-0000-7000-8000-0000000000b1',
  code: 'DHK',
  name: 'Dhaka office',
};

let seq = 0;
const newId = () => `0190f5a2-0000-7000-8000-${String(0x5e00 + ++seq).padStart(12, '0')}`;

export class MockNumbering {
  fiscalYearLabel: FiscalYearLabelValue = 'long';
  readonly series: NumberSeriesView[] = [];

  /** A series that has already issued numbers (its numbering is locked). */
  seedInUse() {
    this.series.push(
      this.view({
        id: newId(),
        version: 3,
        key: 'journal',
        name: 'Journal vouchers',
        docType: 'acc.journal',
        format: '{PREFIX}-{FY}-{#####}',
        resetPolicy: 'fiscal_yearly',
        branchId: null,
        startValue: 1,
        active: true,
        lastValue: 41,
      }),
    );
  }

  private view(s: {
    id: string;
    version: number;
    key: string;
    name: string;
    docType: string;
    format: string;
    resetPolicy: NumberSeriesView['resetPolicy'];
    branchId: string | null;
    startValue: number;
    active: boolean;
    lastValue: number;
  }): NumberSeriesView {
    const prefix = DOC_TYPES.find((d) => d.key === s.docType)?.prefix ?? 'DOC';
    const branch = s.branchId === BRANCH.id ? BRANCH : null;
    const value = s.lastValue ? s.lastValue + 1 : s.startValue;
    return {
      id: s.id,
      version: s.version,
      companyId: DEVELOPERS.id,
      key: s.key,
      name: s.name,
      docType: s.docType,
      docTypeEnabled: true,
      format: s.format,
      resetPolicy: s.resetPolicy,
      branch,
      startValue: s.startValue,
      active: s.active,
      inUse: s.lastValue > 0,
      nextNumber: renderNumber(s.format, {
        prefix,
        companyCode: DEVELOPERS.code,
        branchCode: branch?.code ?? 'BR',
        projectCode: 'PRJ',
        fiscalYearStart: 7,
        fiscalYearLabel: this.fiscalYearLabel,
        date: TODAY,
        value,
      }),
      lastValue: s.lastValue,
      periodKey: periodKey(s.resetPolicy, TODAY, 7),
      updatedAt: NOW,
    };
  }

  private refresh(s: NumberSeriesView, changes: Partial<NumberSeriesView> = {}) {
    const next = { ...s, ...changes };
    return this.view({
      ...next,
      branchId: next.branch?.id ?? null,
    });
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, details?: object[]) {
    return this.json(route, status, {
      error: { code, message: code, ...(details ? { details } : {}), requestId: 'req_e2e' },
    });
  }

  async handle(route: Route, method: string, path: string, body: unknown): Promise<void> {
    const parts = path.split('/').filter(Boolean); // ['admin', 'number-series', …]
    if (method === 'GET' && parts.length === 2) {
      return this.json(route, 200, {
        items: this.series.map((s) => this.refresh(s)),
        settings: {
          companyId: DEVELOPERS.id,
          fiscalYearLabel: this.fiscalYearLabel,
          fiscalYearStart: 7,
        },
        branches: [BRANCH],
      });
    }
    if (method === 'GET' && parts[2] === 'doc-types') {
      return this.json(route, 200, { items: DOC_TYPES });
    }
    if (method === 'POST' && parts[2] === 'preview') {
      const b = body as PreviewNumberFormatRequest;
      const branchId = b.branchId ?? null;
      const problems = validateFormat(b.format, {
        resetPolicy: b.resetPolicy,
        branchSpecific: branchId !== null,
      });
      if (problems.length) return this.json(route, 200, { sample: null, problems });
      const s = this.view({
        id: newId(),
        version: 1,
        key: 'p',
        name: 'p',
        docType: b.docType,
        format: b.format,
        resetPolicy: b.resetPolicy,
        branchId,
        startValue: b.startValue ?? 1,
        active: true,
        lastValue: 0,
      });
      return this.json(route, 200, { sample: s.nextNumber, problems: [] });
    }
    if (method === 'PUT' && parts[2] === 'settings') {
      this.fiscalYearLabel = (body as { fiscalYearLabel: FiscalYearLabelValue }).fiscalYearLabel;
      return this.json(route, 200, {
        companyId: DEVELOPERS.id,
        fiscalYearLabel: this.fiscalYearLabel,
      });
    }
    if (method === 'POST' && parts.length === 2) {
      const b = body as CreateNumberSeriesRequest;
      const branchId = b.branchId ?? null;
      const problems = validateFormat(b.format, {
        resetPolicy: b.resetPolicy,
        branchSpecific: branchId !== null,
      });
      if (problems.length) {
        return this.error(
          route,
          400,
          'VALIDATION_FAILED',
          problems.map((p) => ({ path: 'format', code: p.code, message: p.code })),
        );
      }
      if (
        this.series.some(
          (s) =>
            s.key === b.key ||
            (s.active && s.docType === b.docType && (s.branch?.id ?? null) === branchId),
        )
      ) {
        return this.error(route, 409, 'DUPLICATE');
      }
      const created = this.view({
        id: newId(),
        version: 1,
        key: b.key,
        name: b.name,
        docType: b.docType,
        format: b.format,
        resetPolicy: b.resetPolicy,
        branchId,
        startValue: b.startValue ?? 1,
        active: b.active ?? true,
        lastValue: 0,
      });
      this.series.push(created);
      return this.json(route, 201, { series: created });
    }
    if (method === 'PATCH' && parts.length === 3) {
      const index = this.series.findIndex((s) => s.id === parts[2]);
      const current = this.series[index];
      if (!current) return this.error(route, 404, 'NOT_FOUND');
      const b = body as UpdateNumberSeriesRequest;
      if (b.version !== current.version) return this.error(route, 409, 'VERSION_CONFLICT');
      const updated = this.refresh(current, {
        version: current.version + 1,
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
        ...(b.format !== undefined ? { format: b.format } : {}),
      });
      this.series[index] = updated;
      return this.json(route, 200, { series: updated });
    }
    return this.error(route, 404, 'NOT_FOUND');
  }
}
