'use client';
// A new lease (P5-15): the generic lease form; saved, it opens on the lease page.
import { EntityRecordPage } from '../../metadata/EntityRecordPage';

export function NewLease() {
  return (
    <EntityRecordPage
      entityKey="real_estate.lease"
      id={null}
      links={{ listHref: '/real-estate/leases', viewHref: (id) => `/real-estate/leases/${id}` }}
    />
  );
}
