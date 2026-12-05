// Studio designers (P3-09/P3-10/P3-11) and monitoring (P3-14) in the console. The mock runs the
// real @nexus/core-metadata merge + Studio checks; the server side is covered by
// apps/control-api/test/api/{studio,monitoring}.test.ts.
import { VENDOR_PERMISSIONS } from '@nexus/control-contracts';

import { INSTANCE_ID } from './mock-console';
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

test.beforeEach(({ api }) => {
  api.permissions = VENDOR_PERMISSIONS.map((p) => p.key);
  api.user = { ...api.user, role: 'owner' };
  api.console.seedClient();
});

const studio = (section: string, item?: string) =>
  `/instances/${INSTANCE_ID}/studio?section=${section}${item ? `&item=${item}` : ''}`;

// The designers are desktop tools (wireframes: ≥ 1280 px); phone/tablet get the notice.
test.describe('designers', () => {
  test.use({ viewport: { width: 1600, height: 1000 } });
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'desktop', 'Desktop tools');
  });

  test('Form designer: keyboard-only move and visibility rule; preview; invalid draft blocks publish', async ({
    page,
    api,
    context,
    baseURL,
  }) => {
    await page.goto(studio('forms'));
    await ready(page);
    await page.getByRole('button', { name: /employee\.default/ }).click();
    await expect(page.getByRole('heading', { name: 'Employee', level: 2 })).toBeVisible();

    // Keyboard only: pick Phone up, move it up into "Basic", drop it.
    const live = page.getByTestId('dnd-live');
    const phone = page.getByRole('button', { name: 'Phone', exact: true });
    await phone.focus();
    await page.keyboard.press('Space');
    await expect(live).toContainText('Phone picked up at Employee › Contact, position 1 of 2');
    await page.keyboard.press('ArrowUp');
    await expect(live).toContainText('Employee › Basic, position 2 of 2');
    await page.keyboard.press('Space');
    await expect(live).toContainText('Phone dropped at Employee › Basic, position 2 of 2');

    // A visibility rule on Phone: hidden when Status is Left.
    await page.getByRole('button', { name: 'Phone', exact: true }).press('Enter');
    await page.getByLabel('Hidden', { exact: true }).selectOption('when');
    await page.getByLabel('Field of condition 1').selectOption('status');
    await page.getByLabel('Operator of condition 1').selectOption('eq');
    await page.getByLabel('Value of condition 1').selectOption('left');
    await expectNoA11yViolations(page);
    await screenshot(page, 'studio-form-designer');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Draft saved.').first()).toBeVisible();
    const put = api.console.draft.operations[0] as {
      op: string;
      form: { layout: { tabs: { sections: { key: string; items: unknown[] }[] }[] } };
    };
    expect(put.op).toBe('putForm');
    expect(put.form.layout.tabs[0]!.sections[0]).toMatchObject({
      key: 'basic',
      items: [
        { field: 'full_name' },
        { field: 'phone', overrides: { hidden: { '==': [{ var: 'status' }, 'left'] } } },
      ],
    });

    // Preview: the runtime renderer on a sample record, in Bangla too.
    await page.getByRole('tab', { name: 'Preview' }).click();
    const preview = page.getByTestId('form-preview');
    await expect(preview.getByText('Phone')).toBeVisible();
    await page.getByLabel('Language', { exact: true }).selectOption('bn');
    await expect(preview.getByText('ফোন')).toBeVisible();

    // An invalid draft: a create form without the required Name blocks publishing.
    await page.getByRole('button', { name: 'New form' }).click();
    const dialog = page.getByRole('dialog', { name: 'New form' });
    await dialog.getByLabel('Entity').selectOption('hr_payroll.employee');
    await dialog.getByLabel('Key').fill('employee.short');
    await dialog.getByLabel('English *').fill('Short form');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { name: 'Short form', level: 2 })).toBeVisible();
    await page.getByRole('button', { name: 'Add Phone to the form' }).click();
    await page.getByRole('button', { name: 'Actions for Name' }).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    await expect(
      page.getByText(/Required field "full_name" is not on this create form/).first(),
    ).toBeVisible();
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Draft saved.').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Diff & publish' }).click();
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();

    await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
    await page.goto(studio('forms', 'employee.default'));
    await ready(page);
    await expect(heading(page)).toHaveText('স্টুডিও · Production');
    await expectNoA11yViolations(page);
    await screenshot(page, 'studio-form-designer-bn');
  });

  test('Workflow designer: keyboard-only states and transitions in the table view; unreachable state flagged', async ({
    page,
    api,
  }) => {
    await page.goto(studio('workflows'));
    await ready(page);
    await page.getByRole('button', { name: 'New workflow' }).click();
    const dialog = page.getByRole('dialog', { name: 'New workflow' });
    await dialog.getByLabel('Entity').selectOption('hr_payroll.employee');
    await dialog.getByLabel('Key').fill('employee.lifecycle');
    await dialog.getByLabel('English *').fill('Employee lifecycle');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByRole('heading', { name: 'employee.lifecycle', level: 2 })).toBeVisible();

    await page.getByLabel('New state (key)').fill('on_leave');
    await page.keyboard.press('Enter');
    await expect(page.getByText(/State "on_leave" cannot be reached/).first()).toBeVisible();
    await page.getByLabel('New transition from').selectOption('draft');
    await page.getByLabel('to', { exact: true }).selectOption('on_leave');
    await page.getByRole('button', { name: 'Add transition' }).press('Enter');
    await expect(page.getByText(/cannot be reached/)).toHaveCount(0);
    await expect(page.getByRole('code')).toHaveText('wf.employee.lifecycle.to_on_leave');
    await expectNoA11yViolations(page);
    await screenshot(page, 'studio-workflow-designer');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Draft saved.').first()).toBeVisible();
    const op = api.console.draft.operations[0] as {
      op: string;
      workflow: { states: { key: string }[]; transitions: { key: string }[] };
    };
    expect(op.op).toBe('putWorkflow');
    expect(op.workflow.states.map((s) => s.key)).toEqual(['draft', 'done', 'on_leave']);
    expect(op.workflow.transitions.map((x) => x.key)).toEqual(['complete', 'to_on_leave']);
  });

  test('Report builder: add a field from the tree by keyboard, preview on sample data, SQL for admins', async ({
    page,
    api,
  }) => {
    await page.goto(studio('reports', 'hr.employee_list'));
    await ready(page);
    await page
      .getByRole('button', { name: 'Status Choice list (status): add as a column' })
      .press('Enter');
    await expect(page.getByLabel('English label of status')).toHaveValue('Status');
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(page.getByTestId('report-preview').getByText('Rupa Akter')).toBeVisible();
    await page.getByText('SQL (read-only)').click();
    await expect(page.getByText(/select "t"\."full_name"/)).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'studio-report-builder');
    await page.keyboard.press('Control+s');
    await expect(page.getByText('Draft saved.').first()).toBeVisible();
    const op = api.console.draft.operations[0] as {
      op: string;
      report: { columns: { expr: string }[] };
    };
    expect(op.report.columns.map((c) => c.expr)).toEqual(['full_name', 'status']);
  });

  test('Print template editor: preview in a sandboxed frame; scripts are refused', async ({
    page,
  }) => {
    // Proof of the sandbox: the browser refuses to run a script that reaches the frame.
    allowConsoleError(page, /Blocked script execution in 'about:srcdoc'/);
    await page.goto(studio('print'));
    await ready(page);
    await page.getByRole('button', { name: 'New print template' }).click();
    const dialog = page.getByRole('dialog', { name: 'New print template' });
    await dialog.getByLabel('Entity').selectOption('hr_payroll.employee');
    await dialog.getByLabel('Key').fill('employee.card');
    await dialog.getByLabel('English *').fill('Employee card');
    await dialog.getByRole('button', { name: 'Create' }).click();
    const frame = page.getByTestId('print-frame');
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute('sandbox', '');
    await expect(page.getByRole('button', { name: 'Insert full_name' })).toBeVisible();
    await expectNoA11yViolations(page);
    await screenshot(page, 'studio-print-editor');
    const editor = page.locator('.cm-content').first();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('<script>alert(1)</script>');
    await page.keyboard.press('Control+Enter');
    await expect(page.getByText(/Templates can't run scripts/).first()).toBeVisible();
    // Leaving the editor by keyboard: Ctrl+M makes Tab move focus.
    await page.keyboard.press('Control+m');
    await page.keyboard.press('Tab');
    await expect(editor).not.toBeFocused();
  });
});

test('Monitoring and releases (EN + BN)', async ({ page, context, baseURL }) => {
  await page.goto('/monitoring');
  await ready(page);
  await expect(heading(page)).toHaveText('Monitoring');
  await expect(page.getByRole('cell', { name: /Missing/ })).toBeVisible();
  await expect(page.getByText('No heartbeat for 48 hours')).toBeVisible();
  await page.getByRole('button', { name: 'Run rules now' }).click();
  await expect(page.getByText('Rules run: 1 opened, 0 resolved.')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'monitoring');

  await page.goto('/releases');
  await ready(page);
  await page.getByRole('button', { name: 'Register release' }).click();
  const dialog = page.getByRole('dialog', { name: 'Register release' });
  await dialog.getByLabel('Version').fill('1.1.0');
  await dialog.getByLabel('Changelog').fill('Bookings');
  await dialog.getByRole('button', { name: 'Register' }).click();
  await page.getByRole('button', { name: 'Publish 1.1.0' }).click();
  await expect(page.getByText('1.1.0 published and signed.')).toBeVisible();
  await expectNoA11yViolations(page);
  await screenshot(page, 'releases');

  await context.addCookies([{ name: 'nexus_locale', value: 'bn', url: baseURL ?? '' }]);
  await page.goto('/monitoring');
  await ready(page);
  await expect(heading(page)).toHaveText('মনিটরিং');
  await expectNoA11yViolations(page);
  await screenshot(page, 'monitoring-bn');
});
