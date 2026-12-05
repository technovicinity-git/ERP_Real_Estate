import { Suspense } from 'react';

import { AuthFrame } from '../../../features/auth/AuthFrame';
import { EnrollForm } from '../../../features/auth/EnrollForm';

export default function Page() {
  return (
    <AuthFrame wide>
      <Suspense>
        <EnrollForm />
      </Suspense>
    </AuthFrame>
  );
}
