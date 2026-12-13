// Coded parts of the licensed modules (docs/02 §2 "routes / services / hooks", P4-01..P4-03): each
// module's entity hooks and workflow service hooks go into the engine's registries, its action
// routes under /api/v1, and its public service is returned for the other modules. Only modules
// whose code loads (licensed, active or read-only) are installed.
import { AppError } from '@nexus/contracts';
import { IntegrationSecretBox } from '@nexus/core-messaging';
import type { ModuleSet } from '@nexus/core-metadata';
import { amountInWords } from '@nexus/core-print';
import { companies, type Database, withTenant } from '@nexus/db';
import {
  accountingHooks,
  accountingRoutes,
  AccountingService,
  bankingRoutes,
  BankingService,
  fundBookRoutes,
  FundBookService,
  type NumberIssuer,
  periodEndRoutes,
  PeriodEndService,
  type RouteKit,
} from '@nexus/module-accounting';
import { bdHooks, bdRoutes, BdService, CERTIFICATE_PRINT } from '@nexus/module-bd-compliance';
import { coreAdminPublic } from '@nexus/module-core-admin';
import {
  crmHooks,
  crmPublicRoutes,
  crmRoutes,
  CrmService,
  type PublicKit,
} from '@nexus/module-crm';
import {
  ExecutionService,
  FundingService,
  groupHousingHooks,
  groupHousingRoutes,
  GroupHousingService,
  GroupProjectService,
  LotteryService,
  PlanningService,
  PortalService,
  ProjectFunds,
  ReplacementService,
  UnitSaleService,
} from '@nexus/module-group-housing';
import {
  AttendanceService,
  EmployeeService,
  hrHooks,
  hrRoutes,
  LeaveService,
  PayrollService,
  PAYSLIP_PRINT,
  type PayslipMessagePort,
  SalaryService,
  type SheetReader,
} from '@nexus/module-hr-payroll';
import {
  inventoryHooks,
  inventoryRoutes,
  MovementService,
  OpeningService,
  StockService,
} from '@nexus/module-inventory';
import {
  type FetchLike,
  paymentHooks,
  paymentPublicRoutes,
  paymentRoutes,
  PaymentService,
} from '@nexus/module-payments-sslcommerz';
import {
  BillService,
  ORDER_PRINT,
  purchaseHooks,
  purchaseRoutes,
  PurchaseService,
  ReceiptService,
  RUNNING_BILL_PRINT,
  settingsWithholding,
  type WithholdingProvider,
  WorkOrderService,
} from '@nexus/module-purchase';
import {
  AfterSaleService,
  BookingService,
  type ChequePort,
  CollectionService,
  CommissionService,
  ConstructionService,
  type MessagePort,
  NoticeService,
  projectAssignmentTargets,
  realEstateHooks,
  realEstateRoutes,
  RealEstateService,
  RentalService,
  type RouteKit as RealEstateRouteKit,
  SaleService,
  salesPrintTemplates,
} from '@nexus/module-real-estate';
import {
  INVOICE_PRINT,
  RECEIPT_PRINT,
  salesHooks,
  salesRoutes,
  SalesService,
  SettlementService,
} from '@nexus/module-sales';
import { eq } from 'drizzle-orm';
import { type RequestHandler, Router } from 'express';

import type { InvitationService } from '../auth/invitations.js';
import type { EntityHookRegistry } from '../entities/hooks.js';
import { validated } from '../middleware/validate.js';
import { portalAccessRoutes, PortalAccessService } from '../portal/access.js';
import type { PrintDataRegistry } from '../print/data.js';
import type { AssignmentTargetRegistry } from '../rbac/assignment-targets.js';
import { requirePermission } from '../rbac/http.js';
import { inTransaction } from '../repo-context.js';
import type { WorkflowHookRegistry } from '../workflow/service.js';

export interface ModuleRuntimeDeps {
  db: Database;
  modules: ModuleSet;
  entityHooks: EntityHookRegistry;
  workflowHooks: WorkflowHookRegistry;
  numbering: NumberIssuer;
  /** Settings in force for a tenant (module settings such as the hold length). */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** Data-assignment targets the modules provide (real_estate: projects). */
  targets?: AssignmentTargetRegistry;
  /** Plumbing of the sessionless endpoints under /api/v1/public (crm web capture). */
  publicKit?: PublicKit;
  /** Queues SMS/e-mail through the client's providers (Send reminder P5-17, payslips P7-05). */
  messages?: MessagePort & PayslipMessagePort;
  /** Data modules add to their print templates (statement, agreement…, P5-17). */
  printData?: PrintDataRegistry;
  /** Portal invitations (P5b-12): the office invites members to the portal. */
  invitations?: InvitationService;
  /** Reads an uploaded CSV/XLSX for modules' own imports (attendance, P7-03). */
  sheets?: SheetReader;
  /** AUTH_SECRET_KEY: payment gateway secrets are sealed under a key derived from it (P8-04). */
  secretKey?: Buffer;
  /** Test seam: the payment gateway's HTTP calls (SSLCommerz). */
  paymentFetch?: FetchLike;
}

export interface ModuleRuntimes {
  /** Mount under /api/v1 (`registerRoutes`). */
  router: Router;
  /** Mount under /api/v1/public, before session auth and CSRF (`publicRoutes`). */
  publicRouter: Router;
  accounting: AccountingService | null;
  banking: BankingService | null;
  periodEnd: PeriodEndService | null;
  fundBooks: FundBookService | null;
  groupHousing: GroupHousingService | null;
  realEstate: RealEstateService | null;
  bookings: BookingService | null;
  sales: SaleService | null;
  collections: CollectionService | null;
  afterSale: AfterSaleService | null;
  commissions: CommissionService | null;
  construction: ConstructionService | null;
  rental: RentalService | null;
  crm: CrmService | null;
  stock: StockService | null;
  purchase: PurchaseService | null;
  /** Sales — general (P7-06): invoices, credit notes and customer receipts. */
  invoicing: SalesService | null;
  /** BD compliance (P8-01, P8-03): VAT and withholding rates, challans, certificates. */
  compliance: BdService | null;
  /** Online payments (P8-04, P8-05): links, the gateway, settlements. */
  payments: PaymentService | null;
}

/** Receipts' cheques go through accounting's cheque register (P5-10). */
function chequePort(banking: BankingService): ChequePort {
  return {
    async receive(repo, input) {
      const c = await banking.receive(repo, input);
      return { id: c.id, voucherId: c.voucherId };
    },
    async cancel(repo, chequeId, reason, date) {
      const c = await banking.one(repo, chequeId);
      await banking.cancel(repo, chequeId, { reason, date, version: c.version });
    },
  };
}

function requireAnyPermission(keys: readonly string[]): RequestHandler {
  return async (req, _res, next) => {
    for (const key of keys) if (await req.ctx.can(key)) return next();
    throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
  };
}

export function routeKit(db: Database): RouteKit & RealEstateRouteKit {
  return {
    requirePermission: (key) => requirePermission(key),
    requireAnyPermission,
    validated: (schemas, handler) =>
      validated(schemas, (input, _ctx, req, res) =>
        handler(input as Parameters<typeof handler>[0], req, res),
      ),
    transaction: (req, permission, fn) =>
      inTransaction(req, db, permission ? { permission } : {}, fn),
    fiscalYearStart: async (req) => {
      const companyId = req.ctx.companyId;
      if (!companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
      const [row] = await withTenant({ db, tenantId: req.ctx.tenantId! }, (tx) =>
        tx
          .select({ m: companies.fiscalYearStart })
          .from(companies)
          .where(eq(companies.id, companyId)),
      );
      if (!row) throw new AppError('NOT_FOUND', 'Company not found');
      return row.m;
    },
    can: (req, key) => req.ctx.can(key),
  };
}

export function installModuleRuntimes(deps: ModuleRuntimeDeps): ModuleRuntimes {
  const router = Router();
  const publicRouter = Router();
  let crm: CrmService | null = null;
  let accounting: AccountingService | null = null;
  let banking: BankingService | null = null;
  let periodEnd: PeriodEndService | null = null;
  let fundBooks: FundBookService | null = null;
  let realEstate: RealEstateService | null = null;
  let bookings: BookingService | null = null;
  let sales: SaleService | null = null;
  let collections: CollectionService | null = null;
  let afterSale: AfterSaleService | null = null;
  let commissions: CommissionService | null = null;
  let construction: ConstructionService | null = null;
  let rental: RentalService | null = null;
  let notices: NoticeService | null = null;
  let groupHousing: GroupHousingService | null = null;
  let stock: StockService | null = null;
  let purchase: PurchaseService | null = null;
  let invoicing: SalesService | null = null;
  let compliance: BdService | null = null;
  let payments: PaymentService | null = null;
  // Purchase's bills and running bills take their VDS / TDS from BD compliance when loaded.
  let bills: BillService | null = null;
  let workOrders: WorkOrderService | null = null;
  const loaded = new Set(deps.modules.loaded.map((m) => m.key));

  if (loaded.has('accounting')) {
    accounting = new AccountingService({
      numbering: deps.numbering,
      mappingKeys: () =>
        deps.modules.loaded.flatMap((m) => m.accountMappings.map((a) => ({ ...a, module: m.key }))),
      documentTypes: () =>
        deps.modules.catalog().documentTypes.filter((d) => d.module === 'accounting'),
    });
    periodEnd = new PeriodEndService(accounting);
    const hooks = accountingHooks(
      accounting,
      {
        mappingKeys: () =>
          deps.modules.loaded.flatMap((m) =>
            m.accountMappings.map((a) => ({ ...a, module: m.key })),
          ),
      },
      periodEnd,
    );
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    banking = new BankingService(accounting);
    const kit = routeKit(deps.db);
    router.use(accountingRoutes(accounting, kit));
    router.use(bankingRoutes(banking, kit));
    router.use(periodEndRoutes(periodEnd, kit));
    fundBooks = new FundBookService(accounting, deps.numbering);
    router.use(fundBookRoutes(fundBooks, kit));
  }

  if (loaded.has('real_estate')) {
    realEstate = new RealEstateService({
      coreAdmin: coreAdminPublic,
      ...(deps.settings ? { settings: deps.settings } : {}),
    });
    bookings = new BookingService(realEstate, {
      numbering: deps.numbering,
      amountInWords,
      ...(deps.settings ? { settings: deps.settings } : {}),
    });
    const bk = bookings;
    for (const [key, hook] of Object.entries(realEstateHooks(realEstate, bk)))
      deps.entityHooks.register(key, hook);
    deps.workflowHooks.register('real_estate.booking.confirm', (ctx) => bk.onConfirm(ctx));
    deps.workflowHooks.register('real_estate.booking.cancel', (ctx) => bk.onCancel(ctx));
    if (accounting && banking) {
      // Sales and money receipts post through accounting (real_estate depends on it).
      const col = new CollectionService(realEstate, bk, {
        accounting,
        cheques: chequePort(banking),
        numbering: deps.numbering,
        amountInWords,
        ...(deps.settings ? { settings: deps.settings } : {}),
      });
      const sl = new SaleService(realEstate, bk, col, { numbering: deps.numbering });
      const after = new AfterSaleService(realEstate, bk, col, {
        accounting,
        ...(deps.settings ? { settings: deps.settings } : {}),
      });
      sl.useAfter((repo, saleId, bookingId) => after.afterOf(repo, saleId, bookingId));
      accounting.onChequeChange((repo, change) => col.onCheque(repo, change));
      deps.workflowHooks.register('real_estate.booking.convert', (ctx) => sl.onConvert(ctx));
      deps.workflowHooks.register('real_estate.waiver.apply', (ctx) => after.onWaiverApply(ctx));
      deps.workflowHooks.register('real_estate.cancellation.approve', (ctx) =>
        after.onCancellationApprove(ctx),
      );
      deps.workflowHooks.register('real_estate.transfer.approve', (ctx) =>
        after.onTransferApprove(ctx),
      );
      deps.workflowHooks.register('real_estate.handover.complete', (ctx) =>
        after.onHandoverComplete(ctx),
      );
      // Agents & commissions (P5-13): earned as the booking, sale and payments move on.
      const com = new CommissionService(realEstate, col, { accounting });
      bk.onConfirmed((repo, id) => com.onBookingConfirmed(repo, id));
      bk.onCancelled((repo, id) => com.onCancelled(repo, id));
      sl.onSaleMade((repo, bookingId, saleId) => com.onSaleMade(repo, bookingId, saleId));
      col.onReceived((repo, id) => com.onCollection(repo, id));
      after.onCancelled((repo, id) => com.onCancelled(repo, id));
      commissions = com;
      construction = new ConstructionService(realEstate, bk, { accounting });
      // Rental (P5-15): leases billed monthly, rent receipts.
      rental = new RentalService(realEstate, { accounting, numbering: deps.numbering });
      collections = col;
      sales = sl;
      afterSale = after;
      // Reminders and the sales prints' data (P5-17).
      notices = new NoticeService({
        collections: col,
        sales: sl,
        bookings: bk,
        ...(deps.messages ? { messages: deps.messages } : {}),
      });
      const n = notices;
      for (const t of salesPrintTemplates)
        deps.printData?.register(t.key, (req, input) =>
          inTransaction(req, deps.db, {}, (repo) =>
            n.printData(repo, t.key, input.id, input.record),
          ),
        );
    }
    router.use(
      realEstateRoutes(
        realEstate,
        routeKit(deps.db),
        bk,
        sales && collections
          ? {
              sales,
              collections,
              ...(afterSale ? { afterSale } : {}),
              ...(commissions ? { commissions } : {}),
              ...(construction ? { construction } : {}),
              ...(rental ? { rental } : {}),
              ...(notices ? { notices } : {}),
            }
          : undefined,
      ),
    );
    deps.targets?.register(projectAssignmentTargets);
  }

  if (loaded.has('crm')) {
    crm = new CrmService({ coreAdmin: coreAdminPublic });
    for (const [key, hook] of Object.entries(crmHooks(crm))) deps.entityHooks.register(key, hook);
    router.use(crmRoutes(crm, routeKit(deps.db)));
    if (deps.publicKit) publicRouter.use(crmPublicRoutes(crm, deps.publicKit));
  }

  if (loaded.has('inventory')) {
    // Items, warehouses and the stock ledger (P6-01, P6-02); opening stock, issues to projects,
    // transfers, adjustments and stock counts (P6-05) post through accounting (inventory
    // depends on it).
    stock = new StockService();
    const openings = accounting
      ? new OpeningService(stock, { accounting, numbering: deps.numbering })
      : undefined;
    const movements = accounting ? new MovementService(stock, { accounting }) : undefined;
    const hooks = inventoryHooks(stock, openings, movements);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    router.use(inventoryRoutes(stock, routeKit(deps.db), movements));
  }

  if (loaded.has('hr_payroll')) {
    // Org structure, employees with a linked party and lifecycle events (P7-01); holidays,
    // leave types, balances and applications (P7-02); attendance imports and corrections, the
    // payroll summary, earned leave from days worked (P7-03); salary components, structures and
    // employees' salaries, increments making the next salary (P7-04); payroll runs (P7-05).
    const employees = new EmployeeService({ parties: coreAdminPublic, numbering: deps.numbering });
    const settings = deps.settings ? { settings: deps.settings } : {};
    const leave = new LeaveService(settings);
    const attendance = new AttendanceService({ leave, ...settings });
    leave.useServiceDays((repo, emp, year, asOf) => attendance.serviceDays(repo, emp, year, asOf));
    const salaries = new SalaryService({ numbering: deps.numbering, ...settings });
    // Payroll runs (P7-05): computed by the worker, posted and paid through accounting (hr
    // depends on it), payslips e-mailed through the client's providers.
    const payroll = new PayrollService({
      attendance,
      salaries,
      accounting: accounting ?? undefined,
      costCenters: coreAdminPublic,
      numbering: deps.numbering,
      settings: deps.settings,
      messages: deps.messages,
      hasFeature: (key) => deps.modules.hasFeature(key),
    });
    const hooks = hrHooks(employees, leave, attendance, salaries, payroll);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    deps.printData?.register(PAYSLIP_PRINT, (req, input) =>
      inTransaction(req, deps.db, {}, (repo) => payroll.payslipPrintData(repo, input.id)),
    );
    router.use(
      hrRoutes(
        { employees, leave, attendance, salaries, payroll, sheets: deps.sheets },
        routeKit(deps.db),
      ),
    );
  }

  if (loaded.has('purchase') && stock) {
    // Requisitions → quotations → comparative statements → purchase orders, each approved
    // through its workflow (P6-03); items, units and warehouses come from inventory. Goods
    // receipts and supplier bills post to stock and the books (P6-04; purchase depends on
    // accounting).
    const p = new PurchaseService({
      inventory: stock,
      parties: coreAdminPublic,
      numbering: deps.numbering,
    });
    purchase = p;
    const receivingDeps = accounting
      ? {
          inventory: stock,
          stock,
          accounting,
          parties: coreAdminPublic,
          numbering: deps.numbering,
          ...(deps.settings ? { settings: deps.settings } : {}),
        }
      : null;
    const receiving = receivingDeps
      ? { receipts: new ReceiptService(receivingDeps), bills: new BillService(receivingDeps) }
      : undefined;
    // Contractors' work orders, advances and running bills (P6-06).
    const work = accounting
      ? new WorkOrderService({
          inventory: stock,
          accounting,
          parties: coreAdminPublic,
          costCenters: coreAdminPublic,
          numbering: deps.numbering,
          ...(deps.settings ? { settings: deps.settings } : {}),
        })
      : undefined;
    bills = receiving?.bills ?? null;
    workOrders = work ?? null;
    const hooks = purchaseHooks(p, receiving, work);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    deps.printData?.register(ORDER_PRINT, (req, input) =>
      inTransaction(req, deps.db, {}, (repo) => p.orderPrintData(repo, input.id)),
    );
    if (work)
      deps.printData?.register(RUNNING_BILL_PRINT, (req, input) =>
        inTransaction(req, deps.db, {}, (repo) => work.runningBillPrintData(repo, input.id)),
      );
    router.use(purchaseRoutes(p, routeKit(deps.db), receiving, work));
  }

  if (loaded.has('sales') && stock && accounting) {
    // Sales — general (P7-06): price lists, quotations, invoices issuing stock at the average
    // cost, credit notes and customer receipts allocated to invoices; posted through accounting
    // (sales depends on it and on inventory).
    const salesDeps = {
      inventory: stock,
      stock,
      accounting,
      parties: coreAdminPublic,
      numbering: deps.numbering,
      ...(deps.settings ? { settings: deps.settings } : {}),
    };
    const s = new SalesService(salesDeps);
    const settlement = new SettlementService(s, salesDeps);
    invoicing = s;
    const hooks = salesHooks(s, settlement);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    deps.printData?.register(INVOICE_PRINT, (req, input) =>
      inTransaction(req, deps.db, {}, (repo) => settlement.invoicePrintData(repo, input.id)),
    );
    deps.printData?.register(RECEIPT_PRINT, (req, input) =>
      inTransaction(req, deps.db, {}, (repo) => settlement.receiptPrintData(repo, input.id)),
    );
    router.use(salesRoutes(settlement, routeKit(deps.db)));
  }

  if (loaded.has('bd_compliance') && accounting) {
    // BD compliance (P8-01, P8-03): VAT rates with property VAT, VDS / TDS rates and suppliers'
    // tax profiles, the withholding register, treasury challans and certificates.
    const bd = new BdService({
      accounting,
      parties: coreAdminPublic,
      numbering: deps.numbering,
      ...(deps.settings ? { settings: deps.settings } : {}),
    });
    compliance = bd;
    const hooks = bdHooks(bd);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    deps.printData?.register(CERTIFICATE_PRINT, (req, input) =>
      inTransaction(req, deps.db, {}, (repo) => bd.certificatePrintData(repo, input.id)),
    );
    router.use(bdRoutes(bd, routeKit(deps.db)));
    // Property VAT on top of unit prices (real estate's bookings).
    bookings?.useVat({ propertyVat: (repo, input) => bd.propertyVat(repo, input) });
    // VDS / TDS of supplier bills and contractors' running bills, and the register.
    const provider: WithholdingProvider = {
      rates: (repo, input) =>
        bd.withholdingRates(repo, input, (i) => settingsWithholding.rates(repo, i)),
      recorded: (repo, doc) => bd.recordWithheld(repo, doc),
      withdrawn: (repo, source) => bd.withdrawWithheld(repo, source),
    };
    bills?.useWithholding(provider);
    workOrders?.useWithholding(provider);
  }

  if (loaded.has('payments_sslcommerz') && accounting && collections && deps.secretKey) {
    // Online payments by SSLCommerz (P8-04, P8-05): payment links for a sale's dues, the public
    // pay page, the IPN confirmed with the gateway before the money receipt is made, and
    // settlements imported from the gateway's report.
    const p = new PaymentService({
      collections,
      accounting,
      numbering: deps.numbering,
      secrets: new IntegrationSecretBox(deps.secretKey),
      ...(deps.messages ? { messages: deps.messages } : {}),
      ...(deps.paymentFetch ? { fetch: deps.paymentFetch } : {}),
    });
    payments = p;
    const hooks = paymentHooks(p);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    router.use(paymentRoutes(p, routeKit(deps.db), deps.sheets));
    if (deps.publicKit) publicRouter.use(paymentPublicRoutes(p, deps.publicKit));
  }

  if (loaded.has('group_housing')) {
    groupHousing = new GroupHousingService({ parties: coreAdminPublic, numbering: deps.numbering });
    const hooks = groupHousingHooks(groupHousing);
    for (const [key, hook] of Object.entries(hooks.entityHooks))
      deps.entityHooks.register(key, hook);
    for (const [key, hook] of Object.entries(hooks.workflowHooks))
      deps.workflowHooks.register(key, hook);
    // Land unit sales post to the company books; group projects open the joint account.
    // Planning, funding and execution work in the project's joint account (P5b-07 … 09).
    const funds = accounting && fundBooks ? new ProjectFunds({ accounting, fundBooks }) : null;
    const planning = funds ? new PlanningService(groupHousing, funds) : null;
    const more =
      accounting && fundBooks && realEstate && funds && planning
        ? {
            sales: new UnitSaleService(groupHousing, {
              accounting,
              numbering: deps.numbering,
              parties: coreAdminPublic,
            }),
            projects: new GroupProjectService(groupHousing, { projects: realEstate, fundBooks }),
            plan: {
              planning,
              funding: new FundingService(groupHousing, funds, planning, deps.numbering),
              execution: new ExecutionService(groupHousing, funds, planning),
            },
            // Defaults & replacement, lottery & allocation, closure (P5b-10, P5b-11).
            alloc: {
              replacements: new ReplacementService(groupHousing, funds, planning, deps.numbering),
              lottery: new LotteryService(groupHousing, funds, deps.numbering, {
                projects: realEstate,
                fundBooks,
              }),
            },
          }
        : undefined;
    // The member portal (P5b-12): members read their own records; online payment comes with
    // payments_sslcommerz (P8-04).
    const portal = new PortalService(groupHousing, {
      parties: coreAdminPublic,
      onlinePayment: () => false,
    });
    router.use(
      groupHousingRoutes(groupHousing, routeKit(deps.db), more ? { ...more, portal } : undefined),
    );
    if (deps.invitations)
      router.use(
        portalAccessRoutes(
          new PortalAccessService({
            db: deps.db,
            invitations: deps.invitations,
            groupHousing,
            ...(deps.messages ? { messages: deps.messages } : {}),
          }),
          deps.db,
        ),
      );
  }

  return {
    router,
    publicRouter,
    accounting,
    banking,
    periodEnd,
    fundBooks,
    groupHousing,
    realEstate,
    bookings,
    sales,
    collections,
    afterSale,
    commissions,
    construction,
    rental,
    crm,
    stock,
    purchase,
    invoicing,
    compliance,
    payments,
  };
}
