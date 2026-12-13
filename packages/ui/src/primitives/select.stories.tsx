import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './select.js';

const meta: Meta<typeof Select> = { title: 'Primitives/Select', component: Select };
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    label: 'Payment mode',
    ph: 'Choose a payment mode',
    group: 'Modes',
    cash: 'Cash',
    cheque: 'Cheque',
    po: 'Pay order',
    bank: 'Bank transfer',
    mobile: 'Mobile banking (bKash, Nagad)',
    online: 'Online (SSLCommerz)',
  },
  bn: {
    label: 'পেমেন্টের মাধ্যম',
    ph: 'পেমেন্টের মাধ্যম বেছে নিন',
    group: 'মাধ্যম',
    cash: 'নগদ',
    cheque: 'চেক',
    po: 'পে অর্ডার',
    bank: 'ব্যাংক ট্রান্সফার',
    mobile: 'মোবাইল ব্যাংকিং (বিকাশ, নগদ)',
    online: 'অনলাইন (SSLCommerz)',
  },
};

function PaymentMode({ globals, open }: { globals: Record<string, unknown>; open?: boolean }) {
  const c = pick(globals, copy);
  return (
    <div className="grid max-w-xs gap-1.5">
      <label htmlFor="mode" className="text-sm font-medium">
        {c.label}
      </label>
      <Select {...(open ? { defaultOpen: true } : {})} defaultValue={open ? 'cheque' : undefined}>
        <SelectTrigger id="mode">
          <SelectValue placeholder={c.ph} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>{c.group}</SelectLabel>
            <SelectItem value="cash">{c.cash}</SelectItem>
            <SelectItem value="cheque">{c.cheque}</SelectItem>
            <SelectItem value="pay_order">{c.po}</SelectItem>
            <SelectItem value="bank_transfer">{c.bank}</SelectItem>
            <SelectItem value="mobile_banking">{c.mobile}</SelectItem>
            <SelectItem value="online">{c.online}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

export const Closed: Story = { render: (_a, { globals }) => <PaymentMode globals={globals} /> };
export const Open: Story = { render: (_a, { globals }) => <PaymentMode globals={globals} open /> };
