// Inter-book transfers between the company's books and its fund books (P5b-01).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { InterBookTransfers } from '../../../../features/accounting/InterBookTransfers';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.ibt.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.inter_book_transfers">
      <InterBookTransfers />
    </RequirePermission>
  );
}
