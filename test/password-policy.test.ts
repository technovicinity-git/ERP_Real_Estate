// The web's instant password-length check must match the server's policy (09 §1).
import { describe, expect, it } from 'vitest';

import { PASSWORD_MIN } from '../apps/erp-web/src/features/auth/password-policy.js';
import { PASSWORD_MIN_LENGTH } from '../packages/core-auth/src/password.js';

describe('password policy', () => {
  it('erp-web and core-auth agree on the minimum length', () => {
    expect(PASSWORD_MIN).toBe(PASSWORD_MIN_LENGTH);
  });
});
