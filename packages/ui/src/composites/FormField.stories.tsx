import type { Meta, StoryObj } from '@storybook/react-vite';

import { Input } from '../primitives/input.js';
import { pick } from '../stories/copy.js';
import { FormField } from './FormField.js';
import { PasswordInput } from './PasswordInput.js';

const meta = { title: 'Composites/FormField', component: FormField } satisfies Meta<
  typeof FormField
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    user: 'Username or e-mail',
    pass: 'New password',
    hint: 'At least 10 characters. A short sentence is easy to remember and hard to guess.',
    error: 'Use at least 10 characters.',
    show: 'Show password',
    hide: 'Hide password',
  },
  bn: {
    user: 'ইউজারনেম বা ই-মেইল',
    pass: 'নতুন পাসওয়ার্ড',
    hint: 'কমপক্ষে ১০টি অক্ষর। একটি ছোট বাক্য মনে রাখা সহজ, অনুমান করা কঠিন।',
    error: 'কমপক্ষে ১০টি অক্ষর ব্যবহার করুন।',
    show: 'পাসওয়ার্ড দেখান',
    hide: 'পাসওয়ার্ড লুকান',
  },
};

export const WithHintAndError: Story = {
  args: { label: '', children: () => null },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex max-w-sm flex-col gap-4">
        <FormField label={c.user}>{(p) => <Input {...p} autoComplete="username" />}</FormField>
        <FormField label={c.pass} hint={c.hint} error={c.error}>
          {(p) => (
            <PasswordInput {...p} showLabel={c.show} hideLabel={c.hide} defaultValue="short" />
          )}
        </FormField>
      </div>
    );
  },
};
