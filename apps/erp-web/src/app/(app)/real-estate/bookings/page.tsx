// Bookings (P5-07), menu Real estate ▸ Bookings.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { BookingsList } from '../../../../features/real-estate/booking/BookingsList';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.booking.list')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="re.booking.read">
      <BookingsList />
    </RequirePermission>
  );
}
