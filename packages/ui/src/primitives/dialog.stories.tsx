import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { Button } from './button.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './dialog.js';
import { Input } from './input.js';

const meta: Meta<typeof Dialog> = { title: 'Primitives/Dialog', component: Dialog };
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    open: 'Hold unit',
    title: 'Hold unit A-5 for a customer',
    desc: 'The unit is reserved for the customer until the hold expires; nobody else can book it.',
    hours: 'Hold for (hours)',
    cancel: 'Cancel',
    ok: 'Hold unit',
  },
  bn: {
    open: 'ইউনিট হোল্ড করুন',
    title: 'গ্রাহকের জন্য ইউনিট A-5 হোল্ড করুন',
    desc: 'হোল্ডের মেয়াদ শেষ না হওয়া পর্যন্ত ইউনিটটি গ্রাহকের জন্য সংরক্ষিত থাকবে; অন্য কেউ এটি বুক করতে পারবেন না।',
    hours: 'হোল্ডের সময় (ঘণ্টা)',
    cancel: 'বাতিল',
    ok: 'ইউনিট হোল্ড করুন',
  },
};

export const Open: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Dialog defaultOpen>
        <DialogTrigger asChild>
          <Button>{c.open}</Button>
        </DialogTrigger>
        <DialogContent closeLabel={pick(globals, UI_LABELS).close}>
          <DialogHeader>
            <DialogTitle>{c.title}</DialogTitle>
            <DialogDescription>{c.desc}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor="hours" className="text-sm font-medium">
              {c.hours}
            </label>
            <Input id="hours" type="number" defaultValue={48} />
          </div>
          <DialogFooter>
            <Button variant="outline">{c.cancel}</Button>
            <Button>{c.ok}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  },
};
