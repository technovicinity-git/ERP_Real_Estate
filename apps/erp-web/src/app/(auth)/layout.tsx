// Pages without the app shell: sign in and the forced password change (14 §3). The client's
// brand and the language switch stay available.
import type { ReactNode } from 'react';

import { AuthFrame } from '../../features/auth/AuthFrame';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return <AuthFrame>{children}</AuthFrame>;
}
