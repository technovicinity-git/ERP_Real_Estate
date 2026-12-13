'use client';
// Agent commissions (menu Real estate ▸ Commissions): one per booking sold through an agent; rows
// open the commission with its stages. Commissions are made by the server, never by hand.
import { EntityListPage } from '../../metadata/EntityListPage';

export function CommissionsList() {
  return (
    <EntityListPage
      entityKey="real_estate.commission"
      noCreate
      rowHref={(id) => `/real-estate/commissions/${id}`}
    />
  );
}
