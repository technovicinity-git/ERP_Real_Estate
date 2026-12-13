// Chart (P2-15/16): marks per value, accessible names, tooltip on focus, table view.
import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Chart } from '../../src/metadata/Chart.js';

const labels = {
  showTable: 'Show table',
  showChart: 'Show chart',
  title: 'Collected by project',
  empty: 'No data',
};
const props = {
  categories: ['Green View', 'Lake Side'],
  series: [
    { key: 'collected', label: 'Collected' },
    { key: 'due', label: 'Due' },
  ],
  rows: [
    { collected: '1250000.00', due: '300000.00' },
    { collected: '845000.50', due: '0' },
  ],
  format: (v: number) => `Tk ${v.toFixed(2)}`,
  labels,
};

describe('Chart', () => {
  it('bars: one mark per value, named for keyboard and screen readers; tooltip on focus', () => {
    render(<Chart type="bar" {...props} />);
    expect(screen.getByRole('group', { name: 'Collected by project' })).toBeTruthy();
    const mark = screen.getByLabelText('Green View, Collected: Tk 1250000.00');
    expect(mark.getAttribute('tabindex')).toBe('0');
    fireEvent.focus(mark);
    expect(screen.getByRole('status').textContent).toContain('Tk 300000.00');
    expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Collected', 'Due']); // legend for 2 series
  });

  it('switches to a table view (identity never colour-alone)', async () => {
    render(<Chart type="line" {...props} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show table' }));
    const table = screen.getByRole('table');
    expect(table.textContent).toContain('Lake Side');
    expect(table.textContent).toContain('Tk 845000.50');
    expect(screen.getByRole('button', { name: 'Show chart' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('pie shows shares; empty data says so', () => {
    const { unmount } = render(<Chart type="pie" {...props} series={[props.series[0]!]} />);
    expect(screen.getByLabelText('Green View: Tk 1250000.00')).toBeTruthy();
    unmount();
    render(<Chart type="bar" {...props} rows={[]} categories={[]} />);
    expect(screen.getByText('No data')).toBeTruthy();
  });
});
