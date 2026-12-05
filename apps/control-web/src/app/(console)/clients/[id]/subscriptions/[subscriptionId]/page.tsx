import { SubscriptionEditor } from '../../../../../../features/subscriptions/SubscriptionEditor';

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; subscriptionId: string }>;
}) {
  const { id, subscriptionId } = await params;
  return <SubscriptionEditor key={subscriptionId} clientId={id} subscriptionId={subscriptionId} />;
}
