// Cheque register (P4-04).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { ChequeRegister } from '../../../../features/accounting/ChequeRegister';
import { RequirePermission } from '../../../../features/admin/common';
import { getRequestLocale } from '../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('acc.cheques.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="menu.acc.cheques">
      <ChequeRegister />
    </RequirePermission>
  );
}
