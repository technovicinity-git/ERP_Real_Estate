import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { STATUS_TONES, StatusBadge, type StatusTone } from './StatusBadge.js';

const meta = { title: 'Composites/StatusBadge', component: StatusBadge } satisfies Meta<
  typeof StatusBadge
>;
export default meta;
type Story = StoryObj<typeof meta>;

const LABELS: { en: Record<StatusTone, string>; bn: Record<StatusTone, string> } = {
  en: {
    neutral: 'Draft',
    success: 'Posted',
    warning: 'Pending approval',
    danger: 'Overdue',
    info: 'Submitted',
    available: 'Available',
    held: 'Held',
    booked: 'Booked',
    sold: 'Sold',
    registered: 'Registered',
    'handed-over': 'Handed over',
    blocked: 'Blocked',
    'not-for-sale': 'Not for sale',
  },
  bn: {
    neutral: 'খসড়া',
    success: 'পোস্ট করা হয়েছে',
    warning: 'অনুমোদনের অপেক্ষায়',
    danger: 'মেয়াদোত্তীর্ণ',
    info: 'জমা দেওয়া হয়েছে',
    available: 'উপলব্ধ',
    held: 'হোল্ড করা',
    booked: 'বুক করা',
    sold: 'বিক্রিত',
    registered: 'রেজিস্ট্রিকৃত',
    'handed-over': 'হস্তান্তরিত',
    blocked: 'ব্লক করা',
    'not-for-sale': 'বিক্রয়ের জন্য নয়',
  },
};

export const AllTones: Story = {
  args: { children: '' },
  render: (_args, { globals }) => {
    const labels = pick(globals, LABELS);
    return (
      <div className="grid gap-4">
        {(['subtle', 'solid'] as const).map((variant) => (
          <div key={variant} className="flex flex-wrap gap-2">
            {STATUS_TONES.map((tone) => (
              <StatusBadge key={tone} tone={tone} variant={variant}>
                {labels[tone]}
              </StatusBadge>
            ))}
          </div>
        ))}
      </div>
    );
  },
};
