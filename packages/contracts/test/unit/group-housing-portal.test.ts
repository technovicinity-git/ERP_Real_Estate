// Member portal contracts (P5b-12) and the member user kind on the auth contracts.
import { describe, expect, it } from 'vitest';

import {
  AcceptInvitationRequestSchema,
  AuthUserSchema,
  HandoverRequestSchema,
  ReplacementInputSchema,
  UpdatePortalAccountRequestSchema,
} from '../../src/index.js';

describe('portal contracts', () => {
  it('a contact change needs at least one field and a real phone / e-mail', () => {
    expect(UpdatePortalAccountRequestSchema.safeParse({}).success).toBe(false);
    expect(UpdatePortalAccountRequestSchema.safeParse({ phone: '01811-123456' }).success).toBe(
      true,
    );
    expect(UpdatePortalAccountRequestSchema.safeParse({ phone: 'call me' }).success).toBe(false);
    expect(UpdatePortalAccountRequestSchema.safeParse({ email: 'not-mail' }).success).toBe(false);
    expect(UpdatePortalAccountRequestSchema.safeParse({ address: null }).success).toBe(true);
  });

  it('an invitation acceptance carries the link token and a password', () => {
    expect(
      AcceptInvitationRequestSchema.safeParse({
        token: 'x'.repeat(43),
        password: 'Portal-pass-2026',
      }).success,
    ).toBe(true);
    expect(AcceptInvitationRequestSchema.safeParse({ token: 'short', password: 'x' }).success).toBe(
      false,
    );
  });

  it('users are staff unless marked member', () => {
    const base = {
      id: '0190f5a2-0000-7000-8000-000000000001',
      username: 'salma',
      fullName: 'Salma',
      email: null,
      locale: 'en',
      tz: 'Asia/Dhaka',
      mustChangePassword: false,
      mfaEnabled: false,
    };
    expect(AuthUserSchema.parse(base).kind).toBe('staff');
    expect(AuthUserSchema.parse({ ...base, kind: 'member' }).kind).toBe('member');
  });
});

describe('replacement and handover contracts', () => {
  it('a replacement defaults to the joint account and one refund', () => {
    const r = ReplacementInputSchema.parse({
      outgoingRosterId: '0190f5a2-0000-7000-8000-000000000001',
      incomingMemberId: '0190f5a2-0000-7000-8000-000000000002',
      effectiveOn: '2027-01-01',
    });
    expect(r).toMatchObject({ payMode: 'joint_account', refundCount: 1 });
  });

  it('a handover lists what was handed over', () => {
    expect(HandoverRequestSchema.parse({ date: '2027-03-01' }).checklist).toEqual([]);
    expect(
      HandoverRequestSchema.safeParse({ date: '2027-03-01', checklist: ['cash'] }).success,
    ).toBe(false);
  });
});
