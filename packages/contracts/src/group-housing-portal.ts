// Member portal (08-MODULES/group-housing.md §13; P5b-12; wireframe gh-member-portal): what a
// signed-in member (user of kind `member`, scope `self`) sees of their own records, and the
// office side of portal access (invite, resend, disable). Money is a decimal string.
import { z } from 'zod';

const Project = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const PortalHomeSchema = z.object({
  member: z.object({ memberNo: z.string(), name: z.string(), nameBn: z.string().nullable() }),
  projects: z.array(Project),
  next: z.object({ month: z.string(), amount: z.string() }).nullable(),
  overdue: z.object({ amount: z.string(), months: z.number().int() }),
  paidSoFar: z.string(),
  hasPlan: z.boolean(),
  /** Online payment is offered (the payments module is licensed). */
  onlinePayment: z.boolean(),
  apartment: z.object({
    status: z.enum(['not_allocated', 'allotted', 'handed_over']),
    units: z.array(z.string()),
  }),
  progress: z
    .object({
      reached: z.number().int(),
      total: z.number().int(),
      now: z.string().nullable(),
      next: z.string().nullable(),
    })
    .nullable(),
  recent: z.array(
    z.object({ id: z.uuid(), docNo: z.string(), date: z.string(), amount: z.string() }),
  ),
});
export type PortalHome = z.infer<typeof PortalHomeSchema>;

export const PortalInstallmentsSchema = z.object({
  summary: z.object({
    scheduled: z.string(),
    dueToDate: z.string(),
    paid: z.string(),
    overdue: z.string(),
    advance: z.string(),
  }),
  rows: z.array(
    z.object({
      month: z.string(),
      amount: z.string(),
      paid: z.string(),
      status: z.enum(['paid', 'partial', 'due', 'overdue', 'upcoming']),
      kind: z.enum(['plan', 'overrun_call', 'takeover']),
      project: z.string(),
    }),
  ),
  ledger: z.array(
    z.object({
      date: z.string(),
      docNo: z.string(),
      debit: z.string(),
      credit: z.string(),
      balance: z.string(),
    }),
  ),
  deposits: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string(),
      date: z.string(),
      amount: z.string(),
      status: z.string(),
    }),
  ),
});
export type PortalInstallments = z.infer<typeof PortalInstallmentsSchema>;

export const PortalReceiptSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  date: z.string(),
  amount: z.string(),
  mode: z.string(),
  chequeNo: z.string().nullable(),
  bankName: z.string().nullable(),
  referenceNo: z.string().nullable(),
  status: z.string(),
  member: z.object({ memberNo: z.string(), name: z.string() }),
  project: z.object({ name: z.string() }),
  company: z.object({ name: z.string() }),
  voucherNo: z.string().nullable(),
  allocations: z.array(z.object({ month: z.string(), amount: z.string() })),
});
export type PortalReceipt = z.infer<typeof PortalReceiptSchema>;

export const PortalApartmentSchema = z.object({
  entitlements: z.array(
    z.object({ project: z.string(), units: z.number().int(), type: z.string().nullable() }),
  ),
  allocations: z.array(
    z.object({
      project: z.string(),
      unitCode: z.string(),
      floor: z.string().nullable(),
      type: z.string(),
      sizeSft: z.string().nullable(),
      status: z.enum(['allotted', 'handed_over']),
      handedOverOn: z.string().nullable(),
    }),
  ),
  draws: z.array(
    z.object({
      project: z.string(),
      docNo: z.string(),
      status: z.string(),
      seedHash: z.string().nullable(),
      seed: z.string().nullable(),
      verified: z.boolean().nullable(),
    }),
  ),
});
export type PortalApartment = z.infer<typeof PortalApartmentSchema>;

export const PortalProgressSchema = z.object({
  projects: z.array(
    z.object({
      project: Project,
      milestones: z.array(
        z.object({ name: z.string(), plannedDate: z.string(), reachedOn: z.string().nullable() }),
      ),
      tasks: z.object({
        planned: z.number().int(),
        funded: z.number().int(),
        inProgress: z.number().int(),
        done: z.number().int(),
      }),
      now: z.array(z.string()),
      next: z.array(z.string()),
    }),
  ),
});
export type PortalProgress = z.infer<typeof PortalProgressSchema>;

export const PortalAccountSchema = z.object({
  memberNo: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  units: z.number().int(),
  groups: z.array(z.object({ code: z.string(), name: z.string(), land: z.string() })),
  purchases: z.array(
    z.object({
      docNo: z.string(),
      date: z.string(),
      land: z.string(),
      units: z.number().int(),
      price: z.string(),
    }),
  ),
});
export type PortalAccount = z.infer<typeof PortalAccountSchema>;

export const UpdatePortalAccountRequestSchema = z
  .object({
    phone: z
      .string()
      .trim()
      .regex(/^[0-9+\-\s]{6,20}$/, 'Enter a phone number')
      .nullish(),
    email: z.email().nullish(),
    address: z.string().trim().max(500).nullish(),
  })
  .refine((v) => v.phone !== undefined || v.email !== undefined || v.address !== undefined, {
    message: 'Nothing to change',
  });
export type UpdatePortalAccountRequest = z.input<typeof UpdatePortalAccountRequestSchema>;

// ---------------------------------------------------------------- office side

export const PortalAccessSchema = z.object({
  user: z
    .object({
      username: z.string(),
      status: z.enum(['active', 'inactive', 'locked']),
      lastLoginAt: z.string().nullable(),
    })
    .nullable(),
  invitationExpiresAt: z.string().nullable(),
});
export type PortalAccess = z.infer<typeof PortalAccessSchema>;

export const PortalInviteResponseSchema = z.object({
  access: PortalAccessSchema,
  /** The link to share (also sent by SMS/e-mail when the member has a phone/e-mail). */
  link: z.string(),
  expiresAt: z.string(),
  sentTo: z.string().nullable(),
});
export type PortalInviteResponse = z.infer<typeof PortalInviteResponseSchema>;
