// CRM (P5-05): lead conversion and web capture keys. Leads, activities, site visits and kanban moves
// go through the generic entity hooks (`useRecordList`, `useSaveRecord`).
import {
  ConvertLeadResponseSchema,
  type CreateCaptureKeyRequest,
  CreateCaptureKeyResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export function useConvertLead() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (leadId: string) =>
      http.post(`/crm/leads/${leadId}/convert`, { body: {}, schema: ConvertLeadResponseSchema }),
    onSuccess: (out) =>
      void qc.invalidateQueries({ queryKey: entityKeys.record('crm.lead', out.leadId) }),
  });
}

/** A new capture key; the response holds the key itself (shown once). */
export function useCreateCaptureKey() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateCaptureKeyRequest) =>
      http.post('/crm/capture-keys', { body, schema: CreateCaptureKeyResponseSchema }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: entityKeys.lists('crm.capture_key') }),
  });
}
