'use client';
// Land unit sales (menu Group housing ▸ Land unit sales, P5b-04): the generic list; "New" opens
// the one-step sale and rows open the sale page (payments, receipts, cancel).
import { EntityListPage } from '../metadata/EntityListPage';

export function UnitSalesList() {
  return (
    <EntityListPage
      entityKey="group_housing.unit_sale"
      newHref="/group-housing/unit-sales/new"
      rowHref={(id) => `/group-housing/unit-sales/${id}`}
    />
  );
}
