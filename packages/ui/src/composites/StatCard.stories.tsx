import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, storyLocale, UI_LABELS } from '../stories/copy.js';
import { MoneyText } from './MoneyText.js';
import { StatCard } from './StatCard.js';

const meta = { title: 'Composites/StatCard', component: StatCard } satisfies Meta<typeof StatCard>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    collection: 'Collection this month',
    up: '+12% vs last month',
    overdue: 'Overdue amount',
    overdueChange: '+4% vs last month',
    units: 'Units available',
    unitsValue: '128',
    flat: 'No change',
    loading: 'Bookings this month',
  },
  bn: {
    collection: 'এই মাসের কালেকশন',
    up: 'গত মাসের চেয়ে +১২%',
    overdue: 'মেয়াদোত্তীর্ণ বকেয়া',
    overdueChange: 'গত মাসের চেয়ে +৪%',
    units: 'উপলব্ধ ইউনিট',
    unitsValue: '১২৮',
    flat: 'কোনো পরিবর্তন নেই',
    loading: 'এই মাসের বুকিং',
  },
};

export const Dashboard: Story = {
  args: { label: '', value: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    const locale = storyLocale(globals);
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={c.collection}
          value={<MoneyText amount="18750000" locale={locale} />}
          comparison={{ direction: 'up', text: c.up }}
          sparkline={[12, 14, 13, 17, 16, 19, 22]}
        />
        <StatCard
          label={c.overdue}
          value={<MoneyText amount="3240000" locale={locale} />}
          comparison={{ direction: 'up', text: c.overdueChange, sentiment: 'negative' }}
        />
        <StatCard
          label={c.units}
          value={c.unitsValue}
          comparison={{ direction: 'flat', text: c.flat }}
        />
        <StatCard
          label={c.loading}
          value=""
          loading
          loadingLabel={pick(globals, UI_LABELS).loading}
        />
      </div>
    );
  },
};
