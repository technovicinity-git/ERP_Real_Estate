'use client';
// Release notes, newest first (document pattern 14 §4.2); a release's heading is its anchor.
import type { Locale } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { EmptyState, InlineAlert, PageHeader } from '@nexus/ui';

import { Markdown } from '../help/MarkdownView';
import type { WhatsNew } from './notes';

export function WhatsNewPage({ notes }: { notes: WhatsNew & { locale: Locale } }) {
  const { t, locale } = useI18n();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <PageHeader title={t('whatsNew.title')} description={t('whatsNew.pageDescription')} />
      {notes.locale !== locale ? (
        <InlineAlert tone="info">{t('whatsNew.notTranslated')}</InlineAlert>
      ) : null}
      {notes.releases.length === 0 ? (
        <EmptyState title={t('whatsNew.empty')} headingLevel={2} />
      ) : (
        notes.releases.map((r) => (
          <section
            key={r.version}
            aria-labelledby={r.id}
            className="flex flex-col gap-3 border-b pb-6 last:border-b-0"
          >
            <h2 id={r.id} className="scroll-mt-20 text-xl font-semibold">
              {t('whatsNew.release', { version: r.version })}
            </h2>
            <Markdown blocks={r.blocks} />
          </section>
        ))
      )}
    </div>
  );
}
