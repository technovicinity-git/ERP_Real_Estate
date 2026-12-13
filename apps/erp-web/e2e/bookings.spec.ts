// Booking wizard (P5-07, P5-08; docs/wireframes/re-booking-wizard.md): from the availability
// grid's "Book unit" to a draft held for the booking; keyboard steps (Alt+→, the step heading
// takes focus); a new applicant whose NID matches a customer offers "Use this applicant" and
// "Create anyway" needs a reason; a discount above the limit sends the booking for approval, the
// unit stays held, and approving it in the inbox confirms it with its number; the schedule adds
// up to the net price exactly; reschedule keeps the history; a draft is resumed from the grid.
// The API is mocked with the module's real schedule rules (e2e/mock-bookings.ts); erp-api's
// test/api/bookings.test.ts covers the server.
import { Decimal } from '@nexus/contracts';
import type { Page } from '@playwright/test';

import { ALL_MENU_PERMISSIONS, meFixture } from '../test/fixtures/me';
import {
  allowConsoleError,
  expect,
  expectNoA11yViolations,
  heading,
  ready,
  screenshot,
  test,
} from './support';

test.use({ locale: 'en-US' });

const PERMISSIONS = [
  ...ALL_MENU_PERMISSIONS,
  'menu.re.units',
  're.unit.read',
  're.project.read',
  're.hold.create',
  're.hold.release',
  're.booking.read',
  're.booking.create',
  're.booking.approve',
  're.schedule.reschedule',
  'core.party.create',
];

const stepHeading = (page: Page) => page.locator('#wizard-step-heading');

async function startBooking(page: Page, code: string) {
  await page.goto('/real-estate/availability');
  await ready(page);
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- E2E test, the pattern is built from fixture codes
  await page.getByRole('gridcell', { name: new RegExp(`^${code}(?![\\d-])`) }).click();
  await page.getByRole('link', { name: 'Book unit' }).click();
  await expect(heading(page)).toHaveText(`New booking — ${code}`);
  await expect(stepHeading(page)).toHaveText('Step 1 of 6: Unit');
}

test.describe('booking wizard', () => {
  test.beforeEach(({ api }, info) => {
    test.skip(info.project.name !== 'desktop', 'The wizard flow runs on desktop; phones share it');
    api.me = meFixture({ permissions: PERMISSIONS });
  });

  test('keyboard steps, duplicate NID, discount approval through the inbox, exact schedule', async ({
    page,
    api,
  }) => {
    allowConsoleError(page, /status of 400/);
    await startBooking(page, 'A-5');
    // The unit is held for the draft.
    expect(api.realEstate.unitByCode('A-5').status).toBe('held');
    expect(api.realEstate.unitByCode('A-5').hold?.draft).toBe(true);

    // Alt+→: next step, its heading takes focus.
    await page.keyboard.press('Alt+ArrowRight');
    await expect(stepHeading(page)).toHaveText('Step 2 of 6: Applicants');
    await expect(stepHeading(page)).toBeFocused();

    // A new applicant whose NID is already a customer's.
    await page.getByRole('button', { name: 'New applicant' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Full name').fill('Karim Ahmad');
    await dialog.getByLabel('Phone').fill('01811-000999');
    await dialog.getByLabel('NID (optional)').fill('1234567890');
    await expect(dialog.getByRole('status')).toContainText('Karim Ahmed · CUS-000001 · same NID');
    await dialog.getByRole('button', { name: 'Create anyway' }).click();
    await expect(dialog.getByText('Say why this is a different person.')).toBeVisible();
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: /^Use this applicant/ }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('listitem').filter({ hasText: 'Karim Ahmed' })).toBeVisible();

    // Price: a discount above ৳100,000 needs approval.
    await page.keyboard.press('Alt+ArrowRight');
    await expect(stepHeading(page)).toHaveText('Step 3 of 6: Price');
    await page.getByLabel('Discount', { exact: true }).selectOption('amount');
    const total = api.realEstate.bookings.detail(api.realEstate.bookings.bookings[0]!).price.total;
    const discount = new Decimal(total).minus('7500000').toFixed(0);
    await page.getByLabel('Discount (৳)').fill(discount);
    await page.getByLabel('Why the discount?').fill('Launch offer for an early buyer');
    await page.getByLabel('Why the discount?').blur();
    await expect(
      page.getByText('A discount above ৳100000 needs approval by a manager.'),
    ).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Summary' })).toContainText(
      'Needs approval',
    );

    // Plan: Standard 36 — 39 dues adding up to the net price exactly.
    await page.keyboard.press('Alt+ArrowRight');
    await expect(stepHeading(page)).toHaveText('Step 4 of 6: Payment plan');
    await page
      .getByLabel('Payment plan', { exact: true })
      .selectOption({ label: 'Standard 36 months' });
    const preview = page.getByRole('table', { name: 'Schedule preview' });
    await expect(preview.locator('tbody tr')).toHaveCount(39);
    await expect(preview.locator('tfoot')).toContainText('75,00,000.00');
    await expect(preview.getByRole('row').nth(3)).toContainText('Installment 1 of 36');
    await expect(preview.getByRole('row', { name: /Milestone due/ })).toContainText(
      'When handover is reached',
    );

    // Review and send for approval.
    await page.getByRole('button', { name: /^6\. Review/ }).click();
    await expect(
      page.getByText('Everything is in order. It will go for approval first.'),
    ).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'booking-wizard-review');
    await page.getByRole('button', { name: 'Send for approval' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Send for approval' }).click();
    await expect(page.getByText('Sent for approval')).toBeVisible();
    await expect(page.getByText('Waiting for approval').first()).toBeVisible();
    expect(api.realEstate.unitByCode('A-5').status).toBe('held');

    // A manager approves in the inbox: confirmed, numbered, the unit booked.
    await page.getByRole('link', { name: 'Open approvals' }).click();
    await ready(page);
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    const id = api.realEstate.bookings.bookings[0]!.id;
    await page.goto(`/real-estate/bookings/${id}`);
    await ready(page);
    await expect(heading(page)).toHaveText('Booking BK-2026-00001');
    await expect(page.getByText('Confirmed').first()).toBeVisible();
    expect(api.realEstate.unitByCode('A-5').status).toBe('booked');
  });

  test('reschedule keeps the sum exact and the history', async ({ page, api }) => {
    allowConsoleError(page, /status of 400/);
    await startBooking(page, 'A-4');
    const b = api.realEstate.bookings.bookings[0]!;
    // Fill the draft straight through the mock (the wizard steps are covered above).
    b.applicants = [{ partyId: api.realEstate.bookings.parties[0]!.id, role: 'primary' }];
    b.planId = '0190f5a2-0000-7000-8000-00000000e301';
    await page.reload();
    await ready(page);
    await page.getByRole('button', { name: /^6\. Review/ }).click();
    await page.getByRole('button', { name: 'Confirm booking' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm booking' }).click();
    await expect(page.getByText('Booking confirmed')).toBeVisible();
    await expect(heading(page)).toHaveText('Booking BK-2026-00001');

    await page.getByRole('button', { name: 'Reschedule' }).click();
    const dialog = page.getByRole('dialog');
    // Move ৳1,00,000 from the down payment to the first installment: off, then exact again.
    const [, down, first] = b.saved!;
    await dialog
      .getByLabel('Amount, row 2', { exact: true })
      .fill(new Decimal(down!.amount).minus(100000).toFixed(2));
    await expect(dialog.getByRole('status')).toHaveText('The dues are off by ৳100000.00.');
    await dialog
      .getByLabel('Amount, row 3', { exact: true })
      .fill(new Decimal(first!.amount).plus(100000).toFixed(2));
    await expect(dialog.getByRole('status')).toHaveText('The dues add up to the net price.');
    await dialog.getByLabel('Reason').fill('Customer asked to move the down payment');
    await dialog.getByRole('button', { name: 'Save schedule' }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText('Schedule saved; the old one is kept in the history'),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Schedule history' })).toContainText(
      'Rescheduled',
    );
  });

  test('a draft held for a booking is resumed from the grid', async ({ page, api }) => {
    await startBooking(page, 'A-3');
    const id = api.realEstate.bookings.bookings[0]!.id;
    await page.goto('/real-estate/availability');
    await ready(page);
    const cell = page.getByRole('gridcell', { name: /^A-3(?![\d-])/ });
    await expect(cell).toHaveAttribute('data-status', 'held');
    await cell.click();
    await expect(page.getByText('Held (draft booking)')).toBeVisible();
    await page.getByRole('link', { name: 'Resume booking' }).click();
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- E2E test, the pattern is built from fixture codes
    await expect(page).toHaveURL(new RegExp(`/real-estate/bookings/${id}$`));
    await expect(heading(page)).toHaveText('New booking — A-3');
  });
});
