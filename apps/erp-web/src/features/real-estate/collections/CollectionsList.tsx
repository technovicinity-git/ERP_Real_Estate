'use client';
// Collections (menu Real estate ▸ Collections): money receipts (with the "Cheques not cleared"
// view); "New" opens Receive payment, rows open the receipt.
import { EntityListPage } from '../../metadata/EntityListPage';

export function CollectionsList() {
  return (
    <EntityListPage
      entityKey="real_estate.collection"
      newHref="/real-estate/collections/new"
      rowHref={(id) => `/real-estate/collections/${id}`}
    />
  );
}
