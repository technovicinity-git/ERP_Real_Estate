// "You don't have access" inside the shell (14 §6). RBAC route guards redirect here (P1-04).
import type { Metadata } from 'next';

import { AccessDeniedContent } from '../../../features/states/AccessDeniedContent';

export const metadata: Metadata = { robots: { index: false } };

export default function AccessDeniedPage() {
  return <AccessDeniedContent />;
}
