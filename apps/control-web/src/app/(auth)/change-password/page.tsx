import { Suspense } from 'react';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { ChangePasswordForm } from '../../../features/auth/ChangePasswordForm';

export default function Page() {
  return (
    <AuthFrame>
      <Suspense>
        <ChangePasswordForm />
      </Suspense>
    </AuthFrame>
  );
}
