// Getting a new client ready (P9-10): the company profile (what prints show) and the setup
// checklist, which is computed from data — any save elsewhere may change it, so it refetches
// when the page regains focus and after the profile is saved.
import {
  CompanyProfileSchema,
  SetupChecklistResponseSchema,
  type UpdateCompanyProfileRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const setupKeys = {
  all: ['setup'] as const,
  checklist: () => ['setup', 'checklist'] as const,
  company: () => ['setup', 'company'] as const,
};

export function useSetupChecklist(options: { enabled?: boolean } = {}) {
  const http = useHttp();
  return useQuery({
    enabled: options.enabled ?? true,
    queryKey: setupKeys.checklist(),
    queryFn: ({ signal }) =>
      http.get('/setup/checklist', { schema: SetupChecklistResponseSchema, signal }),
    refetchOnWindowFocus: true,
  });
}

export function useCompanyProfile() {
  const http = useHttp();
  return useQuery({
    queryKey: setupKeys.company(),
    queryFn: ({ signal }) => http.get('/admin/company', { schema: CompanyProfileSchema, signal }),
  });
}

export function useUpdateCompanyProfile() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateCompanyProfileRequest) =>
      http.put('/admin/company', { body, schema: CompanyProfileSchema }),
    onSuccess: (profile) => {
      qc.setQueryData(setupKeys.company(), profile);
      void qc.invalidateQueries({ queryKey: setupKeys.checklist() });
    },
  });
}
