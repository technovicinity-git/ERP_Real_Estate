import { cleanup, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { cn } from '../../src/lib/cn.js';
import { Button, buttonVariants } from '../../src/primitives/button.js';

afterEach(cleanup);

const user = userEvent.setup();

describe('cn', () => {
  it('joins classes and lets the last conflicting Tailwind class win', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
    expect(cn('text-sm', false, undefined, ['font-medium'])).toBe('text-sm font-medium');
  });
});

describe('Button', () => {
  it('is a real button with an accessible name, type="button" by default', () => {
    render(<Button>Receive payment</Button>);
    const button = screen.getByRole('button', { name: 'Receive payment' });
    expect(button.getAttribute('type')).toBe('button');
  });

  it('keeps an explicit type (e.g. submit)', () => {
    render(<Button type="submit">Save</Button>);
    expect(screen.getByRole('button').getAttribute('type')).toBe('submit');
  });

  it('applies variant and size classes, and merges className', () => {
    render(
      <Button variant="outline" size="sm" className="px-8">
        Filter
      </Button>,
    );
    const cls = screen.getByRole('button').className;
    expect(cls).toContain('border');
    expect(cls).toContain('h-control-sm'); // density token (32px, 28px compact)
    expect(cls).toContain('px-8');
    expect(cls).not.toContain('px-3'); // overridden by className
  });

  it('calls onClick, and not when disabled', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Go</Button>);
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
    rerender(
      <Button onClick={onClick} disabled>
        Go
      </Button>,
    );
    await user.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is reachable and activatable with the keyboard', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button'));
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('asChild renders the child element with button styling and no type', () => {
    render(
      <Button asChild variant="link">
        <a href="/units">Units</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Units' });
    expect(link.className).toContain('underline-offset-4');
    expect(link.hasAttribute('type')).toBe(false);
  });

  it('buttonVariants can style non-button elements', () => {
    expect(buttonVariants({ variant: 'ghost' })).toContain('hover:bg-accent');
  });
});
