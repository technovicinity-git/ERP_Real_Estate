// Group housing (P5b-02, P5b-03): a land's units grid (generate, reserve, release), member
// registration with the duplicate check, and the Group builder (preview, add, remove). Lands,
// Groups and decisions themselves go through the generic entity hooks.
import {
  type GenerateLandUnitsRequest,
  GroupPreviewSchema,
  LandUnitsResponseSchema,
  MemberResponseSchema,
  type RegisterMemberRequest,
  type ReserveLandUnitsRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const groupHousingKeys = {
  all: ['group-housing'] as const,
  landUnits: (landId: string) => ['group-housing', 'land-units', landId] as const,
  groupPreview: (groupId: string) => ['group-housing', 'group', groupId] as const,
};

export function useLandUnits(landId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.landUnits(landId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/lands/${landId}/units`, { schema: LandUnitsResponseSchema, signal }),
    enabled: Boolean(landId),
  });
}

/** Unit changes refresh the units grid, the land record (counts, status) and Group previews. */
function useLandMutation<V>(
  landId: string,
  run: (http: ReturnType<typeof useHttp>, v: V) => Promise<unknown>,
) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: groupHousingKeys.all });
      void qc.invalidateQueries({ queryKey: entityKeys.entity('group_housing.land') });
      void qc.invalidateQueries({ queryKey: entityKeys.record('group_housing.land', landId) });
    },
  });
}

export function useGenerateLandUnits(landId: string) {
  return useLandMutation(landId, (http, body: GenerateLandUnitsRequest) =>
    http.post(`/group-housing/lands/${landId}/units/generate`, {
      body,
      schema: LandUnitsResponseSchema,
    }),
  );
}

export function useReserveLandUnits(landId: string) {
  return useLandMutation(landId, (http, body: ReserveLandUnitsRequest) =>
    http.post('/group-housing/land-units/reserve', { body, schema: z.unknown() }),
  );
}

export function useReleaseLandUnits(landId: string) {
  return useLandMutation(landId, (http, unitIds: string[]) =>
    http.post('/group-housing/land-units/release', { body: { unitIds }, schema: z.unknown() }),
  );
}

export function useRegisterMember() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: RegisterMemberRequest) =>
      http
        .post('/group-housing/members', { body, schema: MemberResponseSchema })
        .then((r) => r.member),
    onSuccess: () =>
      void qc.invalidateQueries({ queryKey: entityKeys.entity('group_housing.member') }),
  });
}

export function useGroupPreview(groupId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.groupPreview(groupId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/groups/${groupId}/preview`, { schema: GroupPreviewSchema, signal }),
    enabled: Boolean(groupId),
  });
}

function useGroupMutation<V>(
  groupId: string,
  run: (http: ReturnType<typeof useHttp>, v: V) => Promise<unknown>,
) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: groupHousingKeys.groupPreview(groupId) });
      void qc.invalidateQueries({ queryKey: entityKeys.entity('group_housing.group') });
    },
  });
}

export function useAddGroupMember(groupId: string) {
  return useGroupMutation(groupId, (http, memberId: string) =>
    http.post(`/group-housing/groups/${groupId}/members`, {
      body: { memberId },
      schema: GroupPreviewSchema,
    }),
  );
}

export function useRemoveGroupMember(groupId: string) {
  return useGroupMutation(groupId, (http, v: { memberId: string; reason: string }) =>
    http.post(`/group-housing/groups/${groupId}/members/${v.memberId}/remove`, {
      body: { reason: v.reason },
      schema: GroupPreviewSchema,
    }),
  );
}
