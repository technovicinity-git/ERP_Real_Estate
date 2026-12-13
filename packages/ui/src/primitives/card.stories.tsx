import type { Meta, StoryObj } from '@storybook/react-vite';

import { pick } from '../stories/copy.js';
import { Button } from './button.js';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './card.js';

const meta = { title: 'Primitives/Card', component: Card } satisfies Meta<typeof Card>;
export default meta;
type Story = StoryObj<typeof meta>;

const copy = {
  en: {
    title: 'Next installment',
    desc: 'Installment 7 of 36',
    body: 'Due on 15 Dec 2026 for unit A-5.',
    action: 'Remind',
    footer: 'Send reminder SMS',
  },
  bn: {
    title: 'পরবর্তী কিস্তি',
    desc: '৩৬টির মধ্যে ৭ম কিস্তি',
    body: 'ইউনিট A-5-এর জন্য ১৫ ডিসে ২০২৬ তারিখে পরিশোধযোগ্য।',
    action: 'মনে করান',
    footer: 'রিমাইন্ডার এসএমএস পাঠান',
  },
};

export const WithHeaderAndFooter: Story = {
  render: (_args, { globals }) => {
    const c = pick(globals, copy);
    return (
      <Card className="max-w-sm">
        <CardHeader>
          <CardTitle>{c.title}</CardTitle>
          <CardDescription>{c.desc}</CardDescription>
          <CardAction>
            <Button size="sm" variant="ghost">
              {c.action}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <p className="text-sm">{c.body}</p>
        </CardContent>
        <CardFooter>
          <Button size="sm" variant="outline">
            {c.footer}
          </Button>
        </CardFooter>
      </Card>
    );
  },
};
