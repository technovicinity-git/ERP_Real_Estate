import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { pick } from '../stories/copy.js';
import { ConfirmDialog } from './ConfirmDialog.js';

const meta = { title: 'Composites/ConfirmDialog', component: ConfirmDialog } satisfies Meta<
  typeof ConfirmDialog
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'Cancel money receipt MR-0042?',
    desc: 'This will reverse MR-0042 (৳1,25,000.00) and its accounting entries. The dues it paid become unpaid again.',
    confirm: 'Cancel receipt',
    cancel: 'Keep receipt',
    phraseLabel: 'Type MR-0042 to confirm',
  },
  bn: {
    title: 'মানি রসিদ MR-0042 বাতিল করবেন?',
    desc: 'এটি MR-0042 (৳১,২৫,০০০.০০) এবং এর হিসাব এন্ট্রিগুলো রিভার্স করবে। এটি দিয়ে পরিশোধিত বকেয়াগুলো আবার অপরিশোধিত হয়ে যাবে।',
    confirm: 'রসিদ বাতিল করুন',
    cancel: 'রসিদ রাখুন',
    phraseLabel: 'নিশ্চিত করতে MR-0042 লিখুন',
  },
};

function Demo({
  globals,
  typeToConfirm,
}: {
  globals: Record<string, unknown>;
  typeToConfirm: boolean;
}) {
  const c = pick(globals, copy);
  const [open, setOpen] = useState(true);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      tone="danger"
      title={c.title}
      description={c.desc}
      confirmLabel={c.confirm}
      cancelLabel={c.cancel}
      onConfirm={() => new Promise((resolve) => setTimeout(resolve, 800))}
      {...(typeToConfirm ? { confirmPhrase: 'MR-0042', confirmPhraseLabel: c.phraseLabel } : {})}
    />
  );
}

const base = {
  open: true,
  onOpenChange: () => undefined,
  title: '',
  description: '',
  confirmLabel: '',
  cancelLabel: '',
  onConfirm: () => undefined,
};

export const Danger: Story = {
  args: base,
  render: (_args, { globals }) => <Demo globals={globals} typeToConfirm={false} />,
};

export const TypeToConfirm: Story = {
  args: base,
  render: (_args, { globals }) => <Demo globals={globals} typeToConfirm />,
};
