import { BookingIcon, SearchIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { Button } from '../primitives/button.js';
import { pick } from '../stories/copy.js';
import { EmptyState } from './EmptyState.js';

const meta = { title: 'Composites/EmptyState', component: EmptyState } satisfies Meta<
  typeof EmptyState
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'No bookings yet',
    desc: 'Bookings record a customer’s confirmed intent to buy a unit, with booking money.',
    create: 'Create booking',
    nrTitle: 'No results for these filters',
    nrDesc: 'Try fewer filters or a different search.',
    clear: 'Clear all filters',
  },
  bn: {
    title: 'এখনও কোনো বুকিং নেই',
    desc: 'বুকিং মানি সহ কোনো ইউনিট কেনার জন্য গ্রাহকের নিশ্চিত আগ্রহ বুকিং-এ সংরক্ষিত হয়।',
    create: 'বুকিং তৈরি করুন',
    nrTitle: 'এই ফিল্টারগুলোর জন্য কোনো ফলাফল নেই',
    nrDesc: 'কম ফিল্টার বা অন্য কোনো সার্চ চেষ্টা করুন।',
    clear: 'সব ফিল্টার মুছুন',
  },
};

export const NoRecordsYet: Story = {
  args: { title: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <EmptyState
        icon={<BookingIcon size={32} />}
        title={c.title}
        description={c.desc}
        action={<Button>{c.create}</Button>}
      />
    );
  },
};

export const NoResults: Story = {
  args: { title: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <EmptyState
        icon={<SearchIcon size={32} />}
        title={c.nrTitle}
        description={c.nrDesc}
        action={<Button variant="outline">{c.clear}</Button>}
      />
    );
  },
};
