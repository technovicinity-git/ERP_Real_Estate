import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, storyLocale } from '../stories/copy.js';
import { MoneyText } from './MoneyText.js';

const meta = { title: 'Composites/MoneyText', component: MoneyText } satisfies Meta<
  typeof MoneyText
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    caption: 'Amounts (right-aligned, tabular figures)',
    item: 'Item',
    amount: 'Amount',
    rows: ['Booking money', 'Down payment', 'Refund (cancellation)', 'Project total'],
  },
  bn: {
    caption: 'টাকার পরিমাণ (ডানে সাজানো, সমান প্রস্থের অঙ্ক)',
    item: 'বিবরণ',
    amount: 'পরিমাণ',
    rows: ['বুকিং মানি', 'ডাউন পেমেন্ট', 'ফেরত (বাতিলকরণ)', 'প্রকল্পের মোট'],
  },
};

const AMOUNTS = ['750000', '1500000', '-125000.5', '9999999999999999.99'];

export const InATable: Story = {
  args: { amount: '0', locale: 'en' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    const locale = storyLocale(globals);
    return (
      <table className="w-full max-w-xl text-sm">
        <caption className="pb-2 text-left text-muted-foreground">{c.caption}</caption>
        <thead>
          <tr className="border-b">
            <th scope="col" className="py-2 text-left font-medium">
              {c.item}
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              {c.amount}
            </th>
          </tr>
        </thead>
        <tbody>
          {AMOUNTS.map((amount, i) => (
            <tr key={amount} className="h-row border-b">
              <td>{c.rows[i]}</td>
              <td className="text-right">
                <MoneyText amount={amount} locale={locale} highlightNegative />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  },
};

export const Groupings: Story = {
  args: { amount: '0', locale: 'en' },
  render: (_args, { globals }) => {
    const locale = storyLocale(globals);
    return (
      <div className="grid gap-1 text-lg">
        <MoneyText amount="12500000" locale={locale} />
        <MoneyText amount="12500000" locale={locale} grouping="international" />
        <MoneyText amount="12500000" locale={locale} digits="latn" />
        <MoneyText amount="2500" locale={locale} currency="USD" grouping="international" />
      </div>
    );
  },
};
