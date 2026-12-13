import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Badge } from './badge.js';

const meta = { title: 'Primitives/Badge', component: Badge } satisfies Meta<typeof Badge>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { a: 'New', b: 'Draft', c: 'Overdue', d: '3 pending' },
  bn: { a: 'নতুন', b: 'খসড়া', c: 'মেয়াদোত্তীর্ণ', d: '৩টি অপেক্ষমাণ' },
};

export const Variants: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex flex-wrap gap-2">
        <Badge>{c.a}</Badge>
        <Badge variant="secondary">{c.b}</Badge>
        <Badge variant="destructive">{c.c}</Badge>
        <Badge variant="outline">{c.d}</Badge>
      </div>
    );
  },
};
