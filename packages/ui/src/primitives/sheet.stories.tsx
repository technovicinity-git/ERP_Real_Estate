import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { Button } from './button.js';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from './sheet.js';

const meta: Meta<typeof Sheet> = { title: 'Primitives/Sheet', component: Sheet };
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'Unit A-5 — Green Shade Residency',
    desc: '1,450 sft · South facing · 5th floor · Available',
    book: 'Book this unit',
    hold: 'Hold',
  },
  bn: {
    title: 'ইউনিট A-5 — সবুজ ছায়া রেসিডেন্সি',
    desc: '১,৪৫০ বর্গফুট · দক্ষিণমুখী · ৫ম তলা · উপলব্ধ',
    book: 'এই ইউনিটটি বুক করুন',
    hold: 'হোল্ড করুন',
  },
};

export const OpenRight: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Sheet defaultOpen>
        <SheetContent side="right" closeLabel={pick(globals, UI_LABELS).close}>
          <SheetHeader>
            <SheetTitle>{c.title}</SheetTitle>
            <SheetDescription>{c.desc}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-wrap gap-2 px-4">
            <Button>{c.book}</Button>
            <Button variant="outline">{c.hold}</Button>
          </div>
        </SheetContent>
      </Sheet>
    );
  },
};
