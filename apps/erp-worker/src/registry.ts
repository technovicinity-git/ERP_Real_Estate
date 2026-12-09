// What this worker runs (P1-07): module event handlers and scheduled jobs. Modules will add
// theirs from their manifests' `eventHandlers` / `jobs` (02 §2) when they are built.
import {
  createJobCatalog,
  defineScheduledJob,
  type EventDefinition,
  EventRegistry,
  type JobCatalog,
  SYSTEM_JOBS,
} from '@nexus/core-events';
import { filesPurgeJob, type StorageDriver } from '@nexus/core-files';
import {
  DELIVER_HANDLER_KEY,
  deliverMessageHandler,
  type DeliveryDeps,
  messageQueued,
} from '@nexus/core-messaging';
import { workflowEscalationJob } from '@nexus/core-workflow';
import { type Database, withTenant } from '@nexus/db';
import {
  type AutomationEngine,
  automationScheduleJob,
  type ImportDeps,
  importJobHandler,
  importRequested,
  printJobHandler,
  printRequested,
  recordChanged,
  reportJobRequested,
  reportPdfHandler,
  type ScheduledReportDeps,
  scheduledReportsJob,
  webhookHandler,
  webhookRequested,
} from '@nexus/engine';
import { depreciationJob, type DepreciationJobDeps } from '@nexus/module-accounting';
import type { CrmService } from '@nexus/module-crm';
import {
  flagDefaultersJob,
  type FlagDefaultersJobDeps,
  reconcileFundingJob,
  type ReconcileJobDeps,
} from '@nexus/module-group-housing';
import {
  leaveAccrualJob,
  type LeaveAccrualJobDeps,
  payrollComputeHandler,
  payrollComputeRequested,
  type PayrollService,
} from '@nexus/module-hr-payroll';
import {
  advanceApplyJob,
  type AdvanceApplyJobDeps,
  bookingConfirmed,
  holdExpiryJob,
  type HoldExpiryJobDeps,
  lateFeeJob,
  type LateFeeJobDeps,
  rentInvoiceJob,
  type RentInvoiceJobDeps,
} from '@nexus/module-real-estate';

/**
 * Event handlers. Messages (P1-10): `core.deliver_message` sends each queued e-mail/SMS.
 * Automations (P2-13): record triggers on `core.record.changed`; webhooks delivered signed.
 */
export function createRegistry(
  db: Database,
  delivery: DeliveryDeps,
  automations?: AutomationEngine,
  print?: Parameters<typeof printJobHandler>[0],
  imports?: ImportDeps,
  /** CRM with real estate: a confirmed booking wins its lead (P5-05). */
  crm?: CrmService,
  /** Domain events modules' default automations react to (P5-17), e.g. a money receipt. */
  automationEvents: readonly EventDefinition[] = [],
  /** Payroll runs computed in the background (P7-05) when HR is licensed. */
  payroll?: PayrollService,
): EventRegistry {
  const registry = new EventRegistry().subscribe(
    messageQueued,
    DELIVER_HANDLER_KEY,
    deliverMessageHandler(db, delivery),
  );
  if (automations) {
    registry
      .subscribe(recordChanged, 'core.automations', async (payload, envelope) => {
        await automations.onRecordChanged(payload, envelope);
      })
      .subscribe(webhookRequested, 'core.deliver_webhook', webhookHandler());
    // Event triggers (03 §9): `core.automations.<event type>`.
    for (const event of automationEvents)
      registry.subscribe(event, `core.automations.${event.type}`, async (payload, envelope) => {
        await automations.onEvent(event.type, payload as Record<string, unknown>, envelope);
      });
  }
  // PDFs of print templates (P2-14) and of reports (P2-15).
  if (print) {
    registry
      .subscribe(printRequested, 'core.print', printJobHandler(print))
      .subscribe(reportJobRequested, 'core.report_pdf', reportPdfHandler(print));
  }
  // File imports into any entity (P2-17).
  if (imports) registry.subscribe(importRequested, 'core.import', importJobHandler(imports));
  if (crm) registry.subscribe(bookingConfirmed, 'crm.lead_won', leadWonHandler(db, crm));
  if (payroll)
    registry.subscribe(
      payrollComputeRequested,
      'hr_payroll.compute',
      payrollComputeHandler(db, payroll),
    );
  return registry;
}

/** `real_estate.booking.confirmed` → the booking's lead is won (idempotent: once per lead). */
export function leadWonHandler(db: Database, crm: CrmService) {
  return async (
    payload: { bookingId: string; partyId: string; leadId: string | null; companyId: string },
    envelope: { tenantId: string; actorId: string | null },
  ) => {
    const leadId = payload.leadId;
    if (!leadId) return;
    await withTenant({ db, tenantId: envelope.tenantId }, (tx) =>
      crm.markWon(
        {
          tx,
          tenantId: envelope.tenantId,
          companyId: payload.companyId,
          companyIds: [payload.companyId],
          userId: envelope.actorId,
        },
        { leadId, bookingId: payload.bookingId, partyId: payload.partyId },
      ),
    );
  };
}

export function createCatalog(
  storage: StorageDriver,
  automations?: AutomationEngine,
  reports?: ScheduledReportDeps,
  /** Monthly depreciation (accounting.fixed_assets, P4-08) when accounting is licensed. */
  depreciation?: DepreciationJobDeps,
  /** Release of expired unit holds (real_estate, P5-06) when real estate is licensed. */
  holdExpiry?: HoldExpiryJobDeps,
  /** Advances applied to dues that fell due (real_estate, P5-10). */
  advanceApply?: AdvanceApplyJobDeps,
  /** Monthly late fees charged by a daily run (real_estate, P5-11). */
  lateFees?: LateFeeJobDeps,
  /** Monthly rent invoices of active leases, by a daily run (real_estate.rental, P5-15). */
  rentInvoices?: RentInvoiceJobDeps,
  /** Daily reconciliation of group projects' joint accounts (group_housing.funding, P5b-08). */
  reconcileFunding?: ReconcileJobDeps,
  /** Daily defaulter flags of group projects (group_housing.replacement, P5b-10). */
  flagDefaulters?: FlagDefaultersJobDeps,
  /** Daily leave balance accrual (hr_payroll.leave, P7-02). */
  leaveAccrual?: LeaveAccrualJobDeps,
): JobCatalog {
  return createJobCatalog([
    ...SYSTEM_JOBS,
    filesPurgeJob(storage),
    workflowEscalationJob,
    automationScheduleJob(automations ?? null),
    scheduledReportsJob(reports ?? null),
    ...(depreciation ? [defineScheduledJob(depreciationJob(depreciation))] : []),
    ...(holdExpiry ? [defineScheduledJob(holdExpiryJob(holdExpiry))] : []),
    ...(advanceApply ? [defineScheduledJob(advanceApplyJob(advanceApply))] : []),
    ...(lateFees ? [defineScheduledJob(lateFeeJob(lateFees))] : []),
    ...(rentInvoices ? [defineScheduledJob(rentInvoiceJob(rentInvoices))] : []),
    ...(reconcileFunding ? [defineScheduledJob(reconcileFundingJob(reconcileFunding))] : []),
    ...(flagDefaulters ? [defineScheduledJob(flagDefaultersJob(flagDefaulters))] : []),
    ...(leaveAccrual ? [defineScheduledJob(leaveAccrualJob(leaveAccrual))] : []),
  ]);
}
