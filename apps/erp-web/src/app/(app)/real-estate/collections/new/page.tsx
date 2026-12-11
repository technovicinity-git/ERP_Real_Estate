// Receive payment (P5-10); `?booking=` preselects the sale or booking.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { PageTitle } from '../../../../../features/real-estate/collections/PageTitle';
import { ReceivePayment } from '../../../../../features/real-estate/collections/ReceivePayment';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  searchParams: Promise<{ booking?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.collection.receive')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ searchParams }: Props) {
  const { booking } = await searchParams;
  return (
    <RequirePermission permission="re.collection.create">
      <PageTitle />
      <ReceivePayment bookingId={booking && /^[0-9a-f-]{36}$/.test(booking) ? booking : null} />
    </RequirePermission>
  );
}
