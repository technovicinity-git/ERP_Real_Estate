import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs.js';

const meta = { title: 'Primitives/Tabs', component: Tabs } satisfies Meta<typeof Tabs>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    tabs: ['Details', 'Schedule', 'Payments', 'Documents', 'Activity'],
    body: 'Agreement SL-2026-0042 signed on 01 Dec 2026.',
  },
  bn: {
    tabs: ['বিস্তারিত', 'কিস্তির সূচি', 'পেমেন্টসমূহ', 'নথিপত্র', 'কার্যক্রম'],
    body: 'চুক্তি SL-2026-0042 স্বাক্ষরিত হয়েছে ০১ ডিসে ২০২৬।',
  },
};

export const DocumentTabs: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Tabs defaultValue="0" className="max-w-xl">
        <TabsList>
          {c.tabs.map((label, i) => (
            <TabsTrigger key={label} value={String(i)}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {c.tabs.map((label, i) => (
          <TabsContent key={label} value={String(i)}>
            <p className="text-sm">{i === 0 ? c.body : label}</p>
          </TabsContent>
        ))}
      </Tabs>
    );
  },
};
