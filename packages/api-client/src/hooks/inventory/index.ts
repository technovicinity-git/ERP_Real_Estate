// Inventory (P6-01, P6-02): the item's stock card. P6-05: loading a stock count with what its
// warehouse holds. Items, units, warehouses, opening stock, issues, transfers, adjustments and
// counts use the generic entity hooks (`useRecordList`, `useSaveRecord`); posting and approval go
// through the workflow hooks.
import { CountLoadResponseSchema, ItemStockResponseSchema } from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const inventoryKeys = {
  all: ['inventory'] as const,
  itemStock: (itemId: string) => ['inventory', 'item-stock', itemId] as const,
};

/** Rule problems (a posted count) are shown by the card. */
const SCREEN_HANDLES = { silent: true } as const;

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

/**
 * Loads a draft stock count with every item its warehouse holds and what the system holds now;
 * lines already counted keep their counts. The count record is refetched.
 */
export function useLoadCount(countId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/inventory/counts/${countId}/load`, { body: {}, schema: CountLoadResponseSchema }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: entityKeys.record('inventory.stock_count', countId) });
      void qc.invalidateQueries({ queryKey: entityKeys.lists('inventory.stock_count') });
    },
  });
}
