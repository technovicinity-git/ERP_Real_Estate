'use client';
// Cancellations (menu Real estate ▸ Cancellations): requests, approvals and refunds to pay; rows
// open the cancellation. Cancellations are requested from Sale 360° or the booking.
import { EntityListPage } from '../../metadata/EntityListPage';

export function CancellationsList() {
  return (
    <EntityListPage
      entityKey="real_estate.cancellation"
      noCreate
      rowHref={(id) => `/real-estate/cancellations/${id}`}
    />
  );
}
