import { PlusIcon, SearchIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { Button } from '../primitives/button.js';
import { Input } from '../primitives/input.js';
import { pick } from '../stories/copy.js';
import { Topbar } from './Topbar.js';

const meta = { title: 'Layout/Topbar', component: Topbar } satisfies Meta<typeof Topbar>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    company: 'ABC Properties Ltd.',
    search: 'Search units, customers, receipts (Ctrl+K)',
    newLabel: 'New',
    user: 'Rahim Uddin',
  },
  bn: {
    company: 'এবিসি প্রপার্টিজ লিমিটেড',
    search: 'ইউনিট, গ্রাহক, রসিদ খুঁজুন (Ctrl+K)',
    newLabel: 'নতুন',
    user: 'রহিম উদ্দিন',
  },
};

export const WithSearchAndActions: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Topbar
        start={
          <>
            <span className="font-semibold">Nexus ERP</span>
            <Button variant="outline" size="sm">
              {c.company}
            </Button>
          </>
        }
        center={
          <div className="relative max-w-md">
            <SearchIcon
              size={16}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
            />
            <Input aria-label={c.search} placeholder={c.search} className="pl-9" />
          </div>
        }
        end={
          <>
            <Button size="sm">
              <PlusIcon size={16} />
              {c.newLabel}
            </Button>
            <Button size="sm" variant="ghost">
              {c.user}
            </Button>
          </>
        }
      />
    );
  },
};
