import { MoneyReceiptIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { Breadcrumbs } from '../layout/Breadcrumbs.js';
import { Button } from '../primitives/button.js';
import { pick, storyLocale, UI_LABELS } from '../stories/copy.js';
import { MoneyText } from './MoneyText.js';
import { PageHeader } from './PageHeader.js';
import { StatusBadge } from './StatusBadge.js';

const meta = { title: 'Composites/PageHeader', component: PageHeader } satisfies Meta<
  typeof PageHeader
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    crumbs: ['Real Estate', 'Sales', 'SL-2026-0042'],
    title: 'SL-2026-0042 — Rahim Uddin, unit A-5, Green Shade Residency',
    status: 'Active',
    customer: 'Customer: Rahim Uddin',
    outstanding: 'Outstanding:',
    receive: 'Receive payment',
    print: 'Print statement',
  },
  bn: {
    crumbs: ['রিয়েল এস্টেট', 'বিক্রয়', 'SL-2026-0042'],
    title: 'SL-2026-0042 — রহিম উদ্দিন, ইউনিট A-5, সবুজ ছায়া রেসিডেন্সি',
    status: 'সক্রিয়',
    customer: 'গ্রাহক: রহিম উদ্দিন',
    outstanding: 'বকেয়া:',
    receive: 'পেমেন্ট গ্রহণ করুন',
    print: 'স্টেটমেন্ট প্রিন্ট করুন',
  },
};

export const Document: Story = {
  args: { title: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    const locale = storyLocale(globals);
    return (
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={pick(globals, UI_LABELS).breadcrumbs}
            items={[
              { label: c.crumbs[0] ?? '', href: '#' },
              { label: c.crumbs[1] ?? '', href: '#' },
              { label: c.crumbs[2] ?? '' },
            ]}
          />
        }
        title={c.title}
        status={<StatusBadge tone="success">{c.status}</StatusBadge>}
        meta={
          <>
            <span>{c.customer}</span>
            <span>
              {c.outstanding} <MoneyText amount="2450000" locale={locale} />
            </span>
          </>
        }
        actions={<Button variant="outline">{c.print}</Button>}
        primaryAction={
          <Button>
            <MoneyReceiptIcon size={16} />
            {c.receive}
          </Button>
        }
      />
    );
  },
};
