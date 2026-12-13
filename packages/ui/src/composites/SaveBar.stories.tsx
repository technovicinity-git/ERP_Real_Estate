import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { SaveBar } from './SaveBar.js';

const meta = { title: 'Composites/SaveBar', component: SaveBar } satisfies Meta<typeof SaveBar>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    message: '3 unsaved changes',
    save: 'Save',
    saving: 'Saving…',
    discard: 'Discard',
    region: 'Unsaved changes',
  },
  bn: {
    message: '৩টি পরিবর্তন সংরক্ষণ হয়নি',
    save: 'সংরক্ষণ',
    saving: 'সংরক্ষণ হচ্ছে…',
    discard: 'বাতিল',
    region: 'সংরক্ষণ না করা পরিবর্তন',
  },
};

const base = {
  dirty: true,
  message: '',
  saveLabel: '',
  savingLabel: '',
  discardLabel: '',
  regionLabel: '',
  onSave: () => undefined,
  onDiscard: () => undefined,
};

export const Dirty: Story = {
  args: base,
  render: (args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <SaveBar
        {...args}
        message={c.message}
        saveLabel={c.save}
        savingLabel={c.saving}
        discardLabel={c.discard}
        regionLabel={c.region}
      />
    );
  },
};

export const Saving: Story = {
  args: { ...base, saving: true },
  render: Dirty.render!,
};
