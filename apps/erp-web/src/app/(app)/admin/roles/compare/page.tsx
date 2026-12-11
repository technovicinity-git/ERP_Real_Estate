// Compare two roles (P1-04c, 09 §2.6 #9). The API checks every request; this guard only spares
// the user a screen they can't use.
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';
import { Suspense } from 'react';

import { RequirePermission } from '../../../../../features/admin/common';
import { CompareRoles } from '../../../../../features/admin/roles/CompareRoles';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('admin.compare.title')} · ${t('app.name')}`, robots: { index: false } };
}

export default function Page() {
  return (
    <RequirePermission permission="core.role.read">
      {/* The roles come from ?a=&b= (useSearchParams needs a Suspense boundary). */}
      <Suspense>
        <CompareRoles />
      </Suspense>
    </RequirePermission>
  );
}
