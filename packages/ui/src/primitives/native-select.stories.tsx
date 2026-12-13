import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { NativeSelect } from './native-select.js';

const meta = {
  title: 'Primitives/NativeSelect',
  component: NativeSelect,
} satisfies Meta<typeof NativeSelect>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { label: 'Operator', is: 'is', isNot: 'is not', empty: 'is empty' },
  bn: { label: 'অপারেটর', is: 'হলে', isNot: 'না হলে', empty: 'খালি' },
};

/** Dense editors (Studio rule builder): the browser's own select, styled like Input. */
export const Labelled: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="grid max-w-xs gap-1.5">
        <label htmlFor="op" className="text-sm font-medium">
          {c.label}
        </label>
        <NativeSelect id="op" defaultValue="eq">
          <option value="eq">{c.is}</option>
          <option value="ne">{c.isNot}</option>
          <option value="empty">{c.empty}</option>
        </NativeSelect>
      </div>
    );
  },
};
