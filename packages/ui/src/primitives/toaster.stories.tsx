import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect } from 'react';
import { toast } from 'sonner';

import { pick } from '../stories/copy.js';
import { Button } from './button.js';
import { Toaster } from './toaster.js';

const meta = { title: 'Primitives/Toaster', component: Toaster } satisfies Meta<typeof Toaster>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { saved: 'Money receipt MR-0042 saved', show: 'Show toast' },
  bn: { saved: 'মানি রসিদ MR-0042 সংরক্ষিত হয়েছে', show: 'টোস্ট দেখান' },
};

function Demo({
  message,
  show,
  theme,
}: {
  message: string;
  show: string;
  theme: 'light' | 'dark';
}) {
  useEffect(() => {
    toast.success(message, { duration: Infinity });
  }, [message]);
  return (
    <div className="min-h-48">
      <Button onClick={() => toast.success(message)}>{show}</Button>
      <Toaster theme={theme} />
    </div>
  );
}

export const Success: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Demo
        message={c.saved}
        show={c.show}
        theme={globals['theme'] === 'dark' ? 'dark' : 'light'}
      />
    );
  },
};
