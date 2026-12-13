'use client';
// Sales (menu Real estate ▸ Sales): the generic list of `real_estate.sale`; rows open Sale 360°.
// Sales are made from confirmed bookings ("Make the sale"), not created here.
import { EntityListPage } from '../../metadata/EntityListPage';

export function SalesList() {
  return (
    <EntityListPage
      entityKey="real_estate.sale"
      noCreate
      rowHref={(id) => `/real-estate/sales/${id}`}
    />
  );
}
