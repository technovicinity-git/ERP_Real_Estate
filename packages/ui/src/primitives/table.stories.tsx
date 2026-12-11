import type { Meta, StoryObj } from '@storybook/react-vite';

import { StatusBadge } from '../composites/StatusBadge.js';
import { pick } from '../stories/copy.js';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './table.js';

const meta = { title: 'Primitives/Table', component: Table } satisfies Meta<typeof Table>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    caption: 'Users of Demo Developers Ltd.',
    name: 'Name',
    username: 'Username',
    status: 'Status',
    active: 'Active',
    inactive: 'Inactive',
    rows: [
      ['Salma Begum', 'salma'],
      ['Karim Ahmed', 'karim'],
    ],
  },
  bn: {
    caption: 'ডেমো ডেভেলপার্স লিমিটেডের ব্যবহারকারী',
    name: 'নাম',
    username: 'ইউজারনেম',
    status: 'অবস্থা',
    active: 'সক্রিয়',
    inactive: 'নিষ্ক্রিয়',
    rows: [
      ['সালমা বেগম', 'salma'],
      ['করিম আহমেদ', 'karim'],
    ],
  },
};

export const Default: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Table>
        <TableCaption>{c.caption}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{c.name}</TableHead>
            <TableHead scope="col">{c.username}</TableHead>
            <TableHead scope="col">{c.status}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {c.rows.map(([name, user], i) => (
            <TableRow key={user}>
              <TableCell className="font-medium">{name}</TableCell>
              <TableCell>{user}</TableCell>
              <TableCell>
                <StatusBadge tone={i === 0 ? 'success' : 'neutral'}>
                  {i === 0 ? c.active : c.inactive}
                </StatusBadge>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  },
};
