'use client';
// Shell data (menu, companies) as server state in TanStack Query (docs/11 §3.3–3.4), served
// from the fixture for now. P2-11 (`/meta/bootstrap`) and P1-02 (`/auth/me`) replace this
// hook's body with api-client hooks; components don't change.
import { useSessionHydrated, useSessionStore } from '@nexus/stores';
import { useQuery } from '@tanstack/react-query';

import { SHELL_FIXTURE, type ShellCompany, type ShellData } from './fixtures';

export const shellKeys = {
  bootstrap: ['meta', 'bootstrap'] as const,
};

export function useShellData(): ShellData {
  const { data } = useQuery({
    queryKey: shellKeys.bootstrap,
    queryFn: () => Promise.resolve(SHELL_FIXTURE),
    initialData: SHELL_FIXTURE,
    staleTime: Infinity,
  });
  return data;
}

export interface CurrentCompany {
  /** The tab's company, or the user's default; null only if the user has no companies. */
  company: ShellCompany | null;
  companies: readonly ShellCompany[];
  /** False until the tab's saved company is restored — show a skeleton, not the default. */
  ready: boolean;
}

export function useCurrentCompany(): CurrentCompany {
  const { companies, defaultCompanyId } = useShellData();
  const companyId = useSessionStore((s) => s.companyId);
  const ready = useSessionHydrated();
  // A saved company the user can no longer access falls back to the default.
  const company =
    companies.find((c) => c.id === companyId) ??
    companies.find((c) => c.id === defaultCompanyId) ??
    companies[0] ??
    null;
  return { company, companies, ready };
}
