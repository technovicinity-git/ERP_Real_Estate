'use client';
// Project picker (docs/14 §4): for pages that work on one project at a time (availability,
// construction). Searchable by code and name in both languages, the user's recent projects
// first, then the rest grouped (e.g. ongoing / planning / completed). One project only: its
// name, no picker. Data and texts come from the caller; the component holds no state but
// whether it is open and what is typed.
import { CheckIcon, ChevronDownIcon } from '@nexus/icons';
import { useMemo, useState } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../primitives/command.js';
import { Popover, PopoverContent, PopoverTrigger } from '../primitives/popover.js';

export interface ProjectPickerOption {
  id: string;
  code: string;
  /** In the user's language. */
  name: string;
  /** More words that find it (e.g. the name in the other language). */
  keywords?: readonly string[];
  /** Key of one of `groups`. */
  group: string;
}

export interface ProjectPickerLabels {
  /** Accessible name of the picker, e.g. "Project". */
  project: string;
  searchPlaceholder: string;
  noResults: string;
  /** Heading of the recent projects. */
  recent: string;
}

export interface ProjectPickerProps {
  id?: string;
  projects: readonly ProjectPickerOption[];
  /** Group order and headings; projects of unknown groups are listed last. */
  groups: readonly { key: string; label: string }[];
  /** The user's recently used projects, newest first (the first few are shown). */
  recentIds?: readonly string[];
  value: string | null;
  onChange: (projectId: string) => void;
  labels: ProjectPickerLabels;
  className?: string;
  /** Starts open (stories, screenshots). */
  defaultOpen?: boolean;
}

/** Recent projects listed above the groups. */
export const RECENT_SHOWN = 3;
/** Below this many projects the whole list is short: no separate recent group. */
export const RECENT_FROM = 6;

const text = (p: ProjectPickerOption) => `${p.code} · ${p.name}`;

/** Every typed word must appear in the code, the name or a keyword (not in the id). */
export function projectMatches(p: ProjectPickerOption, search: string): boolean {
  const hay = [p.code, p.name, ...(p.keywords ?? [])].join(' ').toLocaleLowerCase();
  return search
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

export function ProjectPicker({
  id,
  projects,
  groups,
  recentIds = [],
  value,
  onChange,
  labels,
  className,
  defaultOpen = false,
}: ProjectPickerProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState('');
  const current = projects.find((p) => p.id === value) ?? null;

  const sections = useMemo(() => {
    const byId = new Map(projects.map((p) => [p.id, p]));
    const recent = (projects.length >= RECENT_FROM ? recentIds : [])
      .map((rid) => byId.get(rid))
      .filter((p): p is ProjectPickerOption => Boolean(p))
      .slice(0, RECENT_SHOWN);
    const known = new Set(groups.map((g) => g.key));
    const grouped = groups
      .map((g) => ({ ...g, items: projects.filter((p) => p.group === g.key) }))
      .filter((g) => g.items.length > 0);
    const other = projects.filter((p) => !known.has(p.group));
    if (other.length) grouped.push({ key: '_other', label: '', items: other });
    return { recent, grouped };
  }, [projects, groups, recentIds]);

  if (projects.length === 1 && current) {
    return (
      <span id={id} className={cn('text-sm font-medium', className)}>
        <span className="sr-only">{labels.project}: </span>
        {text(current)}
      </span>
    );
  }

  const pick = (projectId: string) => {
    setOpen(false);
    setQuery('');
    if (projectId !== value) onChange(projectId);
  };
  const searching = query.trim().length > 0;
  const item = (p: ProjectPickerOption, key: string) => (
    <CommandItem
      key={key}
      value={key}
      keywords={[p.code, p.name, ...(p.keywords ?? [])]}
      onSelect={() => pick(p.id)}
    >
      <CheckIcon
        size={16}
        aria-hidden="true"
        className={cn(p.id === value ? 'opacity-100' : 'opacity-0')}
      />
      <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
      <span className="min-w-0 flex-1">{p.name}</span>
    </CommandItem>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={current ? `${labels.project}: ${text(current)}` : labels.project}
          className={cn('w-64 max-w-full justify-between font-normal', className)}
        >
          <span className="truncate">{current ? text(current) : labels.project}</span>
          <ChevronDownIcon size={16} className="shrink-0 opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-0" align="end">
        <Command
          // Only the code and names are searched (keywords), never the id in the item's value.
          filter={(_value, search, keywords) =>
            projectMatches(
              { id: '', code: '', name: '', group: '', keywords: keywords ?? [] },
              search,
            )
              ? 1
              : 0
          }
        >
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={labels.searchPlaceholder}
            aria-label={labels.searchPlaceholder}
          />
          <CommandList>
            <CommandEmpty>{labels.noResults}</CommandEmpty>
            {/* While typing, every project shows once (in its group). */}
            {!searching && sections.recent.length > 0 ? (
              <CommandGroup heading={labels.recent}>
                {sections.recent.map((p) => item(p, `recent:${p.id}`))}
              </CommandGroup>
            ) : null}
            {sections.grouped.map((g) => (
              <CommandGroup key={g.key} {...(g.label ? { heading: g.label } : {})}>
                {g.items.map((p) => item(p, p.id))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
