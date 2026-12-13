import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Input } from './input.js';

const meta = { title: 'Primitives/Input', component: Input } satisfies Meta<typeof Input>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    name: 'Customer name',
    namePh: 'e.g. Rahim Uddin',
    phone: 'Mobile number',
    phoneErr: 'Enter an 11-digit Bangladeshi mobile number',
    help: 'As written on the national ID card',
  },
  bn: {
    name: 'গ্রাহকের নাম',
    namePh: 'যেমন রহিম উদ্দিন',
    phone: 'মোবাইল নম্বর',
    phoneErr: '১১ সংখ্যার বাংলাদেশি মোবাইল নম্বর লিখুন',
    help: 'জাতীয় পরিচয়পত্রে যেমন লেখা আছে',
  },
};

export const WithLabelHelpAndError: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="grid max-w-sm gap-5">
        <div className="grid gap-1.5">
          <label htmlFor="name" className="text-sm font-medium">
            {c.name}
          </label>
          <Input id="name" placeholder={c.namePh} aria-describedby="name-help" />
          <p id="name-help" className="text-xs text-muted-foreground">
            {c.help}
          </p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="phone" className="text-sm font-medium">
            {c.phone}
          </label>
          <Input id="phone" defaultValue="0171234" aria-invalid aria-describedby="phone-err" />
          <p id="phone-err" className="text-xs text-danger">
            {c.phoneErr}
          </p>
        </div>
        <Input aria-label={c.name} disabled defaultValue="Rahim Uddin" />
      </div>
    );
  },
};
