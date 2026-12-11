import { formatMoney } from '@nexus/i18n';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { storyLocale } from '../stories/copy.js';
import { Chart } from './Chart.js';

const meta = { title: 'Metadata/Chart', component: Chart } satisfies Meta<typeof Chart>;
export default meta;
type Story = StoryObj<typeof meta>;

const projects = {
  en: ['Green View', 'Lake Side', 'Sky Tower', 'River Bank'],
  bn: ['গ্রিন ভিউ', 'লেক সাইড', 'স্কাই টাওয়ার', 'রিভার ব্যাংক'],
};
const rows = [
  { collected: '1250000.00', due: '300000.00' },
  { collected: '845000.50', due: '120000.00' },
  { collected: '2100000.00', due: '650000.00' },
  { collected: '410000.00', due: '90000.00' },
];
const text = {
  en: {
    showTable: 'Show table',
    showChart: 'Show chart',
    title: 'Collected by project',
    empty: 'No data for this period',
    collected: 'Collected',
    due: 'Due',
  },
  bn: {
    showTable: 'টেবিল দেখুন',
    showChart: 'চার্ট দেখুন',
    title: 'প্রকল্প অনুযায়ী আদায়',
    empty: 'এই সময়ের কোনো তথ্য নেই',
    collected: 'আদায়',
    due: 'বকেয়া',
  },
};

function make(type: 'bar' | 'line' | 'pie', locale: 'en' | 'bn') {
  const c = text[locale];
  return (
    <div className="max-w-2xl">
      <Chart
        type={type}
        categories={projects[locale]}
        series={
          type === 'pie'
            ? [{ key: 'collected', label: c.collected }]
            : [
                { key: 'collected', label: c.collected },
                { key: 'due', label: c.due },
              ]
        }
        rows={rows}
        format={(v) => formatMoney(v.toFixed(2), { locale })}
        labels={c}
      />
    </div>
  );
}

const args = {
  type: 'bar' as const,
  categories: [],
  series: [],
  rows: [],
  format: String,
  labels: text.en,
};
export const Bars: Story = { args, render: (_a, { globals }) => make('bar', storyLocale(globals)) };
export const Lines: Story = {
  args,
  render: (_a, { globals }) => make('line', storyLocale(globals)),
};
export const Pie: Story = { args, render: (_a, { globals }) => make('pie', storyLocale(globals)) };
