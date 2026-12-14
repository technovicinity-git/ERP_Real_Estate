// erp-worker entry point: `pnpm --filter @nexus/erp-worker dev` (watch) or `start` (built).
import { LocalStorageDriver } from '@nexus/core-files';
import { IntegrationSecretBox, SmtpAdapter } from '@nexus/core-messaging';
import { NumberingService } from '@nexus/core-numbering';
import { PdfRenderer } from '@nexus/core-print/pdf';
import { createDb } from '@nexus/db';
import {
  ActionRunner,
  AutomationContextRegistry,
  AutomationEngine,
  effectiveMessageTemplates,
  fileLoader,
  importFileLoader,
  installedPackageVerifier,
  installLicenseWriteGuard,
  loadRuntimeLicense,
  MessagingService,
  MetadataStore,
  modulesForLicense,
  NotificationService,
  pdfInfo,
  reportIntegrity,
  startIntegrityChecks,
  workflowSubmitted,
} from '@nexus/engine';
import { licenseKeys } from '@nexus/licensing';
import {
  AccountingService,
  BankingService,
  FundBookService,
  PeriodEndService,
} from '@nexus/module-accounting';
import { coreAdminPublic } from '@nexus/module-core-admin';
import { CrmService } from '@nexus/module-crm';
import {
  ExecutionService,
  FundingService,
  GROUP_HOUSING_AUTOMATION_EVENTS,
  GroupHousingNoticeService,
  GroupHousingService,
  PlanningService,
  ProjectFunds,
  ReplacementService,
} from '@nexus/module-group-housing';
import {
  AttendanceService,
  LeaveService,
  PayrollService,
  SalaryService,
} from '@nexus/module-hr-payroll';
import {
  AfterSaleService,
  AUTOMATION_EVENTS,
  BookingService,
  CollectionService,
  NoticeService,
  RealEstateService,
  RentalService,
} from '@nexus/module-real-estate';
import { sql } from 'drizzle-orm';

import { loadWorkerConfig, type WorkerConfig } from './config.js';
import { createLogger } from './logger.js';
import { createCatalog, createRegistry } from './registry.js';
import { createSettingsReader } from './settings.js';
import { startWorker } from './worker.js';

// Startup in an async function, not top-level await: release builds are CommonJS bundles
// compiled to V8 bytecode (docs/05 §2.1, P9-01).
async function main(): Promise<void> {
  const SHUTDOWN_TIMEOUT_MS = 30_000;

  let config: WorkerConfig;
  try {
    config = loadWorkerConfig();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }

  const logger = createLogger(config);
  const database = createDb({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    onPoolError: (err) => logger.warn({ err }, 'Idle database connection failed'),
  });

  // V1: one tenant per instance (02 §5), found through the SECURITY DEFINER lookup.
  const { rows } = await database.db.execute<{ id: string | null }>(
    sql`select public.instance_tenant_id(${config.tenantCode}) as id`,
  );
  const tenantId = rows[0]?.id;
  if (!tenantId) {
    logger.fatal({ tenantCode: config.tenantCode }, 'Tenant not found or not active');
    process.exit(1);
  }

  // BullMQ workers need blocking commands: no per-request retry limit.
  const url = new URL(config.valkeyUrl);
  const connection = {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    maxRetriesPerRequest: null,
  };

  const secrets = new IntegrationSecretBox(config.secretKey);
  // The server's SMTP (env) while the client has no e-mail provider of their own.
  const emailFallback = new SmtpAdapter(
    {
      host: config.mail.host,
      port: config.mail.port,
      security: config.mail.secure ? 'tls' : 'none',
      username: config.mail.user ?? '',
      fromAddress: config.mail.from.address,
      fromName: config.mail.from.name,
    },
    config.mail.pass ? { password: config.mail.pass } : {},
  );

  // Automations (P2-13): the effective metadata (licensed modules + the installed package), the
  // actions (messages through the client's providers, notifications), the engine.
  // The license (P3-05): invalid → don't start; read-only → business writes refused at the
  // repository; every job checks it first.
  const production = config.nodeEnv === 'production';
  const license = await loadRuntimeLicense({
    db: database.db,
    stateDir: config.license.stateDir,
    domain: config.license.domain,
    production,
  });
  if (license.status().state === 'invalid') {
    logger.fatal({ license: license.status() }, 'No valid license — refusing to start');
    process.exit(1);
  }
  installLicenseWriteGuard(license);
  // Integrity self-check (05 §6, P9-02): this bundle's files against the signed manifest.
  await startIntegrityChecks({
    db: database.db,
    component: 'erp-worker',
    production,
    onResult: (r) => {
      if (r.status === 'failed') logger.warn({ problems: r.problems }, 'Integrity check failed');
    },
  });
  setInterval(
    () =>
      void license
        .refresh()
        .catch((err: unknown) => logger.error({ err }, 'License refresh failed')),
    60_000,
  ).unref();
  const modules = modulesForLicense(license);
  const messaging = new MessagingService({
    db: database.db,
    templates: modules.catalog().messageTemplates,
    secrets,
    emailFallback,
  });
  const metadata = new MetadataStore({
    db: database.db,
    modules,
    onChange: (_tenant, loaded) => messaging.setTemplates(effectiveMessageTemplates(loaded)),
    // Licensed installs use the signed copy of each package (05 §6, P9-02).
    verify: installedPackageVerifier(license, licenseKeys(production)),
    onIntegrity: (ok, problems) => reportIntegrity(database.db, 'metadata', ok, problems),
  });
  // Values modules add to automation runs (customer phone, dues…; P5-17), registered below.
  const automationContext = new AutomationContextRegistry();
  const automations = new AutomationEngine({
    db: database.db,
    metadata,
    context: automationContext,
    // The client's setting values (reminder days…), not only the package defaults.
    settings: (tenantId) => settingsOf(tenantId),
    runner: new ActionRunner({
      messaging,
      notifications: new NotificationService(database.db, messaging),
    }),
    log: logger,
  });

  // Same storage as erp-api (FILES_DIR); Chromium for PDFs (P2-14), started on the first print.
  const storage = new LocalStorageDriver(config.filesDir);
  // Every PDF carries the instance build watermark in its document information (05 §7, P9-03).
  const pdf = new PdfRenderer(undefined, () => pdfInfo(license));
  // Document numbers of imported records (P2-17), same series as the API.
  const numbering = new NumberingService({
    prefixOf: (key) => modules.catalog().documentTypes.find((d) => d.key === key)?.prefix,
  });

  // Monthly depreciation (P4-08): the same accounting service as erp-api, numbering included.
  const accounting = modules.loaded.some((m) => m.key === 'accounting')
    ? new AccountingService({
        numbering,
        mappingKeys: () =>
          modules.loaded.flatMap((m) => m.accountMappings.map((a) => ({ ...a, module: m.key }))),
        documentTypes: () =>
          modules.catalog().documentTypes.filter((d) => d.module === 'accounting'),
      })
    : undefined;
  const depreciation = accounting
    ? {
        periodEnd: new PeriodEndService(accounting),
        enabled: () => modules.hasFeature('accounting.fixed_assets'),
      }
    : undefined;
  // Unit holds that ran out (P5-06): released every 5 minutes, units back on offer.
  const crm =
    modules.loaded.some((m) => m.key === 'crm') &&
    modules.loaded.some((m) => m.key === 'real_estate')
      ? new CrmService({ coreAdmin: coreAdminPublic })
      : undefined;
  const realEstate = modules.loaded.some((m) => m.key === 'real_estate')
    ? new RealEstateService({ coreAdmin: coreAdminPublic })
    : undefined;
  const holdExpiry = realEstate ? { service: realEstate } : undefined;
  // Customer advances applied to dues that fell due (P5-10), daily.
  const banking = accounting ? new BankingService(accounting) : undefined;
  const settingsOf = createSettingsReader(database.db, metadata);
  // Leave balances (P7-02): recomputed daily, so yearly and monthly accrual stay current; earned
  // leave counts the days worked from attendance (P7-03), as in erp-api.
  // Payroll runs (P7-05) are computed here: salaries, attendance and leave as in erp-api.
  const hr = modules.loaded.some((m) => m.key === 'hr_payroll')
    ? (() => {
        const settings = { settings: (tenantId: string) => settingsOf(tenantId) };
        const leave = new LeaveService(settings);
        const attendance = new AttendanceService({ leave, ...settings });
        leave.useServiceDays((repo, emp, year, asOf) =>
          attendance.serviceDays(repo, emp, year, asOf),
        );
        const salaries = new SalaryService({ numbering, ...settings });
        const payroll = new PayrollService({
          attendance,
          salaries,
          ...settings,
          hasFeature: (key) => modules.hasFeature(key),
        });
        return { leave, payroll };
      })()
    : undefined;
  const leaveAccrual = hr
    ? { leave: hr.leave, enabled: () => modules.hasFeature('hr_payroll.leave') }
    : undefined;
  const collectionsForJobs =
    realEstate && accounting && banking
      ? new CollectionService(realEstate, new BookingService(realEstate, { numbering }), {
          accounting,
          numbering,
          settings: settingsOf,
          cheques: {
            receive: async (repo, input) => {
              const c = await banking.receive(repo, input);
              return { id: c.id, voucherId: c.voucherId };
            },
            cancel: async (repo, chequeId, reason, date) => {
              const c = await banking.one(repo, chequeId);
              await banking.cancel(repo, chequeId, { reason, date, version: c.version });
            },
          },
        })
      : undefined;
  const advanceApply = collectionsForJobs ? { collections: collectionsForJobs } : undefined;
  // Late fees for the month before (P5-11), daily; nothing while the setting is "none".
  const lateFees =
    realEstate && accounting && collectionsForJobs
      ? {
          afterSale: new AfterSaleService(
            realEstate,
            new BookingService(realEstate, { numbering }),
            collectionsForJobs,
            { accounting, settings: settingsOf },
          ),
        }
      : undefined;

  // Reminders and notices of the default automations (P5-17): their facts per entity.
  if (collectionsForJobs) {
    const notices = new NoticeService({ collections: collectionsForJobs });
    for (const [entity, provider] of Object.entries(notices.automationContext()))
      automationContext.register(entity, (repo, id) => provider(repo, id));
  }
  // Group housing reminders (P5b-13): member, project and dues per roster row.
  const groupHousingLoaded = modules.loaded.some((m) => m.key === 'group_housing');
  if (groupHousingLoaded)
    for (const [entity, provider] of Object.entries(
      new GroupHousingNoticeService().automationContext(),
    ))
      automationContext.register(entity, (repo, id) => provider(repo, id));
  // Events automations can react to: approval requests (any workflow) and the modules' own.
  const automationEvents = [
    workflowSubmitted,
    ...(realEstate ? AUTOMATION_EVENTS : []),
    ...(groupHousingLoaded ? GROUP_HOUSING_AUTOMATION_EVENTS : []),
  ];

  // Monthly rent invoices of active leases (P5-15), daily; only with the rental feature on.
  const rentInvoices =
    realEstate && accounting
      ? {
          rental: new RentalService(realEstate, { accounting, numbering }),
          enabled: () => modules.hasFeature('real_estate.rental'),
        }
      : undefined;

  // Joint accounts of group projects reconciled daily (P5b-08); only with the funding feature on.
  const reconcileFunding =
    accounting && modules.loaded.some((m) => m.key === 'group_housing')
      ? (() => {
          const gh = new GroupHousingService({ parties: coreAdminPublic, numbering });
          const funds = new ProjectFunds({
            accounting,
            fundBooks: new FundBookService(accounting, numbering),
          });
          const planning = new PlanningService(gh, funds);
          return {
            funding: new FundingService(gh, funds, planning, numbering),
            // The funding look-ahead runs with it (tasks soon due without funds; P5b-13).
            execution: new ExecutionService(gh, funds, planning),
            enabled: () => modules.hasFeature('group_housing.funding'),
            replacements: new ReplacementService(gh, funds, planning, numbering),
          };
        })()
      : undefined;
  // Defaulters flagged daily (P5b-10); only with the replacement feature on.
  const flagDefaulters = reconcileFunding
    ? {
        replacements: reconcileFunding.replacements,
        enabled: () => modules.hasFeature('group_housing.replacement'),
      }
    : undefined;

  const worker = await startWorker({
    license,
    db: database.db,
    tenantId,
    connection,
    registry: createRegistry(
      database.db,
      // Attachments of scheduled-report e-mails come from file storage (P2-15).
      { secrets, emailFallback, loadFile: fileLoader(database.db, storage, tenantId) },
      automations,
      {
        db: database.db,
        metadata,
        storage,
        pdf,
      },
      {
        db: database.db,
        metadata,
        storage,
        loadFile: importFileLoader(database.db, storage),
        issueNumber: (tx, input) => numbering.next(tx, input),
      },
      crm,
      automationEvents,
      hr?.payroll,
    ),
    // Same storage as erp-api (FILES_DIR): the orphan purge deletes their bytes (P1-08).
    catalog: createCatalog(
      storage,
      automations,
      {
        db: database.db,
        metadata,
        storage,
        messaging,
        pdf,
      },
      depreciation,
      holdExpiry,
      advanceApply,
      lateFees,
      rentInvoices,
      reconcileFunding,
      flagDefaulters,
      leaveAccrual,
    ),
    logger,
    concurrency: config.concurrency,
    relayIntervalMs: config.relayIntervalMs,
  });

  function shutdown(signal: NodeJS.Signals): void {
    logger.info({ signal }, 'erp-worker shutting down (finishing running jobs)');
    setTimeout(() => {
      logger.error('Forced exit: jobs did not finish in time');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();
    worker
      .stop()
      .then(() => pdf.close())
      .then(() => database.close())
      .then(() => {
        logger.info('erp-worker stopped');
        process.exit(0);
      })
      .catch((err: unknown) => {
        logger.error({ err }, 'Shutdown failed');
        process.exit(1);
      });
  }

  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

void main();
