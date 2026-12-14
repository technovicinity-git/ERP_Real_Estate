'use client';
// Lookup picker (03 §4 `lookup`): a combobox that searches the target entity as you type
// (debounced), keyboard-first (cmdk), shows the chosen record's title, and can be cleared.
import { CloseIcon, SearchIcon } from '@nexus/icons';
import { useEffect, useRef, useState } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '../primitives/command.js';
import { Popover, PopoverContent, PopoverTrigger } from '../primitives/popover.js';
import type { LookupOption, MetadataFormLabels } from './types.js';

export interface LookupInputProps {
  id?: string;
  value: string | null;
  /** Title of the current value (from the API's `titles`). */
  title?: string | null;
  search: (query: string) => Promise<LookupOption[]>;
  onChange: (value: string | null, option: LookupOption | null) => void;
  labels: Pick<
    MetadataFormLabels,
    'searchPlaceholder' | 'searching' | 'noResults' | 'clear' | 'selectPlaceholder'
  >;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  /** Accessible name when no <label> points at `id` (e.g. a list filter). A combobox is not
   *  named by its text, so without one screen readers announce an unnamed button. */
  ariaLabel?: string;
}

export function LookupInput({
  id,
  value,
  title,
  search,
  onChange,
  labels,
  disabled,
  invalid,
  describedBy,
  ariaLabel,
}: LookupInputProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<LookupOption[]>([]);
  const [loading, setLoading] = useState(false);
  // The option picked here (its title until the parent passes the API's title).
  const [picked, setPicked] = useState<LookupOption | null>(null);
  const chosen = picked && picked.id === value ? picked.title : (title ?? null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      setLoading(true);
      search(query)
        .then((found) => {
          if (seq.current === mine) setOptions(found);
        })
        .catch(() => {
          if (seq.current === mine) setOptions([]);
        })
        .finally(() => {
          if (seq.current === mine) setLoading(false);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [open, query, search]);

  return (
    <div className="flex gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            aria-label={ariaLabel}
            disabled={disabled}
            className={cn(
              'w-full min-w-0 flex-1 justify-between font-normal',
              !value && 'text-muted-foreground',
            )}
          >
            <span className="truncate">{value ? (chosen ?? value) : labels.selectPlaceholder}</span>
            <SearchIcon size={16} className="shrink-0 opacity-60" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder={labels.searchPlaceholder}
            />
            <CommandList>
              {loading ? (
                <div className="p-3 text-sm text-muted-foreground">{labels.searching}</div>
              ) : null}
              {!loading ? <CommandEmpty>{labels.noResults}</CommandEmpty> : null}
              {options.map((o) => (
                <CommandItem
                  key={o.id}
                  value={o.id}
                  onSelect={() => {
                    setPicked(o);
                    onChange(o.id, o);
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{o.title}</span>
                  {o.subtitle ? (
                    <span className="ml-auto text-xs text-muted-foreground">{o.subtitle}</span>
                  ) : null}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && !disabled ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label={labels.clear}
          onClick={() => onChange(null, null)}
        >
          <CloseIcon size={16} />
        </Button>
      ) : null}
    </div>
  );
}
