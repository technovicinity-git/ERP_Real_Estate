import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { OfflineBanner } from './OfflineBanner.js';

const meta = { title: 'Composites/OfflineBanner', component: OfflineBanner } satisfies Meta<
  typeof OfflineBanner
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'You’re offline',
    desc: 'Changes can’t be saved until the connection is back. We’ll reconnect automatically.',
  },
  bn: {
    title: 'আপনি অফলাইনে আছেন',
    desc: 'সংযোগ ফিরে না আসা পর্যন্ত পরিবর্তন সংরক্ষণ করা যাবে না। আমরা স্বয়ংক্রিয়ভাবে আবার সংযোগ করব।',
  },
};

export const Offline: Story = {
  args: { title: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return <OfflineBanner title={c.title} description={c.desc} />;
  },
};
