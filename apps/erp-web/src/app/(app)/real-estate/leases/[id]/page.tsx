// A lease with its rent invoices and receipts, and its actions (P5-15).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { LeasePage } from '../../../../../features/real-estate/rental/LeasePage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.lease.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <RequirePermission permission="re.lease.read">
      <LeasePage id={id} />
    </RequirePermission>
  );
}
