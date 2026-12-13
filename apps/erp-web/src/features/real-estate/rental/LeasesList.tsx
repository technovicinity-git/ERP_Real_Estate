'use client';
// Leases (menu Real estate ▸ Leases, P5-15): rows open the lease page; New drafts a lease in the
// generic form and lands on the lease page to activate it.
import { EntityListPage } from '../../metadata/EntityListPage';

export function LeasesList() {
  return (
    <EntityListPage
      entityKey="real_estate.lease"
      newHref="/real-estate/leases/new"
      rowHref={(id) => `/real-estate/leases/${id}`}
    />
  );
}
