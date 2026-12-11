// Bookings, applicants, payment plans and schedules (P5-07, P5-08): the booking wizard's data and
// actions. Confirming uses the workflow hook (`useTransition('real_estate.booking', id)`); the
// approval is decided in the approvals inbox.
import {
  ApplicantMatchesResponseSchema,
  BookingDetailSchema,
  type CreateApplicantRequest,
  CreateApplicantResponseSchema,
  type CreateBookingRequest,
  PaymentPlanOptionsResponseSchema,
  ReachMilestoneResponseSchema,
  type RescheduleRequest,
  TransitionResponseSchema,
  type UpdateBookingRequest,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { workflowKeys } from '../workflow/index.js';

export const bookingKeys = {
  all: ['real-estate', 'bookings'] as const,
  detail: (id: string) => ['real-estate', 'bookings', id] as const,
  plans: (projectId: string) => ['real-estate', 'plans', projectId] as const,
  duplicates: (phone: string, nid: string) => ['real-estate', 'applicants', phone, nid] as const,
};

/** Active payment plans offered for a project. */
export function usePaymentPlans(projectId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: bookingKeys.plans(projectId ?? ''),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/payment-plans', {
          schema: PaymentPlanOptionsResponseSchema,
          signal,
          query: { projectId: projectId! },
        })
        .then((r) => r.items),
    enabled: !!projectId,
    staleTime: 60_000,
  });
}

/** A booking with its price, schedule (preview while a draft), issues and history. */
export function useBooking(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: bookingKeys.detail(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/bookings/${id}`, { schema: BookingDetailSchema, signal }),
    enabled: !!id,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}

const CreatedSchema = z.object({ id: z.uuid(), resumed: z.boolean() });

/** Starts (or resumes) the draft booking of a unit; the unit is held for it. */
export function useCreateBooking() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBookingRequest) =>
      http.post('/real-estate/bookings', { body, schema: CreatedSchema }),
    // The grid shows the unit held for the draft.
    onSettled: () => void qc.invalidateQueries({ queryKey: ['real-estate', 'availability'] }),
  });
}

function useBookingMutation<V>(fn: (vars: V) => Promise<z.infer<typeof BookingDetailSchema>>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (d) => qc.setQueryData(bookingKeys.detail(d.id), d),
  });
}

/** Saves wizard changes (step autosave included). */
export function useUpdateBooking(id: string) {
  const http = useHttp();
  return useBookingMutation((body: UpdateBookingRequest) =>
    http.patch(`/real-estate/bookings/${id}`, { body, schema: BookingDetailSchema }),
  );
}

/** Checks the draft before the confirm transition (422 lists the problems). */
export function useBookingReady(id: string) {
  const http = useHttp();
  return useBookingMutation((version: number) =>
    http.post(`/real-estate/bookings/${id}/ready`, {
      body: { version },
      schema: BookingDetailSchema,
    }),
  );
}

/**
 * A booking's workflow transition (`confirm`, `cancel`): like `useTransition`, and it also
 * refreshes the booking, the grid and the bookings list (status, number, unit status change).
 */
export function useBookingTransition(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    // The screen shows its own toast and field errors.
    meta: { silent: true },
    mutationFn: (input: { transition: string; comment?: string }) =>
      http.post(`/e/real_estate.booking/${id}/transition`, {
        body: input,
        schema: TransitionResponseSchema,
      }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['real-estate'] }),
        qc.invalidateQueries({ queryKey: workflowKeys.all }),
        qc.invalidateQueries({ queryKey: entityKeys.entity('real_estate.booking') }),
      ]),
  });
}

export function useReschedule(id: string) {
  const http = useHttp();
  return useBookingMutation((body: RescheduleRequest) =>
    http.post(`/real-estate/bookings/${id}/reschedule`, { body, schema: BookingDetailSchema }),
  );
}

export function useReachMilestone(projectId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, date }: { key: string; date: string }) =>
      http.post(`/real-estate/projects/${projectId}/milestones/${key}/reach`, {
        body: { date },
        schema: ReachMilestoneResponseSchema,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: bookingKeys.all }),
  });
}

/** Customers with the same phone or NID (create-applicant dialog). */
export function useApplicantDuplicates(phone: string, nid: string) {
  const http = useHttp();
  const digits = (v: string) => v.replace(/\D/g, '');
  return useQuery({
    queryKey: bookingKeys.duplicates(digits(phone), digits(nid)),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/applicants/duplicates', {
          schema: ApplicantMatchesResponseSchema,
          signal,
          query: { phone: phone || undefined, nid: nid || undefined },
        })
        .then((r) => r.items),
    enabled: digits(phone).length >= 10 || digits(nid).length >= 10,
    staleTime: 30_000,
  });
}

export function useCreateApplicant() {
  const http = useHttp();
  return useMutation({
    mutationFn: (body: CreateApplicantRequest) =>
      http.post('/real-estate/applicants', { body, schema: CreateApplicantResponseSchema }),
  });
}
