// Group housing (P5b-02 … P5b-06): a land's units grid (generate, reserve, release), member
// registration with the duplicate check, the Group builder (preview, add, remove), land unit
// sales with payments, and group projects (joint account, lands, Groups, unassigned). Lands,
// Groups, decisions, requirements and committees go through the generic entity hooks.
import {
  type CancelUnitSaleRequest,
  type CreateGroupProjectRequest,
  type CreateUnitSaleRequest,
  type GenerateLandUnitsRequest,
  GroupPreviewSchema,
  GroupProjectDetailSchema,
  GroupProjectListResponseSchema,
  LandUnitsResponseSchema,
  MemberResponseSchema,
  type ReceiveUnitSalePaymentRequest,
  type RegisterMemberRequest,
  type ReserveLandUnitsRequest,
  UnassignedResponseSchema,
  UnitSaleOptionsSchema,
  UnitSaleResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const groupHousingKeys = {
  all: ['group-housing'] as const,
  landUnits: (landId: string) => ['group-housing', 'land-units', landId] as const,
  groupPreview: (groupId: string) => ['group-housing', 'group', groupId] as const,
  saleOptions: () => ['group-housing', 'unit-sale-options'] as const,
  sale: (id: string) => ['group-housing', 'unit-sale', id] as const,
  projects: () => ['group-housing', 'projects'] as const,
  project: (id: string) => ['group-housing', 'project', id] as const,
  unassigned: () => ['group-housing', 'unassigned'] as const,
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

// ---------------------------------------------------------------- land unit sales (P5b-04)

export function useUnitSaleOptions() {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.saleOptions(),
    queryFn: ({ signal }) =>
      http.get('/group-housing/unit-sales/options', { schema: UnitSaleOptionsSchema, signal }),
  });
}

export function useUnitSale(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.sale(id),
    queryFn: ({ signal }) =>
      http
        .get(`/group-housing/unit-sales/${id}`, { schema: UnitSaleResponseSchema, signal })
        .then((r) => r.sale),
  });
}

/** Sales change units, lands, Groups and the registers: refresh all group-housing data. */
function useSaleMutation<V, R>(run: (http: ReturnType<typeof useHttp>, v: V) => Promise<R>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: groupHousingKeys.all });
      for (const e of [
        'group_housing.unit_sale',
        'group_housing.unit_sale_payment',
        'group_housing.land',
        'group_housing.group',
      ])
        void qc.invalidateQueries({ queryKey: entityKeys.entity(e) });
    },
  });
}

export function useCreateUnitSale() {
  return useSaleMutation((http, body: CreateUnitSaleRequest) =>
    http
      .post('/group-housing/unit-sales', { body, schema: UnitSaleResponseSchema })
      .then((r) => r.sale),
  );
}

export function useReceiveUnitSalePayment(saleId: string) {
  return useSaleMutation((http, body: ReceiveUnitSalePaymentRequest) =>
    http
      .post(`/group-housing/unit-sales/${saleId}/payments`, {
        body,
        schema: UnitSaleResponseSchema,
      })
      .then((r) => r.sale),
  );
}

export function useCancelUnitSalePayment(saleId: string) {
  return useSaleMutation((http, v: CancelUnitSaleRequest & { paymentId: string }) =>
    http.post(`/group-housing/unit-sales/${saleId}/payments/${v.paymentId}/cancel`, {
      body: { reason: v.reason, version: v.version },
      schema: UnitSaleResponseSchema,
    }),
  );
}

export function useCancelUnitSale(saleId: string) {
  return useSaleMutation((http, body: CancelUnitSaleRequest) =>
    http.post(`/group-housing/unit-sales/${saleId}/cancel`, {
      body,
      schema: UnitSaleResponseSchema,
    }),
  );
}

// ---------------------------------------------------------------- group projects (P5b-05)

export function useGroupProjects(options: { enabled?: boolean } = {}) {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.projects(),
    enabled: options.enabled ?? true,
    queryFn: ({ signal }) =>
      http
        .get('/group-housing/projects', { schema: GroupProjectListResponseSchema, signal })
        .then((r) => r.items),
  });
}

export function useGroupProject(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.project(id),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${id}`, { schema: GroupProjectDetailSchema, signal }),
  });
}

export function useUnassigned() {
  const http = useHttp();
  return useQuery({
    queryKey: groupHousingKeys.unassigned(),
    queryFn: ({ signal }) =>
      http.get('/group-housing/unassigned', { schema: UnassignedResponseSchema, signal }),
  });
}

/** Project changes move lands and Groups and fill the roster. */
function useProjectMutation<V, R>(run: (http: ReturnType<typeof useHttp>, v: V) => Promise<R>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: groupHousingKeys.all });
      for (const e of [
        'real_estate.project',
        'group_housing.land',
        'group_housing.group',
        'group_housing.roster',
      ])
        void qc.invalidateQueries({ queryKey: entityKeys.entity(e) });
    },
  });
}

export function useCreateGroupProject() {
  return useProjectMutation((http, body: CreateGroupProjectRequest) =>
    http.post('/group-housing/projects', { body, schema: GroupProjectDetailSchema }),
  );
}

export function useAddProjectLand(projectId: string) {
  return useProjectMutation((http, landId: string) =>
    http.post(`/group-housing/projects/${projectId}/lands`, {
      body: { landId },
      schema: GroupProjectDetailSchema,
    }),
  );
}

export function useAddProjectGroup(projectId: string) {
  return useProjectMutation((http, groupId: string) =>
    http.post(`/group-housing/projects/${projectId}/groups`, {
      body: { groupId },
      schema: GroupProjectDetailSchema,
    }),
  );
}

export * from './alloc.js';
export * from './plan.js';
export * from './portal.js';
