// Member ledger in the joint account (P5b-08).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../../../features/admin/common';
import { MemberLedgerPage } from '../../../../../../../features/group-housing/Funding';
import { getRequestLocale } from '../../../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.fund.ledger')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({
  params,
}: {
  params: Promise<{ projectId: string; rosterId: string }>;
}) {
  const { projectId, rosterId } = await params;
  return (
    <RequirePermission permission="gh.deposit.read">
      <MemberLedgerPage projectId={projectId} rosterId={rosterId} />
    </RequirePermission>
  );
}
