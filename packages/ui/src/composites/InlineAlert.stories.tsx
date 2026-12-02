import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { InlineAlert } from './InlineAlert.js';

const meta = { title: 'Composites/InlineAlert', component: InlineAlert } satisfies Meta<
  typeof InlineAlert
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    danger: 'The username or password is incorrect.',
    info: 'Your session ended. Sign in again to continue.',
    success: 'Password changed. Other devices have been signed out.',
  },
  bn: {
    danger: 'ইউজারনেম বা পাসওয়ার্ড সঠিক নয়।',
    info: 'আপনার সেশন শেষ হয়েছে। চালিয়ে যেতে আবার সাইন ইন করুন।',
    success: 'পাসওয়ার্ড পরিবর্তন হয়েছে। অন্য ডিভাইসগুলো থেকে সাইন আউট করা হয়েছে।',
  },
};

export const Tones: Story = {
  args: { children: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex max-w-md flex-col gap-3">
        <InlineAlert tone="danger">{c.danger}</InlineAlert>
        <InlineAlert tone="info">{c.info}</InlineAlert>
        <InlineAlert tone="success">{c.success}</InlineAlert>
      </div>
    );
  },
};
