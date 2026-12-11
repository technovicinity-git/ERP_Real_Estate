// Mock of the CRM leads API for browser flows (P5-05): the lead entity and its views come from the
// REAL @nexus/module-crm manifest (parsed with the same core-metadata schemas erp-api uses), so
// the pipeline kanban lanes are the lead stages; moving a card saves the stage with its version.
// erp-api's test/api/crm.test.ts covers the server (phone dedupe, convert, web capture).
import { EntityDefinitionSchema, ViewDefinitionSchema } from '@nexus/core-metadata';
import { manifest } from '@nexus/module-crm';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const NOW = '2026-12-06T04:00:00.000Z';

const LEAD = EntityDefinitionSchema.parse(
  manifest.metadata.entities.find((e) => e.key === 'crm.lead'),
);
const VIEWS = manifest.metadata.views
  .filter((v) => v.entity === 'crm.lead')
  .map((v) => ViewDefinitionSchema.parse(v));

type Lead = Record<string, unknown> & { id: string; version: number };

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });

export class MockCrm {
  readonly leads: Lead[] = [
    { id: uuid(0xd001), name: 'Nusrat Jahan', phone: '01711-222333', status: 'new' },
    { id: uuid(0xd002), name: 'Tanvir Hasan', phone: '01811-444555', status: 'contacted' },
    { id: uuid(0xd003), name: 'Farhana Akter', phone: '01911-666777', status: 'new' },
  ].map((l) => ({ ...l, version: 1, created_at: NOW, updated_at: NOW, next_follow_up: null }));

  claims(path: string) {
    return (
      path === '/meta/entities/crm.lead' ||
      path === '/meta/forms/crm.lead' ||
      path === '/meta/views/crm.lead' ||
      path.startsWith('/e/crm.lead')
    );
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (path === '/meta/entities/crm.lead')
      return json(route, 200, {
        entity: LEAD,
        fieldAccess: Object.fromEntries(LEAD.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: false, export: true, import: false },
        children: {},
        workflow: null,
      });
    if (path === '/meta/views/crm.lead') return json(route, 200, { views: VIEWS, saved: [] });
    if (path === '/e/crm.lead' && method === 'GET')
      return json(route, 200, {
        data: this.leads,
        meta: { page: 1, pageSize: 200, total: this.leads.length },
        titles: {},
      });
    const m = /^\/e\/crm\.lead\/([0-9a-f-]{36})$/.exec(path);
    const lead = m ? this.leads.find((l) => l.id === m[1]) : undefined;
    if (lead && method === 'PATCH') {
      const { version, ...values } = body as Record<string, unknown> & { version: number };
      if (version !== lead.version)
        return error(route, 409, 'VERSION_CONFLICT', 'Someone else changed this lead');
      Object.assign(lead, values, { version: lead.version + 1, updated_at: NOW });
      return json(route, 200, { data: lead, titles: {} });
    }
    if (lead && method === 'GET') return json(route, 200, { data: lead, titles: {} });
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
