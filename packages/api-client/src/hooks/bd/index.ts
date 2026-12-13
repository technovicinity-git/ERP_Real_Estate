// BD compliance (P8-01, P8-03): the tax setup overview (rate counts, property VAT mode, what is
// withheld and not yet deposited) and loading the standard rates. Rates, profiles, challans and
// certificates use the generic entity hooks; posting and issuing go through the workflow hooks.
import { BdLoadStandardResponseSchema, BdOverviewSchema } from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const bdKeys = {
  all: ['bd'] as const,
  overview: () => ['bd', 'overview'] as const,
};

/** Rate counts, the property VAT mode and the deductions not yet deposited. */
export function useBdOverview(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: bdKeys.overview(),
    queryFn: ({ signal }) => http.get('/bd/overview', { schema: BdOverviewSchema, signal }),
    enabled,
  });
}

/** Adds the standard VAT, property VAT and VDS / TDS rates the company doesn't have yet. */
export function useLoadBdStandard() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post('/bd/rates/load-standard', { body: {}, schema: BdLoadStandardResponseSchema }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: bdKeys.all });
      await qc.invalidateQueries({ queryKey: entityKeys.all });
    },
  });
}
