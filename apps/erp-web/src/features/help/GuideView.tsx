'use client';
// One guide (P9-11, detail/document pattern 14 §4): back to Help, the title and summary, an
// "On this page" list of its sections (a sticky side column on wide screens, above the text on
// phones) and the text. A guide not translated yet shows in English with a notice.
import type { Locale } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { BackLink, InlineAlert, PageHeader } from '@nexus/ui';
import Link from 'next/link';
import { useId } from 'react';

import type { Block, GuideOutline } from './markdown';
import { Markdown } from './MarkdownView';

export interface GuideViewProps extends GuideOutline {
  blocks: Block[];
  locale: Locale;
}

export function GuideView({ title, summary, sections, blocks, locale }: GuideViewProps) {
  const { t, locale: uiLocale } = useI18n();
  const tocId = useId();
  const firstPara = blocks.findIndex((b) => b.kind === 'paragraph');
  // Title and summary sit in the page header; the text starts after them.
  const body = blocks.filter((b, i) => !(b.kind === 'heading' && b.level === 1) && i !== firstPara);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={<BackLink href="/help" label={t('help.title')} linkComponent={Link} />}
        title={title}
        description={summary}
      />
      {locale !== uiLocale ? (
        <InlineAlert tone="info">{t('help.notTranslated')}</InlineAlert>
      ) : null}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {sections.length > 1 ? (
          <nav
            aria-labelledby={tocId}
            className="rounded-card border p-4 lg:sticky lg:top-20 lg:order-last lg:w-64 lg:shrink-0"
          >
            <h2 id={tocId} className="mb-2 text-sm font-semibold">
              {t('help.onThisPage')}
            </h2>
            <ul className="flex flex-col gap-1 text-sm">
              {sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    className="rounded-sm text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <article lang={locale} className="min-w-0 max-w-3xl flex-1">
          <Markdown blocks={body} />
        </article>
      </div>
    </div>
  );
}
