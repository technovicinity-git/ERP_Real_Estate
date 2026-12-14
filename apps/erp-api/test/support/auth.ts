// Test harness for auth: real PostgreSQL (migrations + seed), the auth service with an
// in-memory counter store and a controllable clock, and a cookie-aware client that sends
// X-CSRF-Token like @nexus/api-client does.
import { CSRF_COOKIE, CSRF_HEADER } from '@nexus/contracts';
import { hashPassword } from '@nexus/core-auth';
import type { StorageDriver } from '@nexus/core-files';
import type { AdapterDeps } from '@nexus/core-messaging';
import type { EnabledFeatures } from '@nexus/core-metadata';
import { metadataPermissions } from '@nexus/core-metadata';
import { NumberingService } from '@nexus/core-numbering';
import {
  createDb,
  type DbHandle,
  runMigrations,
  seedInstance,
  userCompanyAccess,
  users,
} from '@nexus/db';
import { ActionRunner, buildTag, effectiveMessageTemplates } from '@nexus/engine';
import type { RuntimeLicense } from '@nexus/licensing';
import type {
  AccountingService,
  FundBookService,
  PeriodEndService,
} from '@nexus/module-accounting';
import type { GroupHousingService } from '@nexus/module-group-housing';
import type { FetchLike } from '@nexus/module-payments-sslcommerz';
import type {
  AfterSaleService,
  CollectionService,
  RealEstateService,
} from '@nexus/module-real-estate';
import type { Express, Router } from 'express';
import request, { type Response } from 'supertest';

import {
  startTestDatabase,
  type TestDatabase,
} from '../../../../packages/db/test/support/postgres.js';
import { AuditQueries } from '../../src/admin/audit.js';
import type { JobsAdmin } from '../../src/admin/jobs.js';
import { AdminQueries } from '../../src/admin/queries.js';
import { UserAdminService } from '../../src/admin/user-admin-service.js';
import { createApp, type MessagingDeps } from '../../src/app.js';
import { type CounterStore, MemoryCounterStore } from '../../src/auth/counters.js';
import { InvitationService } from '../../src/auth/invitations.js';
import { AuthService } from '../../src/auth/service.js';
import type { AuthConfig } from '../../src/config.js';
import { DashboardService } from '../../src/dashboards/service.js';
import { CommentService } from '../../src/entities/comments.js';
import { EntityHookRegistry } from '../../src/entities/hooks.js';
import { EntityService } from '../../src/entities/service.js';
import { FeedbackService } from '../../src/feedback/service.js';
import type { FilesService } from '../../src/files/files-service.js';
import { Readiness } from '../../src/health.js';
import { ImportService, readImportSheet } from '../../src/imports/service.js';
import { createLogger } from '../../src/logger.js';
import { type Mailer, MemoryMailer } from '../../src/mail/mailer.js';
import { createMessaging } from '../../src/messaging/create.js';
import { MetaService } from '../../src/meta/service.js';
import { MetadataStore } from '../../src/metadata/store.js';
import { loadModules, migrationModules } from '../../src/modules/registry.js';
import { installModuleRuntimes } from '../../src/modules/runtime.js';
import { NumberSeriesAdmin } from '../../src/numbering/number-series-admin.js';
import { PrintDataRegistry } from '../../src/print/data.js';
import { PrintService } from '../../src/print/service.js';
import { RbacAdminService } from '../../src/rbac/admin-service.js';
import { AssignmentTargetRegistry } from '../../src/rbac/assignment-targets.js';
import { MemoryPermissionCache, type PermissionCache } from '../../src/rbac/cache.js';
import { moduleLabels } from '../../src/rbac/catalog.js';
import { createCatalog } from '../../src/rbac/catalog.js';
import { PermissionService } from '../../src/rbac/permission-service.js';
import { syncRoleTemplates } from '../../src/rbac/role-templates.js';
import { ReportService } from '../../src/reports/service.js';
import { SettingsService } from '../../src/settings/settings-service.js';
import { SetupService } from '../../src/setup/service.js';
import {
  type EffectRunner,
  WorkflowHookRegistry,
  WorkflowService,
} from '../../src/workflow/service.js';

export const ADMIN = { username: 'admin', password: 'Temp-admin-pass-1' };
export const SALES = { username: 'salma', email: 'salma@demo.test', password: 'Sales-pass-123' };
export const TENANT_CODE = 'demo';

export const AUTH_CONFIG: AuthConfig = {
  tenantCode: TENANT_CODE,
  idleTimeoutMinutes: 30,
  absoluteTimeoutHours: 12,
  maxFailedAttempts: 5,
  lockMinutes: 15,
  loginRatePerMinute: 10,
  apiRatePerMinute: 600,
  cookieSecure: false,
  secretKey: Buffer.alloc(32, 7),
  resetCodeTtlMinutes: 10,
  mfaIssuer: 'Nexus ERP',
  viewAsMinutes: 30,
};

export interface AuthWorld {
  pg: TestDatabase;
  owner: DbHandle;
  app: DbHandle;
  tenantId: string;
  companyId: string;
  adminId: string;
  salesId: string;
  clock: { now: Date; advanceMinutes(m: number): void };
  close(): Promise<void>;
}

export async function startAuthWorld(): Promise<AuthWorld> {
  const pg = await startTestDatabase();
  // Core + every shipped module's tables (P2-03), like a fully licensed instance.
  await runMigrations({
    connectionString: pg.ownerUrl,
    modules: migrationModules(loadModules()),
  });
  const owner = createDb({ connectionString: pg.ownerUrl });
  const app = createDb({ connectionString: pg.appUrl });
  const seeded = await seedInstance(
    owner.db,
    {
      tenant: { code: TENANT_CODE, name: 'Demo' },
      company: { code: 'DEMO', name: 'Demo Developers Ltd.' },
      admin: {
        username: ADMIN.username,
        fullName: 'System Administrator',
        password: ADMIN.password,
      },
    },
    { hashPassword },
  );
  const [sales] = await owner.db
    .insert(users)
    .values({
      tenantId: seeded.tenantId,
      username: SALES.username,
      email: SALES.email,
      fullName: 'Salma Begum',
      passwordHash: await hashPassword(SALES.password),
      locale: 'bn',
    })
    .returning({ id: users.id });
  await owner.db.insert(userCompanyAccess).values({
    tenantId: seeded.tenantId,
    userId: sales!.id,
    companyId: seeded.companyId!,
    isDefault: true,
  });
  const clock = {
    now: new Date('2026-12-02T04:00:00Z'),
    advanceMinutes(m: number) {
      this.now = new Date(this.now.getTime() + m * 60_000);
    },
  };
  return {
    pg,
    owner,
    app,
    tenantId: seeded.tenantId,
    companyId: seeded.companyId!,
    adminId: seeded.adminUserId!,
    salesId: sales!.id,
    clock,
    close: async () => {
      await app.close();
      await owner.close();
      await pg.stop();
    },
  };
}

/** A fresh Express app on the world's database (fresh counters unless given). */
export async function buildAuthApp(
  world: AuthWorld,
  options: {
    counters?: CounterStore;
    config?: Partial<AuthConfig>;
    mailer?: Mailer;
    permissionCache?: PermissionCache;
    registerRoutes?: (router: Router) => void;
    targets?: AssignmentTargetRegistry;
    jobs?: JobsAdmin;
    /** Builds the files service with the app's permissions and counters (P1-08). */
    files?: (deps: { permissions: PermissionService; counters: CounterStore }) => FilesService;
    /** Number series admin (P1-09); defaults to the catalog's document types. */
    numberSeries?: NumberSeriesAdmin | false;
    /** null: no server SMTP fallback (P1-10). */
    fallbackMailer?: null;
    /** Provider test seams: a fetch for SMS gateways, SMTP transports. */
    adapters?: AdapterDeps;
    /** The license (P2-03); default: everything on. */
    license?: EnabledFeatures;
    /** Entity hooks for generic CRUD (P2-07). */
    hooks?: EntityHookRegistry;
    /** Workflow service hooks and transition effects (P2-12/13). */
    workflowHooks?: WorkflowHookRegistry;
    effects?: EffectRunner;
    /** The runtime license service (P3-05): API guard, user limit, /auth/me state. */
    runtimeLicense?: RuntimeLicense;
    /** File storage of imports (P2-17). */
    storage?: StorageDriver;
    /** The payment gateway's HTTP calls (P8-04): tests answer for SSLCommerz. */
    paymentFetch?: FetchLike;
  } = {},
): Promise<{
  app: Express;
  service: AuthService;
  counters: CounterStore;
  mailer: Mailer;
  permissions: PermissionService;
  messaging: MessagingDeps;
  metadata: MetadataStore;
  entities: EntityService;
  settings: SettingsService;
  workflow: WorkflowService;
  accounting: AccountingService | null;
  periodEnd: PeriodEndService | null;
  fundBooks: FundBookService | null;
  groupHousing: GroupHousingService | null;
  realEstate: RealEstateService | null;
  collections: CollectionService | null;
  afterSale: AfterSaleService | null;
}> {
  const modules = loadModules(options.license);
  const counters = options.counters ?? new MemoryCounterStore(() => world.clock.now);
  const mailer = options.mailer ?? new MemoryMailer();
  const permissions = new PermissionService({
    db: world.app.db,
    catalog: createCatalog(options.license),
    cache: options.permissionCache ?? new MemoryPermissionCache(() => world.clock.now.getTime()),
    now: () => world.clock.now,
  });
  const service = await AuthService.create({
    db: world.app.db,
    counters,
    config: { ...AUTH_CONFIG, ...options.config },
    now: () => world.clock.now,
  });
  const logger = createLogger({
    logLevel: (process.env['TEST_LOG_LEVEL'] as 'silent' | undefined) ?? 'silent',
    nodeEnv: 'test',
  });
  const messaging = createMessaging({
    db: world.app.db,
    templates: createCatalog().messageTemplates,
    secretKey: AUTH_CONFIG.secretKey,
    fallbackMailer: options.fallbackMailer === null ? null : mailer,
    ...(options.adapters ? { adapters: options.adapters } : {}),
    now: () => world.clock.now,
  });
  const metadata = new MetadataStore({
    db: world.app.db,
    modules,
    checkIntervalMs: 0,
    onChange: async (tenantId, loaded) => {
      messaging.messaging.setTemplates(effectiveMessageTemplates(loaded));
      const catalog = modules.catalog(metadataPermissions(loaded.metadata));
      // As in server.ts (P9-10).
      await syncRoleTemplates({
        db: world.app.db,
        tenantId,
        templates: loaded.metadata.roleTemplates,
        catalog,
        now: () => world.clock.now,
      });
      return permissions.setCatalog(tenantId, catalog);
    },
  });
  await metadata.get(world.tenantId);
  const settings = new SettingsService(world.app.db, metadata);
  const numbering = new NumberingService({
    prefixOf: (key) => modules.catalog().documentTypes.find((d) => d.key === key)?.prefix,
    now: () => world.clock.now,
  });
  const entityHooks = options.hooks ?? new EntityHookRegistry();
  const workflowHooks = options.workflowHooks ?? new WorkflowHookRegistry();
  // The licensed modules' coded parts (accounting hooks + routes, P4-01..P4-03).
  const moduleTargets = new AssignmentTargetRegistry();
  const printData = new PrintDataRegistry();
  const runtimes = installModuleRuntimes({
    db: world.app.db,
    modules,
    entityHooks,
    workflowHooks,
    numbering,
    settings: (tenantId) => settings.values(tenantId),
    // A test that brings its own registry (fake providers) keeps it; otherwise the modules'.
    ...(options.targets ? {} : { targets: moduleTargets }),
    messages: messaging.messaging,
    printData,
    invitations: new InvitationService(service),
    ...(options.storage
      ? {
          sheets: (req, fileId) => readImportSheet(req, world.app.db, options.storage!, fileId),
        }
      : {}),
    secretKey: AUTH_CONFIG.secretKey,
    ...(options.paymentFetch ? { paymentFetch: options.paymentFetch } : {}),
    publicKit: {
      inTenant: (fn) => service.inTenant(fn),
      hit: async (key, windowSeconds) => (await counters.hit(key, windowSeconds)).count,
      meta: (req) => ({
        ip: req.ip ?? 'unknown',
        userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
        requestId: req.ctx?.requestId ?? null,
      }),
    },
  });
  const entities = new EntityService({
    db: world.app.db,
    metadata,
    hooks: entityHooks,
    settings: (tenantId) => settings.values(tenantId),
    numbering,
  });
  const actionRunner = new ActionRunner({
    messaging: messaging.messaging,
    notifications: messaging.notifications,
  });
  const workflow = new WorkflowService({
    entities,
    hooks: workflowHooks,
    effects:
      options.effects ??
      (async ({ repo, model, recordId, record, actions, depth }) => {
        await actionRunner.run(
          {
            repo,
            models: await entities.models(repo.tenantId),
            model,
            recordId,
            record,
            depth,
            today: '2026-12-02',
          },
          actions,
        );
      }),
    now: () => world.clock.now,
  });
  const reportService = new ReportService(entities);
  const app = createApp({
    ...(options.runtimeLicense
      ? { license: options.runtimeLicense, build: () => buildTag(options.runtimeLicense!) }
      : {}),
    logger,
    readiness: new Readiness(),
    modules,
    workflow,
    entities: { service: entities, comments: new CommentService(entities) },
    setup: new SetupService({
      db: world.app.db,
      entities,
      documentTypes: () => createCatalog(options.license).documentTypes,
      now: () => world.clock.now,
    }),
    feedback: new FeedbackService({
      db: world.app.db,
      flags: (tenantId) => settings.flags(tenantId),
    }),
    print: new PrintService(entities, printData),
    ...(options.storage ? { imports: new ImportService(entities, options.storage) } : {}),
    reports: reportService,
    dashboards: new DashboardService(entities, reportService),
    meta: {
      service: new MetaService({ db: world.app.db, metadata, entities, settings }),
      settings,
    },
    auth: {
      service,
      counters,
      permissions,
      messaging,
    },
    admin: {
      queries: new AdminQueries(world.app.db, permissions, moduleLabels(), () => world.clock.now),
      rbac: new RbacAdminService(
        world.app.db,
        permissions,
        () => world.clock.now,
        messaging.notifications.changeDecisionNotifier(),
      ),
      users: new UserAdminService(
        world.app.db,
        permissions,
        () => world.clock.now,
        options.runtimeLicense ? () => options.runtimeLicense!.limit('namedUsers') : undefined,
      ),
      audit: new AuditQueries(world.app.db, () => world.clock.now),
      targets: options.targets ?? moduleTargets,
      ...(options.jobs ? { jobs: options.jobs } : {}),
      now: () => world.clock.now,
    },
    ...(options.files ? { files: options.files({ permissions, counters }) } : {}),
    ...(options.numberSeries === false
      ? {}
      : {
          numberSeries:
            options.numberSeries ??
            new NumberSeriesAdmin(
              world.app.db,
              createCatalog().documentTypes,
              () => world.clock.now,
            ),
        }),
    trustProxy: 'loopback', // supertest connects from 127.0.0.1; X-Forwarded-For sets req.ip
    publicRoutes: runtimes.publicRouter,
    registerRoutes: (router) => {
      router.get('/probe', (req, res) => {
        res.json({ user: req.ctx.user, companyId: req.ctx.companyId });
      });
      router.post('/probe', (_req, res) => {
        res.json({ ok: true });
      });
      router.use(runtimes.router);
      options.registerRoutes?.(router);
    },
  });
  return {
    app,
    accounting: runtimes.accounting,
    periodEnd: runtimes.periodEnd,
    fundBooks: runtimes.fundBooks,
    groupHousing: runtimes.groupHousing,
    realEstate: runtimes.realEstate,
    collections: runtimes.collections,
    afterSale: runtimes.afterSale,
    service,
    counters,
    mailer,
    permissions,
    messaging,
    metadata,
    entities,
    settings,
    workflow,
  };
}

/** Browser-like client: keeps cookies, echoes the CSRF cookie in X-CSRF-Token. */
export class Browser {
  readonly cookies = new Map<string, string>();
  ip = '203.0.113.7';

  constructor(private readonly app: Express) {}

  private remember(res: Response) {
    const set = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const line of set ?? []) {
      const [pair] = line.split(';');
      const index = pair!.indexOf('=');
      const name = pair!.slice(0, index);
      const value = decodeURIComponent(pair!.slice(index + 1));
      const cleared = /expires=Thu, 01 Jan 1970/i.test(line) || value === '';
      if (cleared) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  private cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
  }

  async get(path: string, headers: Record<string, string> = {}): Promise<Response> {
    const res = await request(this.app)
      .get(`/api/v1${path}`)
      .set({ Cookie: this.cookieHeader(), 'X-Forwarded-For': this.ip, ...headers });
    return this.remember(res);
  }

  async post(
    path: string,
    body: object = {},
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const csrf = this.cookies.get(CSRF_COOKIE);
    const res = await request(this.app)
      .post(`/api/v1${path}`)
      .set({
        Cookie: this.cookieHeader(),
        'X-Forwarded-For': this.ip,
        ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
        ...headers,
      })
      .send(body);
    return this.remember(res);
  }

  /** Any unsafe method, with the CSRF header like @nexus/api-client sends it. */
  async send(
    method: 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const csrf = this.cookies.get(CSRF_COOKIE);
    const req = request(this.app)
      [method](`/api/v1${path}`)
      .set({
        Cookie: this.cookieHeader(),
        'X-Forwarded-For': this.ip,
        ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
        ...headers,
      });
    return this.remember(await (body === undefined ? req : req.send(body)));
  }

  put(path: string, body: object = {}): Promise<Response> {
    return this.send('put', path, body);
  }

  patch(path: string, body: object = {}): Promise<Response> {
    return this.send('patch', path, body);
  }

  delete(path: string): Promise<Response> {
    return this.send('delete', path);
  }

  /** POSTs a raw file body (role import, P1-04c). */
  async upload(path: string, data: Buffer, contentType: string): Promise<Response> {
    const csrf = this.cookies.get(CSRF_COOKIE);
    const res = await request(this.app)
      .post(`/api/v1${path}`)
      .set({
        Cookie: this.cookieHeader(),
        'X-Forwarded-For': this.ip,
        'Content-Type': contentType,
        ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
      })
      // superagent would JSON-encode a Buffer; send JSON files as their text, like a browser.
      .send(contentType.includes('json') ? data.toString('utf8') : data);
    return this.remember(res);
  }

  /** GETs a file; `body` is the raw bytes (Buffer). */
  async download(path: string): Promise<Response> {
    const res = await request(this.app)
      .get(`/api/v1${path}`)
      .set({ Cookie: this.cookieHeader(), 'X-Forwarded-For': this.ip })
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
    return this.remember(res);
  }

  /** GET /auth/csrf then POST /auth/login — what the login page does. */
  async login(username: string, password: string): Promise<Response> {
    await this.get('/auth/csrf');
    return this.post('/auth/login', { username, password });
  }
}
