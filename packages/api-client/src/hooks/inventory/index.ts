// Inventory (P6-01, P6-02): the item's stock card. Items, units, warehouses and opening stock use
// the generic entity hooks (`useRecordList`, `useSaveRecord`); posting goes through the workflow
// hooks.
import { ItemStockResponseSchema } from '@nexus/contracts';
import { useQuery } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const inventoryKeys = {
  all: ['inventory'] as const,
  itemStock: (itemId: string) => ['inventory', 'item-stock', itemId] as const,
};

/** What each warehouse holds of an item (base unit, average cost, value) and its latest moves. */
export function useItemStock(itemId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: inventoryKeys.itemStock(itemId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/inventory/items/${itemId}/stock`, { schema: ItemStockResponseSchema, signal }),
    enabled: Boolean(itemId),
  });
}
