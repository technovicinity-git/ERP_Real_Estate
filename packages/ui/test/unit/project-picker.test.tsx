import { cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  projectMatches,
  ProjectPicker,
  type ProjectPickerOption,
} from '../../src/composites/ProjectPicker.js';

afterEach(cleanup);

const user = userEvent.setup();

const P = (id: string, code: string, name: string, group: string, bn?: string) =>
  ({ id, code, name, group, ...(bn ? { keywords: [bn] } : {}) }) satisfies ProjectPickerOption;
const PROJECTS = [
  P('p1', 'LVR', 'Lake View Residence', 'ongoing', 'লেক ভিউ রেসিডেন্স'),
  P('p2', 'GVH', 'Green Valley Heights', 'ongoing'),
  P('p3', 'SCP', 'Sunrise City Plots', 'planning'),
  P('p4', 'OLD', 'Old Town Tower', 'completed'),
  P('p5', 'BNT', 'Banani North Tower', 'ongoing'),
  P('p6', 'UTR', 'Uttara Royal Homes', 'planning'),
];
const GROUPS = [
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'planning', label: 'Planning' },
  { key: 'completed', label: 'Completed' },
];
const LABELS = {
  project: 'Project',
  searchPlaceholder: 'Search projects',
  noResults: 'No project found',
  recent: 'Recent',
};

function setup(props: Partial<Parameters<typeof ProjectPicker>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <ProjectPicker
      projects={PROJECTS}
      groups={GROUPS}
      value="p1"
      onChange={onChange}
      labels={LABELS}
      {...props}
    />,
  );
  return onChange;
}

describe('projectMatches', () => {
  it('every word must be in the code, the name or a keyword; never the id', () => {
    const lvr = PROJECTS[0]!;
    expect(projectMatches(lvr, 'lake res')).toBe(true);
    expect(projectMatches(lvr, 'LVR')).toBe(true);
    expect(projectMatches(lvr, 'লেক')).toBe(true);
    expect(projectMatches(lvr, 'lake valley')).toBe(false);
    expect(projectMatches(lvr, 'p1')).toBe(false);
  });
});

describe('ProjectPicker', () => {
  it('shows the chosen project and is named for screen readers', () => {
    setup();
    expect(
      screen.getByRole('combobox', { name: 'Project: LVR · Lake View Residence' }),
    ).toBeTruthy();
  });

  it('lists recent projects first, then the groups in order', async () => {
    setup({ recentIds: ['p3', 'gone', 'p1'] });
    await user.click(screen.getByRole('combobox'));
    expect(
      screen.getAllByRole('group').map((g) => within(g).getAllByRole('option').length),
    ).toEqual([2, 3, 2, 1]);
    const options = screen.getAllByRole('option').map((o) => o.textContent);
    // Recent: SCP, LVR (an unknown id is skipped), then Ongoing, Planning, Completed.
    expect(options).toEqual([
      'SCPSunrise City Plots',
      'LVRLake View Residence',
      'LVRLake View Residence',
      'GVHGreen Valley Heights',
      'BNTBanani North Tower',
      'SCPSunrise City Plots',
      'UTRUttara Royal Homes',
      'OLDOld Town Tower',
    ]);
  });

  it('a short list has no separate recent group', async () => {
    setup({ projects: PROJECTS.slice(0, 4), recentIds: ['p3'] });
    await user.click(screen.getByRole('combobox'));
    expect(screen.queryByRole('group', { name: 'Recent' })).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });

  it('search finds by name or code (also the other language), each project once', async () => {
    const onChange = setup({ recentIds: ['p2'] });
    await user.click(screen.getByRole('combobox'));
    await user.type(screen.getByPlaceholderText('Search projects'), 'green');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'GVHGreen Valley Heights',
    ]);
    await user.clear(screen.getByPlaceholderText('Search projects'));
    await user.type(screen.getByPlaceholderText('Search projects'), 'লেক');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    // Already the chosen one: no change event.
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says so when nothing matches', async () => {
    setup();
    await user.click(screen.getByRole('combobox'));
    await user.type(screen.getByPlaceholderText('Search projects'), 'zzz');
    expect(screen.getByText('No project found')).toBeTruthy();
  });

  it('keyboard: open, arrow down, Enter picks and closes', async () => {
    const onChange = setup();
    screen.getByRole('combobox').focus();
    await user.keyboard('{Enter}');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith('p2');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('one project: its name, no picker', () => {
    setup({ projects: [PROJECTS[0]!] });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('LVR · Lake View Residence')).toBeTruthy();
  });
});
