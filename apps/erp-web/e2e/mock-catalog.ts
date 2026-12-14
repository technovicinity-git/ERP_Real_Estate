// Fallback for the UX sweep (P9-12): any entity the hand-written mocks don't cover gets its REAL
// metadata — every module's manifest merged with all features on — and an empty record list.
// So every generic list, form and detail screen is swept with its real fields, views, labels
// (EN/BN) and workflow, not an error state. Off unless a spec turns it on (`api.catalog.on`).
import {
  defaultForm,
  defaultView,
  mergeMetadata,
  type ModuleManifest,
  resolveModules,
} from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as bdCompliance } from '@nexus/module-bd-compliance';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as crm } from '@nexus/module-crm';
import { manifest as groupHousing } from '@nexus/module-group-housing';
import { manifest as hrPayroll } from '@nexus/module-hr-payroll';
import { manifest as inventory } from '@nexus/module-inventory';
import { manifest as payments } from '@nexus/module-payments-sslcommerz';
import { manifest as purchase } from '@nexus/module-purchase';
import { manifest as realEstate } from '@nexus/module-real-estate';
import { manifest as sales } from '@nexus/module-sales';
import type { Route } from '@playwright/test';

const MANIFESTS: ModuleManifest[] = [
  coreAdmin,
  accounting,
  crm,
  realEstate,
  groupHousing,
  hrPayroll,
  inventory,
  purchase,
  sales,
  bdCompliance,
  payments,
];

const md = mergeMetadata(
  resolveModules(MANIFESTS, {
    modules: MANIFESTS.map((m) => m.key),
    features: MANIFESTS.flatMap((m) => m.features.map((f) => f.key)),
  }).baseMetadata(),
  null,
).metadata;

const ENTITIES = new Map(md.entities.map((e) => [e.key, e]));

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

export class MockCatalog {
  on = false;

  claims(path: string, method: string): boolean {
    if (!this.on || method !== 'GET') return false;
    const m = /^\/(?:meta\/(?:entities|views|forms)|e)\/([a-z_]+\.[a-z_]+)(?:\/lookup)?$/.exec(
      path,
    );
    return Boolean(m && ENTITIES.has(m[1] ?? ''));
  }

  /** `route`, except that a 404 answer for something this catalog knows gets the catalog's. */
  fallback(route: Route): Route {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (!this.claims(path, request.method())) return route;
    return new Proxy(route, {
      get: (target, prop) => {
        if (prop !== 'fulfill') {
          const value = Reflect.get(target, prop) as unknown;
          return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
        }
        return (options: Parameters<Route['fulfill']>[0] = {}) =>
          options.status === 404 ? this.handle(target, path) : target.fulfill(options);
      },
    });
  }

  handle(route: Route, path: string) {
    const key = /([a-z_]+\.[a-z_]+)(?:\/lookup)?$/.exec(path)?.[1] ?? '';
    const entity = ENTITIES.get(key);
    if (!entity) return json(route, 404, { error: { code: 'NOT_FOUND', message: key } });
    if (path.startsWith('/meta/entities/')) {
      const children = Object.fromEntries(
        entity.fields.flatMap((f) => {
          const child = f.type === 'table' && f.table ? ENTITIES.get(f.table.entity) : undefined;
          return child ? [[f.key, child]] : [];
        }),
      );
      const workflow = md.workflows.find((w) => w.entity === key);
      return json(route, 200, {
        entity,
        fieldAccess: Object.fromEntries(entity.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: true, export: true, import: true },
        children,
        workflow: workflow
          ? { key: workflow.key, stateField: workflow.stateField, states: workflow.states }
          : null,
      });
    }
    if (path.startsWith('/meta/views/')) {
      const views = md.views.filter((v) => v.entity === key);
      return json(route, 200, { views: views.length ? views : [defaultView(entity)], saved: [] });
    }
    if (path.startsWith('/meta/forms/')) {
      const form = md.forms.find((f) => f.entity === key);
      return json(route, 200, { form: form ?? defaultForm(entity), generated: !form });
    }
    if (path.endsWith('/lookup')) return json(route, 200, { data: [] });
    return json(route, 200, { data: [], meta: { page: 1, pageSize: 50, total: 0 }, titles: {} });
  }
}
