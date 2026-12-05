import { StudioPage } from '../../../../../features/studio/StudioPage';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StudioPage instanceId={id} />;
}
