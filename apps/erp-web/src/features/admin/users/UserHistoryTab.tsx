'use client';
import { useUserHistory } from '@nexus/api-client';

import { HistoryList, QueryState } from '../common';

export function UserHistoryTab({ userId }: { userId: string }) {
  const history = useUserHistory(userId);
  return (
    <QueryState
      isPending={history.isPending}
      error={history.error}
      onRetry={() => void history.refetch()}
    >
      <HistoryList items={history.data?.items ?? []} />
    </QueryState>
  );
}
