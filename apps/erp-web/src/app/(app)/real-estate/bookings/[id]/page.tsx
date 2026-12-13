// A booking (P5-07, P5-08): the wizard while a draft, else the booking with its schedule.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { BookingPage } from '../../../../../features/real-estate/booking/BookingPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.booking.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: Props) {
  const { id } = await params;
  return (
    <RequirePermission permission="re.booking.read">
      <BookingPage id={id} />
    </RequirePermission>
  );
}
