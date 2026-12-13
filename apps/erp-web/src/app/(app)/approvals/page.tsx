// Approval inbox (P2-12): requests waiting for the user, their own requests, their decisions.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { ApprovalsInbox } from '../../../features/workflow/ApprovalsInbox';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('approvals.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return <ApprovalsInbox />;
}
