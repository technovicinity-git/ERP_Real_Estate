import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Button } from './button.js';
import { Popover, PopoverContent, PopoverTrigger } from './popover.js';

const meta: Meta<typeof Popover> = { title: 'Primitives/Popover', component: Popover };
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    trigger: 'Unit A-5',
    title: 'Unit A-5',
    body: '1,450 sft · South facing · Held by Rahim Uddin until 03 Dec 2026, 6:00 PM',
  },
  bn: {
    trigger: 'ইউনিট A-5',
    title: 'ইউনিট A-5',
    body: '১,৪৫০ বর্গফুট · দক্ষিণমুখী · রহিম উদ্দিনের জন্য ০৩ ডিসে ২০২৬, সন্ধ্যা ৬:০০ পর্যন্ত হোল্ড করা',
  },
};

export const Open: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="pb-40">
        <Popover defaultOpen>
          <PopoverTrigger asChild>
            <Button variant="outline">{c.trigger}</Button>
          </PopoverTrigger>
          <PopoverContent align="start">
            <p className="font-semibold">{c.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{c.body}</p>
          </PopoverContent>
        </Popover>
      </div>
    );
  },
};
