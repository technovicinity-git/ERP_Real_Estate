// Primitives without interactive state: Badge, Card, Input, NativeSelect, Skeleton.
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { Badge } from '../../src/primitives/badge.js';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../../src/primitives/card.js';
import { Input } from '../../src/primitives/input.js';
import { NativeSelect } from '../../src/primitives/native-select.js';
import { Skeleton } from '../../src/primitives/skeleton.js';
import { Textarea } from '../../src/primitives/textarea.js';

describe('Badge', () => {
  it('renders text with variant classes and merges className', () => {
    render(
      <Badge variant="destructive" className="ml-2">
        Overdue
      </Badge>,
    );
    const badge = screen.getByText('Overdue');
    expect(badge.className).toContain('bg-danger');
    expect(badge.className).toContain('ml-2');
  });

  it('asChild renders the child element', () => {
    render(
      <Badge asChild>
        <a href="/x">Link badge</a>
      </Badge>,
    );
    expect(screen.getByRole('link', { name: 'Link badge' }).className).toContain('rounded-sm');
  });
});

describe('Card', () => {
  it('renders all parts with their slots', () => {
    const { container } = render(
      <Card>
        <CardHeader>
          <CardTitle>Next installment</CardTitle>
          <CardDescription>7 of 36</CardDescription>
          <CardAction>action</CardAction>
        </CardHeader>
        <CardContent>body</CardContent>
        <CardFooter>footer</CardFooter>
      </Card>,
    );
    for (const slot of [
      'card',
      'card-header',
      'card-title',
      'card-description',
      'card-action',
      'card-content',
      'card-footer',
    ]) {
      expect(container.querySelector(`[data-slot="${slot}"]`), slot).not.toBeNull();
    }
    expect(container.querySelector('[data-slot="card"]')?.className).toContain('rounded-card');
  });
});

describe('NativeSelect', () => {
  it('is a labelled native combobox and selects by keyboard', async () => {
    render(
      <>
        <label htmlFor="s">Operator</label>
        <NativeSelect id="s" defaultValue="eq">
          <option value="eq">is</option>
          <option value="ne">is not</option>
        </NativeSelect>
      </>,
    );
    const select = screen.getByRole('combobox', { name: 'Operator' });
    await userEvent.setup().selectOptions(select, 'ne');
    expect((select as HTMLSelectElement).value).toBe('ne');
    expect(select.getAttribute('data-slot')).toBe('native-select');
  });
});

describe('Input', () => {
  it('is labelled, typeable and reports invalid state', async () => {
    render(
      <>
        <label htmlFor="n">Customer name</label>
        <Input id="n" aria-invalid />
      </>,
    );
    const input = screen.getByRole('textbox', { name: 'Customer name' });
    await userEvent.setup().type(input, 'রহিম');
    expect((input as HTMLInputElement).value).toBe('রহিম');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('type')).toBe('text');
  });

  it('can be disabled', () => {
    render(<Input aria-label="x" disabled />);
    expect(screen.getByRole<HTMLInputElement>('textbox').disabled).toBe(true);
  });
});

describe('Textarea', () => {
  it('is labelled, takes several lines and reports invalid state', async () => {
    render(
      <>
        <label htmlFor="m">Message</label>
        <Textarea id="m" aria-invalid />
      </>,
    );
    const box = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' });
    await userEvent.setup().type(box, 'প্রিয় গ্রাহক,{enter}ধন্যবাদ');
    expect(box.value).toBe(['প্রিয় গ্রাহক,', 'ধন্যবাদ'].join(String.fromCharCode(10)));
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.rows).toBe(4);
  });

  it('can be disabled', () => {
    render(<Textarea aria-label="x" disabled />);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').disabled).toBe(true);
  });
});

describe('Skeleton', () => {
  it('is decorative (hidden from screen readers)', () => {
    const { container } = render(<Skeleton className="h-4 w-20" />);
    const el = container.firstElementChild!;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.className).toContain('animate-pulse');
    expect(el.className).toContain('w-20');
  });
});

describe('Table', () => {
  it('renders a real table inside a horizontally scrolling container', async () => {
    const { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } =
      await import('../../src/primitives/table.js');
    render(
      <Table aria-label="Users">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Salma</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const table = screen.getByRole('table', { name: 'Users' });
    expect(table.parentElement?.className).toContain('overflow-x-auto');
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Salma' })).toBeTruthy();
  });
});
