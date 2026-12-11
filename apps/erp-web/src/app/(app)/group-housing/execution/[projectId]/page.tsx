// Execution task board of a group project (P5b-09).
import { getTranslator } from '@nexus/i18n';
import type { Metadata } from 'next';

import { RequirePermission } from '../../../../../features/admin/common';
import { TaskBoardPage } from '../../../../../features/group-housing/TaskBoard';
import { getRequestLocale } from '../../../../../lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator(await getRequestLocale());
  return { title: `${t('gh.pick.execution')} · ${t('app.name')}`, robots: { index: false } };
}

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <RequirePermission permission="gh.task.read">
      <TaskBoardPage projectId={projectId} />
    </RequirePermission>
  );
}
