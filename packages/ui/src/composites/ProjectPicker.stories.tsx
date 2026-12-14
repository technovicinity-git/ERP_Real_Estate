import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { pick } from '../stories/copy.js';
import { ProjectPicker, type ProjectPickerOption } from './ProjectPicker.js';

const meta = {
  title: 'Composites/ProjectPicker',
  component: ProjectPicker,
} satisfies Meta<typeof ProjectPicker>;
export default meta;
type Story = StoryObj<typeof meta>;

const NAMES: [string, string, string, string][] = [
  ['LVR', 'Lake View Residence', 'লেক ভিউ রেসিডেন্স', 'ongoing'],
  ['GVH', 'Green Valley Heights', 'গ্রিন ভ্যালি হাইটস', 'ongoing'],
  ['SCP', 'Sunrise City Plots', 'সানরাইজ সিটি প্লটস', 'ongoing'],
  ['BNT', 'Banani North Tower', 'বনানী নর্থ টাওয়ার', 'ongoing'],
  ['UTR', 'Uttara Royal Homes', 'উত্তরা রয়্যাল হোমস', 'ongoing'],
  ['MPR', 'Mirpur Palm Residency', 'মিরপুর পাম রেসিডেন্সি', 'ongoing'],
  ['DHN', 'Dhanmondi Lake Point', 'ধানমন্ডি লেক পয়েন্ট', 'ongoing'],
  ['BSH', 'Bashundhara Orchid', 'বসুন্ধরা অর্কিড', 'ongoing'],
  ['PRB', 'Purbachal Garden City', 'পূর্বাচল গার্ডেন সিটি', 'planning'],
  ['KRN', 'Keraniganj River Bank', 'কেরানীগঞ্জ রিভার ব্যাংক', 'planning'],
  ['SVR', 'Savar Green Plots', 'সাভার গ্রিন প্লটস', 'planning'],
  ['GLS', 'Gulshan Skyline', 'গুলশান স্কাইলাইন', 'completed'],
  ['MTJ', 'Motijheel Trade Centre', 'মতিঝিল ট্রেড সেন্টার', 'completed'],
  [
    'BRD',
    'Baridhara Diplomatic Zone Apartments',
    'বারিধারা ডিপ্লোমেটিক জোন অ্যাপার্টমেন্টস',
    'completed',
  ],
];

const copy = {
  en: {
    labels: {
      project: 'Project',
      searchPlaceholder: 'Search by code or name',
      noResults: 'No project found',
      recent: 'Recent',
    },
    groups: [
      { key: 'ongoing', label: 'Ongoing' },
      { key: 'planning', label: 'Planning' },
      { key: 'completed', label: 'Completed' },
    ],
  },
  bn: {
    labels: {
      project: 'প্রকল্প',
      searchPlaceholder: 'কোড বা নাম দিয়ে খুঁজুন',
      noResults: 'কোনো প্রকল্প পাওয়া যায়নি',
      recent: 'সাম্প্রতিক',
    },
    groups: [
      { key: 'ongoing', label: 'চলমান' },
      { key: 'planning', label: 'পরিকল্পনাধীন' },
      { key: 'completed', label: 'সম্পন্ন' },
    ],
  },
};

const projects = (bn: boolean): ProjectPickerOption[] =>
  NAMES.map(([code, en, b, group], i) => ({
    id: `p${i}`,
    code,
    name: bn ? b : en,
    keywords: [bn ? en : b],
    group,
  }));

function Demo({ bn, open }: { bn: boolean; open: boolean }) {
  const c = bn ? copy.bn : copy.en;
  const [value, setValue] = useState('p2');
  return (
    <div className="flex justify-end pb-[26rem]">
      <ProjectPicker
        projects={projects(bn)}
        groups={c.groups}
        recentIds={['p2', 'p9', 'p0']}
        value={value}
        onChange={setValue}
        labels={c.labels}
        defaultOpen={open}
      />
    </div>
  );
}

/** Fourteen projects: recent first, then ongoing / planning / completed; type to search. */
export const ManyProjects: Story = {
  args: { projects: [], groups: [], value: null, onChange: () => {}, labels: copy.en.labels },
  render: (_args, { globals }) => <Demo bn={pick(globals, { en: false, bn: true })} open />,
};

export const Closed: Story = {
  args: ManyProjects.args,
  render: (_args, { globals }) => <Demo bn={pick(globals, { en: false, bn: true })} open={false} />,
};

/** Only one project the user can see: its name, no picker. */
export const OneProject: Story = {
  args: ManyProjects.args,
  render: (_args, { globals }) => {
    const bn = pick(globals, { en: false, bn: true });
    return (
      <ProjectPicker
        projects={projects(bn).slice(0, 1)}
        groups={(bn ? copy.bn : copy.en).groups}
        value="p0"
        onChange={() => {}}
        labels={(bn ? copy.bn : copy.en).labels}
      />
    );
  },
};
