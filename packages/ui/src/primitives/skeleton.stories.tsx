import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { Skeleton } from './skeleton.js';

const meta = { title: 'Primitives/Skeleton', component: Skeleton } satisfies Meta<typeof Skeleton>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A list page loading: skeleton rows shaped like the real rows (14 §4.1). */
export const ListRows: Story = {
  render: (_args, { globals }) => (
    <div role="status" className="grid max-w-2xl gap-2">
      <span className="sr-only">{pick(globals, UI_LABELS).loading}</span>
      <Skeleton className="h-7 w-48" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex h-row items-center gap-4">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  ),
};
