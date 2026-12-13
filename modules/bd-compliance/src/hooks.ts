// Coded hooks the generic engine calls for BD compliance entities (`/e/:entity`, P8-01, P8-03):
//   - bd_compliance.vat_rate: property fields only on property rates; a code once;
//   - bd_compliance.withholding_rate: a code once per kind; one active default per kind and use;
//     TDS steps in order without overlap; the step count kept for the list;
//   - bd_compliance.tax_profile: one per supplier; the VDS / TDS rates of the right kind;
//   - bd_compliance.withholding: the register is written by the system only (read-only);
//   - bd_compliance.tax_deposit / certificate: a cash or bank account; deductions of the kind
//     (and supplier) each on one standing document; only drafts edited or deleted; a new one
//     without lines takes the open deductions of its period; totals recomputed after every save.
// Workflow service hooks: posting and cancelling challans, issuing and cancelling certificates.
import type { RepoContext } from '@nexus/db';

import { ENTITIES, rule, str, type TransitionHookContext } from './common.js';
import type { BdService } from './service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
}

/** Workflow service hooks (`serviceHook` of the BD compliance workflows). */
export const WORKFLOW_HOOKS = {
  depositPost: 'bd_compliance.tax_deposit.post',
  depositCancel: 'bd_compliance.tax_deposit.cancel',
  certificateIssue: 'bd_compliance.certificate.issue',
  certificateCancel: 'bd_compliance.certificate.cancel',
} as const;

const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const idOf = (ctx: EntityHookContext) => str(ctx.previous?.['id']) ?? str(ctx.record['id']);
const bool = (v: unknown) => v === true || v === 'true';

const draftOnly = (ctx: EntityHookContext, code: string, what: string) => {
  const status = str(ctx.previous?.['status']);
  if (status && status !== 'draft') throw rule(code, `Only a draft ${what} is changed`);
};

export function bdHooks(bd: BdService) {
  const vatRate: EntityHookSet = {
    beforeCreate: (ctx) => vatCheck(ctx),
    beforeUpdate: (ctx) => vatCheck(ctx),
  };
  const vatCheck = (ctx: EntityHookContext) =>
    bd.checkVatRate(ctx.repo, {
      id: idOf(ctx),
      code: str(value(ctx, 'code')),
      kind: str(value(ctx, 'kind')),
      propertyKind: str(value(ctx, 'property_kind')),
    });

  const rateCheck = (ctx: EntityHookContext) =>
    bd.checkWithholdingRate(
      ctx.repo,
      {
        id: idOf(ctx),
        kind: str(value(ctx, 'kind')),
        code: str(value(ctx, 'code')),
        appliesTo: str(value(ctx, 'applies_to')),
        isDefault: bool(value(ctx, 'is_default')),
        active: value(ctx, 'active') === undefined ? true : bool(value(ctx, 'active')),
      },
      ctx.children?.['slabs'],
    );
  const withholdingRate: EntityHookSet = {
    beforeCreate: rateCheck,
    beforeUpdate(ctx) {
      if (ctx.changed.includes('kind'))
        throw rule('kind_fixed', 'A rate stays VDS or TDS: make a new rate', 'kind');
      return rateCheck(ctx);
    },
    afterCreate: (ctx) => bd.refreshSlabCount(ctx.repo, idOf(ctx)!),
    afterUpdate: (ctx) => bd.refreshSlabCount(ctx.repo, idOf(ctx)!),
  };

  const profileCheck = (ctx: EntityHookContext) =>
    bd.checkProfile(ctx.repo, {
      id: idOf(ctx),
      partyId: str(value(ctx, 'party_id')),
      vdsRateId: str(value(ctx, 'vds_rate_id')),
      tdsRateId: str(value(ctx, 'tds_rate_id')),
    });
  const taxProfile: EntityHookSet = { beforeCreate: profileCheck, beforeUpdate: profileCheck };

  const systemOnly = () => {
    throw rule('register_read_only', 'The register is written when bills are posted or cancelled');
  };
  const withholding: EntityHookSet = {
    beforeCreate: systemOnly,
    beforeUpdate: systemOnly,
    beforeDelete: systemOnly,
  };

  const depositCheck = (ctx: EntityHookContext) => {
    bd.checkPeriod(value(ctx, 'period_from'), value(ctx, 'period_to'));
    return bd.checkDeposit(
      ctx.repo,
      {
        id: idOf(ctx),
        kind: str(value(ctx, 'kind')),
        accountId: str(value(ctx, 'account_id')),
      },
      ctx.children?.['lines'],
    );
  };
  const deposit: EntityHookSet = {
    beforeCreate: depositCheck,
    beforeUpdate(ctx) {
      draftOnly(ctx, 'challan_not_draft', 'challan');
      if (ctx.changed.includes('kind'))
        throw rule('kind_fixed', 'A challan stays VDS or TDS: make a new one', 'kind');
      return depositCheck(ctx);
    },
    beforeDelete: (ctx) => draftOnly(ctx, 'challan_not_draft', 'challan'),
    afterCreate: (ctx) => bd.afterDepositCreate(ctx.repo, idOf(ctx)!),
    afterUpdate: (ctx) => bd.recomputeDeposit(ctx.repo, idOf(ctx)!),
  };

  const certificateCheck = (ctx: EntityHookContext) => {
    bd.checkPeriod(value(ctx, 'period_from'), value(ctx, 'period_to'));
    return bd.checkCertificate(
      ctx.repo,
      {
        id: idOf(ctx),
        kind: str(value(ctx, 'kind')),
        partyId: str(value(ctx, 'party_id')),
      },
      ctx.children?.['lines'],
    );
  };
  const certificate: EntityHookSet = {
    beforeCreate: certificateCheck,
    beforeUpdate(ctx) {
      draftOnly(ctx, 'certificate_not_draft', 'certificate');
      if (ctx.changed.includes('kind') || ctx.changed.includes('party_id'))
        throw rule(
          'certificate_fixed',
          'A certificate’s kind and supplier stay: make a new one',
          ctx.changed.includes('kind') ? 'kind' : 'party_id',
        );
      return certificateCheck(ctx);
    },
    beforeDelete: (ctx) => draftOnly(ctx, 'certificate_not_draft', 'certificate'),
    afterCreate: (ctx) => bd.afterCertificateCreate(ctx.repo, idOf(ctx)!),
    afterUpdate: (ctx) => bd.recomputeCertificate(ctx.repo, idOf(ctx)!),
  };

  return {
    entityHooks: {
      [ENTITIES.vatRate]: vatRate,
      [ENTITIES.withholdingRate]: withholdingRate,
      [ENTITIES.taxProfile]: taxProfile,
      [ENTITIES.withholding]: withholding,
      [ENTITIES.deposit]: deposit,
      [ENTITIES.certificate]: certificate,
    } satisfies Record<string, EntityHookSet>,
    workflowHooks: {
      [WORKFLOW_HOOKS.depositPost]: (ctx: TransitionHookContext) => bd.onDepositPost(ctx),
      [WORKFLOW_HOOKS.depositCancel]: (ctx: TransitionHookContext) => bd.onDepositCancel(ctx),
      [WORKFLOW_HOOKS.certificateIssue]: (ctx: TransitionHookContext) => bd.onCertificateIssue(ctx),
      [WORKFLOW_HOOKS.certificateCancel]: (ctx: TransitionHookContext) =>
        bd.onCertificateCancel(ctx),
    },
  };
}
