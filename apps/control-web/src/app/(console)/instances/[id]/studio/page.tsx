import { Suspense } from 'react';

import { StudioPage } from '../../../../../features/studio/StudioPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense>
      <StudioPage instanceId={id} />
    </Suspense>
  );
}
