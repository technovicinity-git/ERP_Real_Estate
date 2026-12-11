import { BookingIcon, DashboardIcon, LanguageIcon, MoonIcon, UnitIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from './command.js';

const meta = { title: 'Primitives/Command', component: Command } satisfies Meta<typeof Command>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    label: 'Search pages and actions',
    placeholder: 'Search pages and actions…',
    empty: 'No results',
    navigate: 'Navigate',
    actions: 'Actions',
    dashboard: 'Dashboard',
    units: 'Units',
    bookings: 'Bookings',
    language: 'Switch language to বাংলা',
    dark: 'Turn on dark mode',
    title: 'Command palette',
    desc: 'Type to search, use the arrow keys to move and Enter to open.',
    close: 'Close',
  },
  bn: {
    label: 'পেজ ও কাজ খুঁজুন',
    placeholder: 'পেজ ও কাজ খুঁজুন…',
    empty: 'কোনো ফলাফল নেই',
    navigate: 'যান',
    actions: 'কাজ',
    dashboard: 'ড্যাশবোর্ড',
    units: 'ইউনিট',
    bookings: 'বুকিং',
    language: 'ভাষা পরিবর্তন করে English করুন',
    dark: 'ডার্ক মোড চালু করুন',
    title: 'কমান্ড প্যালেট',
    desc: 'খুঁজতে টাইপ করুন, তীর কী দিয়ে সরান এবং খুলতে Enter চাপুন।',
    close: 'বন্ধ করুন',
  },
};

type Copy = (typeof copy)['en'];

function Items({ c }: { c: Copy }) {
  return (
    <>
      <CommandInput placeholder={c.placeholder} aria-label={c.label} />
      <CommandList>
        <CommandEmpty>{c.empty}</CommandEmpty>
        <CommandGroup heading={c.navigate}>
          <CommandItem>
            <DashboardIcon size={16} />
            {c.dashboard}
          </CommandItem>
          <CommandItem>
            <UnitIcon size={16} />
            {c.units}
          </CommandItem>
          <CommandItem>
            <BookingIcon size={16} />
            {c.bookings}
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={c.actions}>
          <CommandItem>
            <LanguageIcon size={16} />
            {c.language}
          </CommandItem>
          <CommandItem>
            <MoonIcon size={16} />
            {c.dark}
            <CommandShortcut>Ctrl D</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </>
  );
}

export const Inline: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Command label={c.label} className="max-w-md border shadow-1">
        <Items c={c} />
      </Command>
    );
  },
};

export const InDialog: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <CommandDialog
        defaultOpen
        title={c.title}
        description={c.desc}
        closeLabel={c.close}
        commandProps={{ label: c.label }}
      >
        <Items c={c} />
      </CommandDialog>
    );
  },
};
