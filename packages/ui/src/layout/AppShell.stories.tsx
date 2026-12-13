import { MenuIcon, MoneyReceiptIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';

import { EmptyState } from '../composites/EmptyState.js';
import { PageHeader } from '../composites/PageHeader.js';
import { Button } from '../primitives/button.js';
import { pick, UI_LABELS } from '../stories/copy.js';
import { navGroups } from '../stories/nav-fixture.js';
import { AppShell } from './AppShell.js';
import { Breadcrumbs } from './Breadcrumbs.js';
import { Sidebar } from './Sidebar.js';
import { Topbar } from './Topbar.js';

const meta = { title: 'Layout/AppShell', component: AppShell } satisfies Meta<typeof AppShell>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    crumbs: ['Real Estate', 'Bookings'],
    title: 'Bookings',
    newBooking: 'New booking',
    empty: 'No bookings yet',
    emptyDesc: 'Hold a unit for a customer, then book it here.',
    skip: 'Skip to main content',
  },
  bn: {
    crumbs: ['রিয়েল এস্টেট', 'বুকিং'],
    title: 'বুকিং',
    newBooking: 'নতুন বুকিং',
    empty: 'এখনও কোনো বুকিং নেই',
    emptyDesc: 'গ্রাহকের জন্য একটি ইউনিট হোল্ড করুন, তারপর এখানে বুক করুন।',
    skip: 'মূল বিষয়বস্তুতে যান',
  },
};

function Demo({ globals }: { globals: Record<string, unknown> }) {
  const c = pick(globals, copy);
  const ui = pick(globals, UI_LABELS);
  const [navOpen, setNavOpen] = useState(false);
  const groups = navGroups(globals);
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-background focus:px-3 focus:py-2"
      >
        {c.skip}
      </a>
      <AppShell
        navOpen={navOpen}
        onNavOpenChange={setNavOpen}
        navTitle={ui.mainNav}
        closeLabel={ui.close}
        sidebar={(placement) => (
          <Sidebar
            label={ui.mainNav}
            groups={groups}
            collapsed={placement === 'rail' ? 'auto' : false}
            header={<span className="font-semibold">Nexus</span>}
          />
        )}
        topbar={
          <Topbar
            start={
              <Button
                variant="ghost"
                size="icon"
                className="lg:hidden"
                aria-label={ui.openMenu}
                aria-expanded={navOpen}
                onClick={() => setNavOpen(true)}
              >
                <MenuIcon size={20} />
              </Button>
            }
            end={
              <Button size="sm" variant="ghost">
                Rahim
              </Button>
            }
          />
        }
      >
        <PageHeader
          breadcrumbs={
            <Breadcrumbs
              label={ui.breadcrumbs}
              items={[{ label: c.crumbs[0] ?? '', href: '#' }, { label: c.crumbs[1] ?? '' }]}
            />
          }
          title={c.title}
          primaryAction={
            <Button>
              <MoneyReceiptIcon size={16} />
              {c.newBooking}
            </Button>
          }
        />
        <EmptyState title={c.empty} description={c.emptyDesc} />
      </AppShell>
    </>
  );
}

const args = {
  sidebar: () => null,
  topbar: null,
  children: null,
  navOpen: false,
  onNavOpenChange: () => undefined,
  navTitle: '',
  closeLabel: '',
};

export const Bookings: Story = { args, render: (_a, { globals }) => <Demo globals={globals} /> };
