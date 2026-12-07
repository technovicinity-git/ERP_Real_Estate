import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { BackLink } from './BackLink.js';

const meta = { title: 'Layout/BackLink', component: BackLink } satisfies Meta<typeof BackLink>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { short: 'Sales', long: 'Rent invoices of Green Shade Residency — Phase 2' },
  bn: { short: 'বিক্রয়', long: 'সবুজ ছায়া রেসিডেন্সি — দ্বিতীয় পর্যায়ের ভাড়ার ইনভয়েস' },
};

export const ToList: Story = {
  args: { href: '#', label: '' },
  render: (args, { globals }) => <BackLink {...args} label={pick(globals, copy).short} />,
};

export const LongLabel: Story = {
  args: { href: '#', label: '' },
  render: (args, { globals }) => <BackLink {...args} label={pick(globals, copy).long} />,
};
