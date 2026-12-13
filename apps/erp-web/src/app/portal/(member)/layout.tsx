// The member portal's own frame (P5b-12): no office shell, bottom tabs on phones.
import type { ReactNode } from 'react';

import { PortalShell } from '../../../features/group-housing/Portal';

export default function PortalLayout({ children }: { children: ReactNode }) {
  return <PortalShell>{children}</PortalShell>;
}
