import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { ForgotPasswordForm } from '../../../features/auth/ForgotPasswordForm';
import { getRequestLocale } from '../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('auth.forgot.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
