import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Checkbox } from './checkbox.js';

const meta = { title: 'Primitives/Checkbox', component: Checkbox } satisfies Meta<typeof Checkbox>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    sms: 'Send SMS receipt to the customer',
    email: 'Email a copy',
    locked: 'Post to accounting (always on)',
  },
  bn: {
    sms: 'গ্রাহককে এসএমএস রসিদ পাঠান',
    email: 'ইমেইলে একটি কপি পাঠান',
    locked: 'হিসাবে পোস্ট করুন (সবসময় চালু)',
  },
};

export const States: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="grid gap-3">
        {[
          { id: 'sms', label: c.sms, props: { defaultChecked: true } },
          { id: 'email', label: c.email, props: {} },
          { id: 'locked', label: c.locked, props: { checked: true, disabled: true } },
        ].map(({ id, label, props }) => (
          <div key={id} className="flex min-h-6 items-center gap-2">
            <Checkbox id={id} {...props} />
            <label htmlFor={id} className="text-sm">
              {label}
            </label>
          </div>
        ))}
      </div>
    );
  },
};
