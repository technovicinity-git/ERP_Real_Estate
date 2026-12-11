import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { PasswordInput } from './PasswordInput.js';

const meta = { title: 'Composites/PasswordInput', component: PasswordInput } satisfies Meta<
  typeof PasswordInput
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { label: 'Password', show: 'Show password', hide: 'Hide password' },
  bn: { label: 'পাসওয়ার্ড', show: 'পাসওয়ার্ড দেখান', hide: 'পাসওয়ার্ড লুকান' },
};

export const Default: Story = {
  args: { showLabel: '', hideLabel: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="max-w-sm">
        <PasswordInput
          aria-label={c.label}
          showLabel={c.show}
          hideLabel={c.hide}
          defaultValue="Secret-pass-1"
        />
      </div>
    );
  },
};
