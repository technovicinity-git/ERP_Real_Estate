// The signed-in app: everything here renders inside the shell (sidebar, topbar, company
// switcher — docs/11 §3.2, 14 §3). Auth pages will live outside this group (P1-02).
import type { ReactNode } from 'react';

import { ErpShell } from '../../features/shell/ErpShell';

export default function AppLayout({ children }: { children: ReactNode }) {
  return <ErpShell>{children}</ErpShell>;
}
