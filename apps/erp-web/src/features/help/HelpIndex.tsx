'use client';
// Help index (P9-11, list pattern 14 §4): the user guide and the admin guide, each a set of
// cards, with a search over titles and summaries. Guides for screens the user's menu doesn't
// have (module not licensed, no admin permission) are left out; while the menu loads every
// guide shows.
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { HelpIcon, SearchIcon } from '@nexus/icons';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useMemo, useState } from 'react';

import { useShellData } from '../shell/use-shell-data';
import { guideVisible, HELP_GUIDES, type HelpPart } from './guides';

export interface HelpIndexEntry {
  slug: string;
  part: HelpPart;
  title: string;
  summary: string;
}

const PART_TITLE: Record<HelpPart, MessageKey> = {
  user: 'help.part.user',
  admin: 'help.part.admin',
};

export function HelpIndex({ guides }: { guides: readonly HelpIndexEntry[] }) {
  const { t } = useI18n();
  const { menu } = useShellData();
  const [query, setQuery] = useState('');
  const searchId = useId();

  const visible = useMemo(() => {
    const paths = menu.groups.flatMap((g) => g.items.map((i) => i.path));
    const q = query.trim().toLocaleLowerCase();
    return guides.filter((entry) => {
      const guide = HELP_GUIDES.find((g) => g.slug === entry.slug);
      if (!guide) return false;
      if (paths.length && !guideVisible(guide, paths)) return false;
      if (!q) return true;
      return `${entry.title} ${entry.summary}`.toLocaleLowerCase().includes(q);
    });
  }, [guides, menu, query]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('help.title')} description={t('help.description')} />
      <div className="flex max-w-md flex-col gap-1.5">
        <label htmlFor={searchId} className="text-sm font-medium">
          {t('help.search')}
        </label>
        <div className="relative">
          <SearchIcon
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('help.searchPlaceholder')}
            className="ps-9"
          />
        </div>
      </div>
      {visible.length === 0 ? (
        <EmptyState
          icon={<HelpIcon size={32} />}
          title={t('help.noMatch')}
          description={t('help.noMatchDescription')}
          action={
            <Button variant="outline" onClick={() => setQuery('')}>
              {t('help.clearSearch')}
            </Button>
          }
        />
      ) : (
        (['user', 'admin'] as const).map((part) => {
          const list = visible.filter((g) => g.part === part);
          if (!list.length) return null;
          return (
            <section
              key={part}
              aria-labelledby={`help-part-${part}`}
              className="flex flex-col gap-3"
            >
              <h2 id={`help-part-${part}`} className="text-lg font-semibold">
                {t(PART_TITLE[part])}
              </h2>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((g) => (
                  <li key={g.slug} className="flex">
                    <Card className="relative flex w-full flex-col transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-muted/40">
                      <CardHeader className="pb-2">
                        <CardTitle className="text-base">
                          <h3>
                            {/* The whole card is the link's target area; the title names it. */}
                            <Link
                              href={`/help/${g.slug}`}
                              className="outline-none after:absolute after:inset-0"
                            >
                              {g.title}
                            </Link>
                          </h3>
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="text-sm text-muted-foreground">
                        {g.summary}
                      </CardContent>
                    </Card>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
