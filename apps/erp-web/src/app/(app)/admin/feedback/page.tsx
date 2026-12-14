// Feedback sent (P9-13): what users sent to Nexus support; menu key `menu.admin.feedback`.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../features/admin/common';
import { FeedbackSent } from '../../../../features/admin/feedback/FeedbackSent';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('feedback.admin.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.feedback.read">
      <FeedbackSent />
    </RequirePermission>
  );
}
