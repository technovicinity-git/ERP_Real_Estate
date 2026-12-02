import { PrintIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Button } from './button.js';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip.js';

const meta = { title: 'Primitives/Tooltip', component: Tooltip } satisfies Meta<typeof Tooltip>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { label: 'Print money receipt' },
  bn: { label: 'মানি রসিদ প্রিন্ট করুন' },
};

export const OpenOnIconButton: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="pt-12 pl-4">
        <Tooltip open>
          <TooltipTrigger asChild>
            <Button size="icon" variant="outline" aria-label={c.label}>
              <PrintIcon size={16} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{c.label}</TooltipContent>
        </Tooltip>
      </div>
    );
  },
};
