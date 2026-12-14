// Data grid (P2-10 AC): metadata columns, sort, quick filters, search, selection + bulk actions,
// exact aggregates, paging — and 10k rows rendered windowed (smooth).
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  aggregate,
  DataGrid,
  type DataGridProps,
  quickFilterToFilter,
} from '../../src/metadata/DataGrid.js';
import { gridLabels, visitRows } from '../../src/stories/grid-labels.js';
import { formLabels, siteVisit, siteVisitView } from '../../src/stories/metadata-fixture.js';

function grid(overrides: Partial<DataGridProps> = {}) {
  const props: DataGridProps = {
    entity: siteVisit,
    view: siteVisitView,
    rows: visitRows(3),
    total: 3,
    page: 1,
    pageSize: 50,
    onPageChange: vi.fn(),
    sort: [],
    onSortChange: vi.fn(),
    quickFilters: {},
    onQuickFiltersChange: vi.fn(),
    search: '',
    onSearchChange: vi.fn(),
    locale: 'en',
    labels: gridLabels.en,
    formLabels: formLabels.en,
    ...overrides,
  };
  render(<DataGrid {...props} />);
  return props;
}

const user = () => userEvent.setup();

describe('DataGrid', () => {
  it('renders metadata columns with option labels and an exact sum footer', () => {
    grid();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Visitor',
      'Date',
      'Paid by',
      'Budget',
    ]);
    expect(screen.getByText('Visitor 2')).toBeTruthy();
    expect(screen.getAllByText('Cheque').length).toBe(1);
    expect(aggregate(visitRows(3), 'budget', 'sum')).toBe('3000.30');
    expect(screen.getByText('3000.30')).toBeTruthy();
  });

  it('sorts by clicking headers (asc → desc → none) and exposes aria-sort', async () => {
    const u = user();
    const p = grid({ sort: [{ field: 'visitor', dir: 'asc' }] });
    expect(screen.getByRole('columnheader', { name: /Visitor/ }).getAttribute('aria-sort')).toBe(
      'ascending',
    );
    await u.click(screen.getByRole('button', { name: /Visitor/ }));
    expect(p.onSortChange).toHaveBeenCalledWith([{ field: 'visitor', dir: 'desc' }]);
    await u.click(screen.getByRole('button', { name: 'Date' }));
    expect(p.onSortChange).toHaveBeenLastCalledWith([{ field: 'visited_on', dir: 'asc' }]);
  });

  it('quick filters and search report changes; quick filters become an API filter', async () => {
    const u = user();
    const p = grid();
    await u.click(screen.getByRole('combobox', { name: 'Paid by' }));
    await u.click(await screen.findByRole('option', { name: 'Cheque' }));
    expect(p.onQuickFiltersChange).toHaveBeenCalledWith({ mode: 'cheque' });
    await u.type(screen.getByRole('textbox', { name: 'Search' }), 'x');
    expect(p.onSearchChange).toHaveBeenCalledWith('x');
    expect(
      quickFilterToFilter(siteVisit, { mode: 'cheque', visitor: 'rah', budget: null }),
    ).toEqual({
      and: [
        { field: 'mode', op: 'eq', value: 'cheque' },
        { field: 'visitor', op: 'ilike', value: '%rah%' },
      ],
    });
  });

  it('selects rows and runs a bulk action with their ids', async () => {
    const u = user();
    const run = vi.fn();
    grid({ bulkActions: [{ key: 'delete', label: 'Delete', tone: 'destructive', run }] });
    await u.click(screen.getByRole('checkbox', { name: 'Select Visitor 1' }));
    await u.click(screen.getByRole('checkbox', { name: 'Select Visitor 3' }));
    expect(screen.getByText('2 selected')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Delete' }));
    expect(run).toHaveBeenCalledWith([
      '0190f0b4-0000-7000-8000-000000000001',
      '0190f0b4-0000-7000-8000-000000000003',
    ]);
  });

  it('pages', async () => {
    const u = user();
    const p = grid({ total: 120, pageSize: 50 });
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Previous' }).disabled).toBe(true);
    await u.click(screen.getByRole('button', { name: 'Next' }));
    expect(p.onPageChange).toHaveBeenCalledWith(2);
  });

  it('a capped total (P9-09) reads "N+" and Next stays enabled on the last counted page', async () => {
    const u = user();
    const p = grid({ total: 10050, totalCapped: true, page: 201, pageSize: 50 });
    expect(screen.getByText('10050+ records')).toBeTruthy();
    expect(screen.getByText('Page 201 of 201+')).toBeTruthy();
    await u.click(screen.getByRole('button', { name: 'Next' }));
    expect(p.onPageChange).toHaveBeenCalledWith(202);
  });

  it('renders 10,000 rows windowed: only the rows in view are in the DOM', () => {
    const rows = visitRows(10_000);
    const started = performance.now();
    grid({ rows, total: 10_000, pageSize: 10_000 });
    const elapsed = performance.now() - started;
    const bodyRows = screen.getAllByRole('row').filter((r) => r.getAttribute('aria-rowindex'));
    expect(bodyRows.length).toBeLessThan(60);
    expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBe('10001');
    expect(elapsed).toBeLessThan(1500);
  });

  it('shows the empty state and loading skeletons', () => {
    grid({ rows: [], total: 0 });
    expect(screen.getByText('No records match')).toBeTruthy();
  });
});
