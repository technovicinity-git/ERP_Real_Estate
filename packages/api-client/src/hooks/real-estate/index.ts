export * from './agents-construction.js';
// Real estate (P5-01..P5-04, P5-06): the availability grid's data (projects the user may see, one
// project's buildings, floors and units), a unit's price breakdown, holds, block/unblock, applying
// a price list and generating units. Projects, buildings, units, land, landowner agreements and
// price lists themselves go through the generic entity hooks.
import {
  ApplyPriceListResponseSchema,
  AvailabilityResponseSchema,
  type BlockUnitRequest,
  type CreateHoldRequest,
  HoldSchema,
  ProjectPickerResponseSchema,
  type UnblockUnitRequest,
  UnitPriceSchema,
  UnitStatusChangeResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useHttp } from '../../provider.js';

export const realEstateKeys = {
  all: ['real-estate'] as const,
  projects: () => ['real-estate', 'projects'] as const,
  availability: (projectId: string) => ['real-estate', 'availability', projectId] as const,
  availabilityAll: () => ['real-estate', 'availability'] as const,
  price: (unitId: string) => ['real-estate', 'price', unitId] as const,
};

/** Projects the user's row scope reaches (the picker). */
export function useRealEstateProjects() {
  const http = useHttp();
  return useQuery({
    queryKey: realEstateKeys.projects(),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/projects', { schema: ProjectPickerResponseSchema, signal })
        .then((r) => r.items),
    staleTime: 60_000,
  });
}

/** Performance mark set when the grid's data arrives (P5-04 AC: 500 units render < 1 s). */
export const AVAILABILITY_DATA_MARK = 're.grid.data';

/**
 * One project's grid: buildings, floors, units with their active holds. Refetched every 60 s
 * while the tab is visible and on focus (wireframe §3 "Live update").
 */
export function useAvailability(projectId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: realEstateKeys.availability(projectId ?? ''),
    queryFn: async ({ signal }) => {
      const out = await http.get('/real-estate/availability', {
        schema: AvailabilityResponseSchema,
        signal,
        query: { projectId: projectId! },
      });
      if (typeof performance !== 'undefined') performance.mark(AVAILABILITY_DATA_MARK);
      return out;
    },
    enabled: !!projectId,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

/** The unit's price today with its breakdown (rate, premiums, parking, charges). */
export function useUnitPrice(unitId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: realEstateKeys.price(unitId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/units/${unitId}/price`, { schema: UnitPriceSchema, signal }),
    enabled: !!unitId,
  });
}

const HoldResponseSchema = z.object({ hold: HoldSchema, unitVersion: z.number().int() });
const ReleaseResponseSchema = z.object({
  holdId: z.string(),
  status: z.string(),
  unitStatus: z.string().nullable(),
});

/** Every unit-changing action refreshes the grid (the 409 loser too: someone else won). */
function useUnitMutation<TVars, TOut>(fn: (vars: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: realEstateKeys.availabilityAll() }),
  });
}

export function useCreateHold() {
  const http = useHttp();
  return useUnitMutation((body: CreateHoldRequest) =>
    http.post('/real-estate/holds', { body, schema: HoldResponseSchema }),
  );
}

export function useReleaseHold() {
  const http = useHttp();
  return useUnitMutation(({ holdId, reason }: { holdId: string; reason?: string }) =>
    http.post(`/real-estate/holds/${holdId}/release`, {
      body: reason ? { reason } : {},
      schema: ReleaseResponseSchema,
    }),
  );
}

export function useBlockUnit() {
  const http = useHttp();
  return useUnitMutation(({ unitId, ...body }: BlockUnitRequest & { unitId: string }) =>
    http.post(`/real-estate/units/${unitId}/block`, {
      body,
      schema: UnitStatusChangeResponseSchema,
    }),
  );
}

export function useUnblockUnit() {
  const http = useHttp();
  return useUnitMutation(({ unitId, ...body }: UnblockUnitRequest & { unitId: string }) =>
    http.post(`/real-estate/units/${unitId}/unblock`, {
      body,
      schema: UnitStatusChangeResponseSchema,
    }),
  );
}

/** Reprices the project's available developer units from a price list. */
export function useApplyPriceList() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (listId: string) =>
      http.post(`/real-estate/price-lists/${listId}/apply`, {
        body: {},
        schema: ApplyPriceListResponseSchema,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: realEstateKeys.all }),
  });
}

export interface GenerateUnitsVars {
  buildingId: string;
  positions: string[];
  fromLevel: number;
  toLevel: number;
  unitType: string;
  sizeSft?: string | null;
  bedrooms?: number | null;
  facingByPosition?: Record<string, string>;
}

/** Creates a building's units floor by floor (existing codes are skipped). */
export function useGenerateUnits() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ buildingId, ...body }: GenerateUnitsVars) =>
      http.post(`/real-estate/buildings/${buildingId}/generate-units`, {
        body,
        schema: z.object({ created: z.number().int(), skipped: z.number().int() }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: realEstateKeys.all }),
  });
}
export * from './after-sale.js';
export * from './bookings.js';
export * from './rental.js';
export * from './sales.js';
