import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, UI_LABELS } from '../stories/copy.js';
import { navGroups } from '../stories/nav-fixture.js';
import { Sidebar } from './Sidebar.js';

const meta = { title: 'Layout/Sidebar', component: Sidebar } satisfies Meta<typeof Sidebar>;
export default meta;
type Story = StoryObj<typeof meta>;

const frame = 'h-[34rem] w-fit border';

export const Expanded: Story = {
  args: { label: '', groups: [] },
  render: (_args, { globals }) => (
    <div className={frame}>
      <Sidebar
        label={pick(globals, UI_LABELS).mainNav}
        groups={navGroups(globals)}
        header={<span className="font-semibold">Nexus ERP</span>}
      />
    </div>
  ),
};

/** User-collapsed: icons only; labels in tooltips and still read by screen readers. */
export const Collapsed: Story = {
  args: { label: '', groups: [] },
  render: (_args, { globals }) => (
    <div className={frame}>
      <Sidebar label={pick(globals, UI_LABELS).mainNav} groups={navGroups(globals)} collapsed />
    </div>
  ),
};
