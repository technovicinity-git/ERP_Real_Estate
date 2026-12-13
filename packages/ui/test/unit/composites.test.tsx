import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '../../src/composites/ConfirmDialog.js';
import { DateText } from '../../src/composites/DateText.js';
import { EmptyState } from '../../src/composites/EmptyState.js';
import { ErrorState } from '../../src/composites/ErrorState.js';
import { FormField } from '../../src/composites/FormField.js';
import { InlineAlert } from '../../src/composites/InlineAlert.js';
import { KanbanBoard } from '../../src/composites/KanbanBoard.js';
import { MoneyText } from '../../src/composites/MoneyText.js';
import { OfflineBanner } from '../../src/composites/OfflineBanner.js';
import { PageHeader } from '../../src/composites/PageHeader.js';
import { PasswordInput } from '../../src/composites/PasswordInput.js';
import { QrCode } from '../../src/composites/QrCode.js';
import { SaveBar } from '../../src/composites/SaveBar.js';
import { StatCard } from '../../src/composites/StatCard.js';
import { StatusBadge } from '../../src/composites/StatusBadge.js';

const user = () => userEvent.setup();

describe('PageHeader', () => {
  it('renders one h1 with status, meta and actions', () => {
    render(
      <PageHeader
        title="SL-2026-0042"
        status={<span>Active</span>}
        description="Sale agreement"
        meta={<span>Customer: Rahim</span>}
        actions={<button type="button">Print</button>}
        primaryAction={<button type="button">Receive payment</button>}
      />,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('SL-2026-0042');
    for (const t of ['Active', 'Sale agreement', 'Customer: Rahim'])
      expect(screen.getByText(t)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Receive payment' })).toBeTruthy();
  });

  it('omits empty areas', () => {
    const { container } = render(<PageHeader title="Bookings" />);
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });
});

describe('EmptyState', () => {
  it('shows title, description and action, with a configurable heading level', () => {
    render(
      <EmptyState
        title="No bookings yet"
        description="Create the first one."
        action={<button type="button">Create booking</button>}
        headingLevel={3}
      />,
    );
    expect(screen.getByRole('heading', { level: 3, name: 'No bookings yet' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create booking' })).toBeTruthy();
  });
});

describe('ErrorState', () => {
  it('is an alert with reference and a retry button', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        title="Something went wrong"
        reference="Error ref: req_1"
        onRetry={onRetry}
        retryLabel="Try again"
      />,
    );
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Error ref: req_1')).toBeTruthy();
    await user().click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('has no retry button without onRetry', () => {
    render(<ErrorState title="Failed" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  const base = {
    open: true,
    onOpenChange: vi.fn(),
    title: 'Cancel MR-0042?',
    description: 'This reverses its accounting entries.',
    confirmLabel: 'Cancel receipt',
    cancelLabel: 'Keep receipt',
  };

  it('is an alertdialog stating the consequence; danger tone styles the confirm button', () => {
    render(<ConfirmDialog {...base} tone="danger" onConfirm={vi.fn()} />);
    const dialog = screen.getByRole('alertdialog', { name: 'Cancel MR-0042?' });
    expect(dialog.textContent).toContain('This reverses its accounting entries.');
    expect(screen.getByRole('button', { name: 'Cancel receipt' }).className).toContain('bg-danger');
  });

  it('type-to-confirm keeps the action disabled until the phrase matches', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        {...base}
        onConfirm={onConfirm}
        confirmPhrase="MR-0042"
        confirmPhraseLabel="Type MR-0042 to confirm"
      />,
    );
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel receipt' });
    expect(confirm.disabled).toBe(true);
    await user().type(screen.getByRole('textbox', { name: 'Type MR-0042 to confirm' }), 'MR-0042');
    expect(confirm.disabled).toBe(false);
    await user().click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('waits for an async onConfirm, then closes', async () => {
    const onOpenChange = vi.fn();
    let finish: () => void = () => undefined;
    const onConfirm = () => new Promise<void>((resolve) => (finish = resolve));
    render(<ConfirmDialog {...base} onOpenChange={onOpenChange} onConfirm={onConfirm} />);
    await user().click(screen.getByRole('button', { name: 'Cancel receipt' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Keep receipt' }).disabled).toBe(
      true,
    );
    expect(onOpenChange).not.toHaveBeenCalled();
    finish();
    await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });
});

describe('StatusBadge', () => {
  it('always shows text, with the tone as data and colour', () => {
    render(<StatusBadge tone="sold">Sold</StatusBadge>);
    const badge = screen.getByText('Sold').closest('[data-slot="status-badge"]')!;
    expect(badge.getAttribute('data-tone')).toBe('sold');
    expect(badge.className).toContain('bg-status-sold-subtle');
  });

  it('solid variant and unknown tones fall back to neutral', () => {
    render(
      <>
        <StatusBadge tone="available" variant="solid">
          A
        </StatusBadge>
        <StatusBadge tone="purple-ish">B</StatusBadge>
      </>,
    );
    expect(screen.getByText('A').parentElement?.className).toContain('bg-status-available ');
    expect(screen.getByText('B').parentElement?.getAttribute('data-tone')).toBe('neutral');
  });
});

describe('MoneyText', () => {
  it('shows ৳ with lakh grouping and gives screen readers the currency code', () => {
    const { container } = render(<MoneyText amount="125000" locale="en" />);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('৳1,25,000.00');
    expect(container.querySelector('.sr-only')?.textContent).toBe('BDT 1,25,000.00');
    expect(container.firstElementChild?.className).toContain('tabular-nums');
  });

  it('uses Bangla digits in BN and highlights negatives on request', () => {
    const { container } = render(<MoneyText amount="-1500" locale="bn" highlightNegative />);
    expect(container.textContent).toContain('-৳১,৫০০.০০');
    expect(container.firstElementChild?.className).toContain('text-danger');
  });

  it('rejects a float-ish or invalid amount', () => {
    expect(() => render(<MoneyText amount="1e5" locale="en" />)).toThrow();
  });
});

describe('DateText', () => {
  it('renders a business date as a <time> with machine-readable value', () => {
    render(<DateText value="2026-12-01" locale="bn" />);
    const time = screen.getByText('০১ ডিসে ২০২৬');
    expect(time.tagName).toBe('TIME');
    expect(time.getAttribute('datetime')).toBe('2026-12-01');
  });

  it('relative mode shows "ago" text with the exact time in the title', () => {
    const value = new Date(Date.now() - 3 * 60 * 60 * 1000);
    render(<DateText value={value} locale="en" mode="relative" />);
    const time = screen.getByText('3 hours ago');
    expect(time.getAttribute('title')).toMatch(/\d{2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M/);
  });
});

describe('StatCard', () => {
  it('shows label, value and the comparison as text', () => {
    render(
      <StatCard
        label="Collection this month"
        value="৳1,87,50,000.00"
        comparison={{ direction: 'up', text: '+12% vs last month' }}
        sparkline={[1, 3, 2, 5]}
      />,
    );
    expect(screen.getByText('Collection this month')).toBeTruthy();
    expect(screen.getByText('+12% vs last month').parentElement?.className).toContain(
      'text-success',
    );
  });

  it('negative sentiment colours an increase red; loading announces itself', () => {
    const { rerender } = render(
      <StatCard
        label="Overdue"
        value="x"
        comparison={{ direction: 'up', text: '+4%', sentiment: 'negative' }}
      />,
    );
    expect(screen.getByText('+4%').parentElement?.className).toContain('text-danger');
    rerender(<StatCard label="Overdue" value="x" loading loadingLabel="Loading…" />);
    expect(screen.getByRole('status').textContent).toContain('Loading…');
    expect(screen.queryByText('x')).toBeNull();
  });
});

describe('OfflineBanner', () => {
  it('is a polite status with its title and description', () => {
    render(<OfflineBanner title="You’re offline" description="Changes can’t be saved." />);
    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('You’re offline');
    expect(banner.textContent).toContain('Changes can’t be saved.');
  });
});

describe('FormField', () => {
  it('labels the control and wires hint and error for screen readers', () => {
    render(
      <FormField label="New password" hint="At least 10 characters" error="Too short">
        {(p) => <input {...p} />}
      </FormField>,
    );
    const input = screen.getByLabelText('New password');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = input.getAttribute('aria-describedby')!.split(' ');
    expect(described.map((id) => document.getElementById(id)?.textContent)).toEqual([
      'Too short',
      'At least 10 characters',
    ]);
  });

  it('is valid without an error', () => {
    render(<FormField label="Username">{(p) => <input {...p} />}</FormField>);
    const input = screen.getByLabelText('Username');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
  });
});

describe('PasswordInput', () => {
  it('hides the password until the toggle is pressed', async () => {
    render(
      <PasswordInput
        aria-label="Password"
        showLabel="Show password"
        hideLabel="Hide password"
        defaultValue="Secret-1"
      />,
    );
    const input = screen.getByLabelText('Password');
    expect(input.getAttribute('type')).toBe('password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await userEvent.setup().click(toggle);
    expect(input.getAttribute('type')).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});

describe('InlineAlert', () => {
  it('errors are alerts (announced at once); other tones are status', () => {
    render(
      <>
        <InlineAlert>Wrong password</InlineAlert>
        <InlineAlert tone="info">Session ended</InlineAlert>
      </>,
    );
    expect(screen.getByRole('alert').textContent).toContain('Wrong password');
    expect(screen.getByRole('status').textContent).toContain('Session ended');
  });
});

describe('QrCode', () => {
  it('is an image with a text alternative, dark modules on white, sized as asked', () => {
    render(
      <QrCode value="otpauth://totp/X:y?secret=JBSWY3DPEHPK3PXP" label="Scan me" size={160} />,
    );
    const img = screen.getByRole('img', { name: 'Scan me' });
    expect(img.getAttribute('width')).toBe('160');
    const [n] = (img.getAttribute('viewBox') ?? '').split(' ').slice(2).map(Number);
    // Version ≥ 2 (25 modules) + 4-module quiet zone on each side.
    expect(n).toBeGreaterThanOrEqual(25 + 8);
    const path = img.querySelector('path');
    expect(path?.getAttribute('fill')).toBe('#000000');
    expect(path?.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
  });

  it('encodes different values differently', () => {
    const { container, rerender } = render(<QrCode value="a" label="x" />);
    const first = container.querySelector('path')?.getAttribute('d');
    rerender(<QrCode value="b" label="x" />);
    expect(container.querySelector('path')?.getAttribute('d')).not.toBe(first);
  });
});

describe('SaveBar', () => {
  const props = {
    message: '2 unsaved changes',
    saveLabel: 'Save',
    savingLabel: 'Saving…',
    discardLabel: 'Discard',
    regionLabel: 'Unsaved changes',
  };

  it('renders nothing when there is nothing to save', () => {
    const { container } = render(
      <SaveBar {...props} dirty={false} onSave={vi.fn()} onDiscard={vi.fn()} />,
    );
    expect(container.innerHTML).toBe('');
  });

  it('is a named region with the message, Discard and Save; asks before leaving', async () => {
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    render(<SaveBar {...props} dirty onSave={onSave} onDiscard={onDiscard} />);
    expect(screen.getByRole('region', { name: 'Unsaved changes' }).textContent).toContain(
      '2 unsaved changes',
    );
    await user().click(screen.getByRole('button', { name: 'Save' }));
    await user().click(screen.getByRole('button', { name: 'Discard' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onDiscard).toHaveBeenCalledTimes(1);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('while saving both buttons are disabled and Save says so', () => {
    render(<SaveBar {...props} dirty saving onSave={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Saving…' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(true);
  });
});

describe('KanbanBoard', () => {
  const lanes = [
    { value: 'new', label: 'New', color: 'info' },
    { value: 'won', label: 'Won', color: 'success' },
  ];
  const cards = [
    { id: 'a', lane: 'new', name: 'Nusrat', title: 'Nusrat', meta: '01711-222333' },
    { id: 'b', lane: 'new', name: 'Tanvir', title: 'Tanvir' },
  ];
  const labels = {
    moveTo: (name: string) => `Move ${name} to`,
    empty: 'Nothing here',
    count: (n: number) => String(n),
  };

  it('shows a lane per value with its count, cards and an empty lane', () => {
    render(<KanbanBoard lanes={lanes} cards={cards} onMove={() => undefined} labels={labels} />);
    const lane = screen.getByRole('region', { name: /^New/ });
    expect(lane.textContent).toContain('Nusrat');
    expect(lane.textContent).toContain('01711-222333');
    expect(screen.getByRole('region', { name: /^Won/ }).textContent).toContain('Nothing here');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('moves a card with its "Move to" select (keyboard path)', async () => {
    const onMove = vi.fn();
    render(<KanbanBoard lanes={lanes} cards={cards} onMove={onMove} labels={labels} />);
    await user().selectOptions(screen.getByLabelText('Move Nusrat to'), 'won');
    expect(onMove).toHaveBeenCalledWith('a', 'won');
  });

  it('has no move controls when moving is off, and busy cards are disabled', () => {
    const { rerender } = render(
      <KanbanBoard
        lanes={lanes}
        cards={cards}
        onMove={() => undefined}
        labels={labels}
        canMove={false}
      />,
    );
    expect(screen.queryByLabelText('Move Nusrat to')).toBeNull();
    rerender(
      <KanbanBoard
        lanes={lanes}
        cards={cards}
        onMove={() => undefined}
        labels={labels}
        busyIds={new Set(['a'])}
        renderLink={(href, children) => <a href={href}>{children}</a>}
      />,
    );
    expect(screen.getByLabelText<HTMLSelectElement>('Move Nusrat to').disabled).toBe(true);
  });
});
