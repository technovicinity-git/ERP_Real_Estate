import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Textarea } from './textarea.js';

const meta = { title: 'Primitives/Textarea', component: Textarea } satisfies Meta<typeof Textarea>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { label: 'Message', value: 'Dear {{customerName}}, we received {{amount|money}}.' },
  bn: { label: 'বার্তা', value: 'প্রিয় {{customerName}}, {{amount|money}} পেয়েছি।' },
};

export const WithLabel: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex max-w-md flex-col gap-1.5">
        <label htmlFor="story-textarea" className="text-sm font-medium">
          {c.label}
        </label>
        <Textarea id="story-textarea" defaultValue={c.value} />
      </div>
    );
  },
};
