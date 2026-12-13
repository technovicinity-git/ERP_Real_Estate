'use client';
// Bookings list (menu Real estate ▸ Bookings): the generic list of `real_estate.booking`; "New"
// starts from the availability grid (pick a unit), rows open the booking (wizard while a draft).
import { EntityListPage } from '../../metadata/EntityListPage';

export function BookingsList() {
  return (
    <EntityListPage
      entityKey="real_estate.booking"
      newHref="/real-estate/availability"
      rowHref={(id) => `/real-estate/bookings/${id}`}
    />
  );
}
