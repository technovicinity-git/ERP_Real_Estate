import { Suspense } from 'react';

import { AuthFrame } from '../../../../features/auth/AuthFrame';
import { MfaForm } from '../../../../features/auth/MfaForm';

export default function Page() {
  return (
    <AuthFrame>
      <Suspense>
        <MfaForm />
      </Suspense>
    </AuthFrame>
  );
}
