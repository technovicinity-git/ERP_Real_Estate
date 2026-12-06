// Start a booking for a unit (P5-07): creates or resumes the unit's draft, then opens the wizard.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { StartBooking } from '../../../../../features/real-estate/booking/BookingPage';
import { getRequestLocale } from '../../../../../lib/locale';

interface Props {
  searchParams: Promise<{ unit?: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('re.wizard.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ searchParams }: Props) {
  const { unit } = await searchParams;
  return (
    <RequirePermission permission="re.booking.create">
      <StartBooking unitId={unit ?? null} />
    </RequirePermission>
  );
}
