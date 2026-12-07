// Metadata form renderer (P2-09 AC): renders a sample entity; conditional rules apply live with
// the same code as the server; formulas recompute; child tables edit; view mode is read-only.
import { validateRecord } from '@nexus/core-metadata';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { MetadataForm } from '../../src/metadata/MetadataForm.js';
import {
  formLabels,
  searchEmployees,
  siteVisit,
  siteVisitForm,
  visitLine,
} from '../../src/stories/metadata-fixture.js';

const ctx = { today: '2026-12-04' };

function Harness({
  initial = {},
  mode = 'create' as const,
}: {
  initial?: Record<string, unknown>;
  mode?: 'create' | 'edit' | 'view';
}) {
  const [record, setRecord] = useState<Record<string, unknown>>(initial);
  const errors = Object.fromEntries(
    validateRecord(siteVisit, record, ctx, { children: { lines: visitLine } }).details.map((d) => [
      d.path,
      d.message,
    ]),
  );
  return (
    <>
      <MetadataForm
        entity={siteVisit}
        form={siteVisitForm}
        children={{ lines: visitLine }}
        record={record}
        onChange={setRecord}
        mode={mode}
        ctx={ctx}
        locale="en"
        labels={formLabels.en}
        errors={errors}
        search={searchEmployees}
        titles={{ host_id: { '0190f0b4-0000-7000-8000-000000000001': 'Karim Ahmed' } }}
      />
      <output data-testid="record">{JSON.stringify(record)}</output>
    </>
  );
}

const user = () => userEvent.setup();

describe('MetadataForm', () => {
  it('renders tabs, sections and labelled fields', () => {
    render(<Harness />);
    expect(screen.getByRole('tab', { name: 'Visit' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Expenses' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Payment' })).toBeTruthy();
    expect(screen.getByLabelText(/Visitor/)).toBeTruthy();
    expect(screen.getByLabelText(/Budget$/)).toBeTruthy();
    // Required marker, and an error from the shared rules.
    expect(screen.getByText('Required')).toBeTruthy();
  });

  it('conditional required/hidden follow the value live (same rules as the server)', async () => {
    const u = user();
    render(<Harness initial={{ visitor: 'Rahman', mode: 'cash' }} />);
    expect(screen.queryByLabelText(/Cheque no\./)).toBeNull();
    // Switch to cheque: the field appears and is required.
    await u.click(screen.getByRole('combobox', { name: /Paid by/ }));
    await u.click(await screen.findByRole('option', { name: 'Cheque' }));
    const cheque = screen.getByLabelText(/Cheque no\./);
    expect(cheque.getAttribute('aria-invalid')).toBe('true');
    await u.type(cheque, 'CHQ-1');
    expect(screen.getByLabelText(/Cheque no\./).getAttribute('aria-invalid')).toBeNull();
  });

  it('recomputes formulas as inputs change (exact decimals)', async () => {
    const u = user();
    render(<Harness initial={{ visitor: 'Rahman' }} />);
    await u.type(screen.getByLabelText(/Budget$/), '1000.10');
    expect(screen.getByTestId('record').textContent).toContain('"budget":"1000.10"');
    const formula = screen.getByText('Budget + VAT').closest('[data-field]')!;
    expect(within(formula as HTMLElement).getAllByText(/1,150\.12/).length).toBeGreaterThan(0);
  });

  it('edits child rows (add, fill, remove)', async () => {
    const u = user();
    render(<Harness initial={{ visitor: 'Rahman' }} />);
    await u.click(screen.getByRole('tab', { name: 'Expenses' }));
    expect(screen.getByText('No rows yet')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Add row' }));
    await u.type(screen.getByRole('textbox', { name: 'Item 1' }), 'Lunch');
    await u.type(screen.getByRole('textbox', { name: 'Amount 1' }), '50.555');
    expect(screen.getByText('At most 2 decimal places')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Remove row 1' }));
    expect(screen.getByTestId('record').textContent).toContain('"lines":[]');
  });

  it('lookup searches through the given function and stores the id', async () => {
    const u = user();
    render(<Harness initial={{ visitor: 'Rahman' }} />);
    await u.click(screen.getByRole('combobox', { name: /Host/ }));
    await u.type(screen.getByPlaceholderText('Type to search'), 'sal');
    await u.click(await screen.findByRole('option', { name: /Salma Begum/ }));
    expect(screen.getByTestId('record').textContent).toContain(
      '0190f0b4-0000-7000-8000-000000000002',
    );
  });

  it('view mode shows values read-only (options, money, lookup titles)', () => {
    render(
      <Harness
        mode="view"
        initial={{
          visitor: 'Rahman',
          mode: 'cheque',
          cheque_no: 'CHQ-1',
          budget: '2500.00',
          host_id: '0190f0b4-0000-7000-8000-000000000001',
        }}
      />,
    );
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.getByText('Cheque')).toBeTruthy();
    expect(screen.getByText('Karim Ahmed')).toBeTruthy();
    expect(screen.getAllByText(/2,500\.00/).length).toBeGreaterThan(0);
  });
});

describe('MetadataForm: a table field placed as a plain field', () => {
  // Some module forms list a child table as `{ field: 'lines' }`; it must still be a table,
  // never the rows' raw JSON (the price list's rates and premiums showed JSON before).
  const asField = {
    ...siteVisitForm,
    layout: {
      tabs: siteVisitForm.layout.tabs.map((tab) => ({
        ...tab,
        sections: tab.sections.map((section) => ({
          ...section,
          items: section.items.map((item) =>
            'childTable' in item ? { field: item.childTable } : item,
          ),
        })),
      })),
    },
  };
  const rows = [{ item: 'Brochure', amount: '2500.00' }];

  it.each(['view', 'edit'] as const)('renders a table in %s mode', (mode) => {
    render(
      <MetadataForm
        entity={siteVisit}
        form={asField}
        children={{ lines: visitLine }}
        record={{ lines: rows }}
        onChange={() => undefined}
        mode={mode}
        ctx={ctx}
        locale="en"
        labels={formLabels.en}
        errors={{}}
      />,
    );
    expect(screen.getAllByRole('table').length).toBeGreaterThan(0);
    expect(screen.queryByText(/"item":/)).toBeNull();
  });
});
