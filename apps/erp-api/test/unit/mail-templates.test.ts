import { describe, expect, it } from 'vitest';

import { passwordResetMail } from '../../src/mail/templates.js';

describe('password-reset e-mail', () => {
  it('English: subject, greeting, the code on its own line, expiry; HTML matches', async () => {
    const mail = await passwordResetMail({
      to: 'a@b.test',
      locale: 'en',
      fullName: 'Karim Ahmed',
      code: '012345',
      minutes: 10,
    });
    expect(mail.to).toBe('a@b.test');
    expect(mail.subject).toBe('Your Nexus ERP password reset code');
    expect(mail.subject).not.toContain('012345');
    expect(mail.text).toContain('Hello Karim Ahmed,');
    expect(mail.text).toMatch(/^ {4}012345$/m);
    expect(mail.text).toContain('expires in 10 minutes');
    expect(mail.html).toContain('<html lang="en">');
    expect(mail.html).toContain('012345');
  });

  it('Bangla: minutes in Bangla digits, the code in 0-9', async () => {
    const mail = await passwordResetMail({
      to: 'a@b.test',
      locale: 'bn',
      fullName: 'সালমা',
      code: '987654',
      minutes: 10,
    });
    expect(mail.subject).toContain('পাসওয়ার্ড রিসেট কোড');
    expect(mail.text).toContain('১০ মিনিট');
    expect(mail.text).toContain('987654');
    expect(mail.html).toContain('<html lang="bn">');
  });

  it('escapes names in HTML', async () => {
    const mail = await passwordResetMail({
      to: 'a@b.test',
      locale: 'en',
      fullName: '<script>alert(1)</script> & "Co"',
      code: '111111',
      minutes: 10,
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Co&quot;');
  });
});
