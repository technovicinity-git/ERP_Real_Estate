import { MoneyReceiptIcon, PlusIcon } from '@nexus/icons';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Button } from './button.js';

const meta = { title: 'Primitives/Button', component: Button } satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    primary: 'Receive payment',
    secondary: 'Print statement',
    danger: 'Cancel sale',
    ghost: 'More',
    link: 'View sale',
    add: 'New booking',
  },
  bn: {
    primary: 'পেমেন্ট গ্রহণ করুন',
    secondary: 'স্টেটমেন্ট প্রিন্ট করুন',
    danger: 'বিক্রয় বাতিল করুন',
    ghost: 'আরও',
    link: 'বিক্রয় দেখুন',
    add: 'নতুন বুকিং',
  },
};

export const Variants: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button>
          <MoneyReceiptIcon size={16} />
          {c.primary}
        </Button>
        <Button variant="outline">{c.secondary}</Button>
        <Button variant="secondary">{c.add}</Button>
        <Button variant="destructive">{c.danger}</Button>
        <Button variant="ghost">{c.ghost}</Button>
        <Button variant="link">{c.link}</Button>
        <Button disabled>{c.primary}</Button>
      </div>
    );
  },
};

export const Sizes: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm">{c.add}</Button>
        <Button>{c.add}</Button>
        <Button size="lg">{c.add}</Button>
        <Button size="icon" aria-label={c.add}>
          <PlusIcon size={16} />
        </Button>
      </div>
    );
  },
};
