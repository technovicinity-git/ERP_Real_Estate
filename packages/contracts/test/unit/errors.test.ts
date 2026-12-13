import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  AppError,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  ErrorResponseSchema,
  formatPath,
  isAppError,
  toErrorResponse,
} from '../../src/errors.js';

describe('error codes (07 §2)', () => {
  it.each([
    [400, ['VALIDATION_FAILED', 'BAD_REQUEST']],
    [401, ['UNAUTHENTICATED', 'SESSION_EXPIRED', 'MFA_REQUIRED']],
    [402, ['LICENSE_READONLY', 'MODULE_NOT_LICENSED', 'LIMIT_REACHED']],
    [
      403,
      [
        'FORBIDDEN',
        'FIELD_FORBIDDEN',
        'ACCOUNT_LOCKED',
        'MFA_SETUP_REQUIRED',
        'PASSWORD_CHANGE_REQUIRED',
        'VIEW_AS_READ_ONLY',
        'VIEW_AS_ENDED',
      ],
    ],
    [404, ['NOT_FOUND']],
    [409, ['VERSION_CONFLICT', 'DUPLICATE', 'INVALID_STATE', 'UNIT_NOT_AVAILABLE']],
    [422, ['BUSINESS_RULE']],
    [429, ['RATE_LIMITED']],
    [500, ['INTERNAL']],
    [503, ['MAINTENANCE']],
  ] as const)('HTTP %i ← %j', (status, codes) => {
    for (const code of codes) {
      expect(ERROR_HTTP_STATUS[code]).toBe(status);
      expect(new AppError(code, 'x').status).toBe(status);
    }
  });

  it('lists exactly the 07 §2 codes', () => {
    expect(ERROR_CODES).toHaveLength(24);
  });
});

describe('AppError', () => {
  it('carries code, message, details, rule and cause', () => {
    const cause = new Error('db said no');
    const error = new AppError('BUSINESS_RULE', 'Period is locked', {
      rule: 'period_locked',
      details: [{ path: 'posting_date', code: 'locked', message: 'Period 2026-11 is locked' }],
      cause,
    });
    expect(error).toBeInstanceOf(Error);
    expect(isAppError(error)).toBe(true);
    expect(error.name).toBe('AppError');
    expect(error.rule).toBe('period_locked');
    expect(error.details).toHaveLength(1);
    expect(error.cause).toBe(cause);
  });

  it('isAppError is false for other errors', () => {
    expect(isAppError(new Error('x'))).toBe(false);
    expect(isAppError('VALIDATION_FAILED')).toBe(false);
  });

  it('fromZod builds VALIDATION_FAILED with 07-style paths', () => {
    const schema = z.object({
      customer: z.object({ phone: z.string().min(11) }),
      schedule: z.array(z.object({ amount: z.number().positive() })),
    });
    const result = schema.safeParse({
      customer: { phone: '017' },
      schedule: [{ amount: 1 }, { amount: 2 }, { amount: 0 }],
    });
    expect(result.success).toBe(false);
    const error = AppError.fromZod(result.error!);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.message).toBe('Some fields are invalid');
    expect(error.details?.map((d) => d.path).sort()).toEqual([
      'customer.phone',
      'schedule[2].amount',
    ]);
    expect(error.details?.find((d) => d.path === 'schedule[2].amount')?.code).toBe('too_small');
  });
});

describe('formatPath', () => {
  it.each([
    [[], ''],
    [['name'], 'name'],
    [[0], '[0]'],
    [['lines', 3, 'qty'], 'lines[3].qty'],
    [['a', 'b', 0, 1], 'a.b[0][1]'],
  ] as const)('%j → %s', (path, expected) => {
    expect(formatPath(path)).toBe(expected);
  });
});

describe('toErrorResponse', () => {
  it('serializes an AppError to the 07 §2 body', () => {
    const body = toErrorResponse(
      new AppError('VALIDATION_FAILED', 'Some fields are invalid', {
        details: [{ path: 'schedule[2].amount', code: 'too_small', message: 'Must be > 0' }],
      }),
      'req_01J',
    );
    expect(ErrorResponseSchema.parse(body)).toEqual(body);
    expect(body).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Some fields are invalid',
        details: [{ path: 'schedule[2].amount', code: 'too_small', message: 'Must be > 0' }],
        requestId: 'req_01J',
      },
    });
  });

  it('includes rule for BUSINESS_RULE', () => {
    const body = toErrorResponse(
      new AppError('BUSINESS_RULE', 'Locked', { rule: 'period_locked' }),
      'r',
    );
    expect(body.error.rule).toBe('period_locked');
    expect(body.error).not.toHaveProperty('details');
  });

  it('hides unknown errors behind INTERNAL', () => {
    const body = toErrorResponse(new Error('relation "secret_table" does not exist'), 'req_2');
    expect(body).toEqual({
      error: { code: 'INTERNAL', message: 'Internal server error', requestId: 'req_2' },
    });
    expect(ErrorResponseSchema.safeParse(body).success).toBe(true);
  });
});
