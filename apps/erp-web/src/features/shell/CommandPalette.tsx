'use client';
// Command palette (Ctrl/⌘+K, 14 §3.1): jump to any page, favorites and recent, and run
// shell actions. Labels match in both languages, so an English query works in the Bangla UI.
// Record search joins with the entity APIs (P2-07).
import { type I18nText, resolveText, visibleMenu } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { DynamicIcon } from '@nexus/icons/registry';
import {
  selectIsFavorite,
  useNavStore,
  usePreferencesStore,
  useSessionStore,
  useUiStore,
} from '@nexus/stores';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@nexus/ui';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import { type ReactNode, useState } from 'react';

import { useCurrentPage } from './use-current-page';
import { useFavoriteActions } from './use-favorites';
import { useModifierKey } from './use-platform';
import { useCurrentCompany, useShellData } from './use-shell-data';
import { useSwitchLanguage } from './use-switch-language';

/** Until RBAC (P1-04) every menu item is visible (same rule as the sidebar). */
const canSeeEverything = () => true;

interface PaletteEntry {
  id: string;
  label: string;
  keywords: string[];
  icon: ReactNode;
  shortcut?: string;
  run: () => void;
}

const both = (text: I18nText) => [text.en, ...(text.bn ? [text.bn] : [])];

export function CommandPalette() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const open = useUiStore((s) => s.commandPaletteOpen);
  const setOpen = useUiStore((s) => s.setCommandPaletteOpen);
  const setShortcutsOpen = useUiStore((s) => s.setShortcutsOpen);
  const [query, setQuery] = useState('');
  const mod = useModifierKey();

  const { menu } = useShellData();
  const { company, companies } = useCurrentCompany();
  const setCompany = useSessionStore((s) => s.setCompany);
  const favorites = useNavStore((s) => s.favorites);
  const recent = useNavStore((s) => s.recent);
  const page = useCurrentPage();
  const pinned = useNavStore(selectIsFavorite(page?.href ?? ''));
  const { toggle, clearRecent } = useFavoriteActions();
  const density = usePreferencesStore((s) => s.density);
  const setDensity = usePreferencesStore((s) => s.setDensity);
  const sidebarCollapsed = usePreferencesStore((s) => s.sidebarCollapsed);
  const toggleSidebar = usePreferencesStore((s) => s.toggleSidebar);
  const { resolvedTheme, setTheme } = useTheme();
  const { targetName, switchLanguage } = useSwitchLanguage();

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery('');
  };
  const go = (href: string) => () => router.push(href);
  const navIcon = (icon?: string) => (icon ? <DynamicIcon name={icon} size={16} /> : null);

  const favoriteEntries: PaletteEntry[] = favorites.map((f) => ({
    id: `fav:${f.href}`,
    label: resolveText(f.label, locale),
    keywords: both(f.label),
    icon: navIcon(f.icon),
    run: go(f.href),
  }));
  const recentEntries: PaletteEntry[] = recent.slice(0, 5).map((r) => ({
    id: `recent:${r.href}`,
    label: resolveText(r.label, locale),
    keywords: both(r.label),
    icon: navIcon(r.icon),
    run: go(r.href),
  }));
  const pageEntries: PaletteEntry[] = visibleMenu(menu, canSeeEverything).groups.flatMap((g) =>
    g.items.map((item) => ({
      id: `page:${item.path}`,
      label: resolveText(item.label, locale),
      keywords: [...both(item.label), ...both(g.label)],
      icon: navIcon(item.icon),
      run: go(item.path),
    })),
  );

  const isDark = resolvedTheme === 'dark';
  const actions: PaletteEntry[] = [
    ...(page
      ? [
          {
            id: 'action:pin',
            label: pinned ? t('shell.actions.unpin') : t('shell.actions.pin'),
            keywords: ['favorite', 'pin', 'star', 'প্রিয়'],
            icon: navIcon('star'),
            run: () => toggle(page),
          },
        ]
      : []),
    {
      id: 'action:language',
      label: t('shell.language.switchTo', { language: targetName }),
      keywords: ['language', 'bangla', 'english', 'ভাষা'],
      icon: navIcon('language'),
      run: () => void switchLanguage(),
    },
    {
      id: 'action:theme',
      label: isDark ? t('shell.actions.darkOff') : t('shell.actions.darkOn'),
      keywords: ['theme', 'dark', 'light', 'ডার্ক'],
      icon: navIcon(isDark ? 'sun' : 'moon'),
      run: () => setTheme(isDark ? 'light' : 'dark'),
    },
    ...companies
      .filter((c) => c.id !== company?.id)
      .map((c) => ({
        id: `action:company:${c.id}`,
        label: t('shell.actions.switchCompany', { company: c.name }),
        keywords: ['company', 'switch', 'কোম্পানি', c.name],
        icon: navIcon('building'),
        run: () => setCompany(c.id),
      })),
    {
      id: 'action:density',
      label:
        density === 'compact'
          ? t('shell.actions.densityComfortable')
          : t('shell.actions.densityCompact'),
      keywords: ['density', 'compact', 'comfortable', 'rows'],
      icon: navIcon('filter'),
      run: () => setDensity(density === 'compact' ? 'comfortable' : 'compact'),
    },
    {
      id: 'action:sidebar',
      label: sidebarCollapsed ? t('shell.sidebar.expand') : t('shell.sidebar.collapse'),
      keywords: ['sidebar', 'menu', 'collapse', 'expand'],
      icon: navIcon(sidebarCollapsed ? 'chevron-right' : 'chevron-left'),
      shortcut: '[',
      run: toggleSidebar,
    },
    ...(recent.length > 0
      ? [
          {
            id: 'action:clear-recent',
            label: t('shell.actions.clearRecent'),
            keywords: ['recent', 'history', 'clear', 'সাম্প্রতিক'],
            icon: navIcon('history'),
            run: clearRecent,
          },
        ]
      : []),
    {
      id: 'action:shortcuts',
      label: t('shell.shortcuts.open'),
      keywords: ['keyboard', 'shortcuts', 'help', 'কীবোর্ড'],
      icon: navIcon('keyboard'),
      shortcut: '?',
      run: () => setShortcutsOpen(true),
    },
  ];

  const renderGroup = (heading: string, entries: PaletteEntry[]) =>
    entries.length > 0 ? (
      <CommandGroup heading={heading}>
        {entries.map((e) => (
          <CommandItem
            key={e.id}
            value={e.id}
            keywords={[e.label, ...e.keywords]}
            onSelect={() => {
              onOpenChange(false);
              e.run();
            }}
          >
            {e.icon}
            <span className="min-w-0 flex-1 break-words">{e.label}</span>
            {e.shortcut ? <CommandShortcut>{e.shortcut}</CommandShortcut> : null}
          </CommandItem>
        ))}
      </CommandGroup>
    ) : null;

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('shell.palette.title')}
      description={t('shell.palette.description')}
      closeLabel={t('shell.nav.close')}
      commandProps={{ label: t('shell.search.label') }}
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={t('shell.palette.placeholder')}
        aria-label={t('shell.search.label')}
      />
      <CommandList>
        <CommandEmpty>{t('shell.palette.empty', { query })}</CommandEmpty>
        {renderGroup(t('shell.palette.favorites'), favoriteEntries)}
        {renderGroup(t('shell.palette.recent'), recentEntries)}
        {renderGroup(t('shell.palette.navigate'), pageEntries)}
        {renderGroup(t('shell.palette.actions'), actions)}
      </CommandList>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground" aria-hidden="true">
        ↑ ↓ · Enter · Esc · {mod} K
      </p>
    </CommandDialog>
  );
}
