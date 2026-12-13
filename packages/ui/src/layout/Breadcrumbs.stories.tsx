import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { Breadcrumbs } from './Breadcrumbs.js';

const meta = { title: 'Layout/Breadcrumbs', component: Breadcrumbs } satisfies Meta<
  typeof Breadcrumbs
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: [
    'Real Estate',
    'Projects',
    'Green Shade Residency — Phase 2, Block C (Dhanmondi)',
    'Unit A-5',
  ],
  bn: ['রিয়েল এস্টেট', 'প্রকল্প', 'সবুজ ছায়া রেসিডেন্সি — দ্বিতীয় পর্যায়, ব্লক সি (ধানমন্ডি)', 'ইউনিট A-5'],
};

export const LongTrail: Story = {
  args: { items: [], label: '' },
  render: (_args, { globals }) => {
    const [a = '', b = '', c = '', d = ''] = pick(globals, copy);
    return (
      <Breadcrumbs
        label={pick(globals, UI_LABELS).breadcrumbs}
        items={[
          { label: a, href: '#' },
          { label: b, href: '#' },
          { label: c, href: '#' },
          { label: d },
        ]}
      />
    );
  },
};
