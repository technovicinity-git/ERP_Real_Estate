import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { ErrorState } from './ErrorState.js';

const meta = { title: 'Composites/ErrorState', component: ErrorState } satisfies Meta<
  typeof ErrorState
>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'Something went wrong',
    desc: 'The collections could not be loaded. Please try again.',
    ref: 'Error ref: req_01a2313ee30273469cb79879c2167a8a',
  },
  bn: {
    title: 'কিছু একটা সমস্যা হয়েছে',
    desc: 'কালেকশনগুলো লোড করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
    ref: 'ত্রুটির রেফারেন্স: req_01a2313ee30273469cb79879c2167a8a',
  },
};

export const WithRetry: Story = {
  args: { title: '' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <ErrorState
        title={c.title}
        description={c.desc}
        reference={c.ref}
        onRetry={() => undefined}
        retryLabel={pick(globals, UI_LABELS).retry}
      />
    );
  },
};
