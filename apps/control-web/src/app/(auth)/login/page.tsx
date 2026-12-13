import { Suspense } from 'react';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { LoginForm } from '../../../features/auth/LoginForm';

export default function Page() {
  return (
    <AuthFrame>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthFrame>
  );
}
