import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick, storyLocale } from '../stories/copy.js';
import { DateText } from './DateText.js';

const meta = { title: 'Composites/DateText', component: DateText } satisfies Meta<typeof DateText>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: { due: 'Due date', created: 'Created', updated: 'Last updated' },
  bn: { due: 'পরিশোধের তারিখ', created: 'তৈরি হয়েছে', updated: 'সর্বশেষ হালনাগাদ' },
};

export const Modes: Story = {
  args: { value: '2026-12-01', locale: 'en' },
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    const locale = storyLocale(globals);
    const recent = new Date(Date.now() - 3 * 60 * 60 * 1000);
    return (
      <dl className="grid max-w-md grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        <dt className="text-muted-foreground">{c.due}</dt>
        <dd>
          <DateText value="2026-12-15" locale={locale} />
        </dd>
        <dt className="text-muted-foreground">{c.created}</dt>
        <dd>
          <DateText value="2026-12-01T09:30:00Z" locale={locale} mode="datetime" />
        </dd>
        <dt className="text-muted-foreground">{c.updated}</dt>
        <dd>
          <DateText value={recent} locale={locale} mode="relative" />
        </dd>
      </dl>
    );
  },
};
