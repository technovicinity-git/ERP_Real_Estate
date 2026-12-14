// The signed-in app: everything here renders inside the shell (sidebar, topbar, company
// switcher — docs/11 §3.2, 14 §3). Auth pages live outside this group (P1-02). After an
// update, the release's notes open once per device (P9-13).
import type { ReactNode } from 'react';

import { ErpShell } from '../../features/shell/ErpShell';
import { loadWhatsNew } from '../../features/whats-new/content';
import { WhatsNewDialog } from '../../features/whats-new/WhatsNewDialog';
import { getRequestLocale } from '../../lib/locale';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const current = (await loadWhatsNew(await getRequestLocale())).releases[0] ?? null;
  return (
    <>
      <ErpShell>{children}</ErpShell>
      <WhatsNewDialog version={current?.version ?? null} blocks={current?.blocks ?? []} />
    </>
  );
}
