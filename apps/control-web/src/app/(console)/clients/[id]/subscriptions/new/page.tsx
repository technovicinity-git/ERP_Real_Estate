import { SubscriptionEditor } from '../../../../../../features/subscriptions/SubscriptionEditor';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SubscriptionEditor clientId={id} subscriptionId={null} />;
}
