// Member portal: one of the member’s own receipts, printable (P5b-12).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { PortalReceiptPage } from '../../../../../features/group-housing/Portal';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('portal.receiptTitle')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PortalReceiptPage id={id} />;
}
