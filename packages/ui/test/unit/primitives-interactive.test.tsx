// Interactive primitives on Radix: Checkbox, Select, Tabs, Dialog, Sheet, Popover, Tooltip,
// Toaster — keyboard behaviour, focus handling and required accessible names.
import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { toast } from 'sonner';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '../../src/primitives/button.js';
import { Checkbox } from '../../src/primitives/checkbox.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '../../src/primitives/dialog.js';
import { Popover, PopoverContent, PopoverTrigger } from '../../src/primitives/popover.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../src/primitives/select.js';
import { Sheet, SheetContent, SheetTitle } from '../../src/primitives/sheet.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../src/primitives/tabs.js';
import { Toaster } from '../../src/primitives/toaster.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../src/primitives/tooltip.js';

const user = () => userEvent.setup();

describe('Checkbox', () => {
  it('toggles with Space and with a click on its label', async () => {
    const onChange = vi.fn();
    render(
      <>
        <Checkbox id="sms" onCheckedChange={onChange} />
        <label htmlFor="sms">Send SMS</label>
      </>,
    );
    const box = screen.getByRole('checkbox', { name: 'Send SMS' });
    box.focus();
    await user().keyboard(' ');
    expect(box.getAttribute('aria-checked')).toBe('true');
    await user().click(screen.getByText('Send SMS'));
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('Select', () => {
  it('opens from the keyboard and picks an option', async () => {
    const onValueChange = vi.fn();
    render(
      <Select onValueChange={onValueChange}>
        <SelectTrigger aria-label="Payment mode">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="cash">Cash</SelectItem>
          <SelectItem value="cheque">Cheque</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Payment mode' });
    trigger.focus();
    await user().keyboard('{Enter}');
    await user().click(await screen.findByRole('option', { name: 'Cheque' }));
    expect(onValueChange).toHaveBeenCalledWith('cheque');
    expect(trigger.textContent).toContain('Cheque');
  });
});

describe('Tabs', () => {
  it('moves between tabs with arrow keys and shows the matching panel', async () => {
    render(
      <Tabs defaultValue="details">
        <TabsList aria-label="Sale">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
        </TabsList>
        <TabsContent value="details">Details panel</TabsContent>
        <TabsContent value="schedule">Schedule panel</TabsContent>
      </Tabs>,
    );
    screen.getByRole('tab', { name: 'Details' }).focus();
    await user().keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Schedule' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('tabpanel').textContent).toBe('Schedule panel');
  });
});

describe('Dialog', () => {
  it('opens, traps focus, has a named close button, and Esc returns focus to the trigger', async () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Hold unit</Button>
        </DialogTrigger>
        <DialogContent closeLabel="Close">
          <DialogTitle>Hold unit A-5</DialogTitle>
          <DialogDescription>Reserved until the hold expires.</DialogDescription>
          <Button>Confirm</Button>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Hold unit' });
    await user().click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'Hold unit A-5' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    await user().keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Sheet', () => {
  it('renders a side panel with a named close button', async () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent side="left" closeLabel="বন্ধ করুন" aria-describedby={undefined}>
          <SheetTitle>Navigation</SheetTitle>
        </SheetContent>
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeTruthy();
    await user().click(screen.getByRole('button', { name: 'বন্ধ করুন' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('Popover', () => {
  it('opens on click and closes with Esc', async () => {
    render(
      <Popover>
        <PopoverTrigger>Unit A-5</PopoverTrigger>
        <PopoverContent>1,450 sft · South facing</PopoverContent>
      </Popover>,
    );
    await user().click(screen.getByRole('button', { name: 'Unit A-5' }));
    expect(await screen.findByText('1,450 sft · South facing')).toBeTruthy();
    await user().keyboard('{Escape}');
    expect(screen.queryByText('1,450 sft · South facing')).toBeNull();
  });
});

describe('Tooltip', () => {
  it('shows its text on keyboard focus', async () => {
    render(
      <Tooltip>
        <TooltipTrigger asChild>
          <Button aria-label="Print receipt">P</Button>
        </TooltipTrigger>
        <TooltipContent>Print receipt</TooltipContent>
      </Tooltip>,
    );
    await user().tab();
    expect(await screen.findByRole('tooltip')).toBeTruthy();
  });
});

describe('Toaster', () => {
  it('shows a toast in a live region', async () => {
    render(<Toaster theme="light" />);
    act(() => {
      toast.success('MR-0042 saved');
    });
    expect(await screen.findByText('MR-0042 saved')).toBeTruthy();
  });
});
