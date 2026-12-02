'use client';
// Shell data. Menu and branding are fixtures served as server state (TanStack Query) until
// /meta/bootstrap (P2-11) and tenant settings (P1-01+); the user's companies come from
// GET /auth/me (P1-02).
import { useMe } from '@nexus/api-client';
import type { MeCompany } from '@nexus/contracts';
import { useSessionHydrated, useSessionStore } from '@nexus/stores';
import { useQuery } from '@tanstack/react-query';

import { SHELL_FIXTURE, type ShellData } from './fixtures';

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

export type ShellCompany = Pick<MeCompany, 'id' | 'code' | 'name'>;

export interface CurrentCompany {
  /** The tab's company, or the user's default; null only if the user has no companies. */
  company: ShellCompany | null;
  companies: readonly ShellCompany[];
  /**
   * False until the signed-in user is known and the tab's saved company is restored —
   * show a skeleton, not a guess.
   */
  ready: boolean;
}

const NO_COMPANIES: readonly ShellCompany[] = [];

export function useCurrentCompany(): CurrentCompany {
  const me = useMe();
  const companyId = useSessionStore((s) => s.companyId);
  const hydrated = useSessionHydrated();
  const companies = me.data?.companies ?? NO_COMPANIES;
  // A saved company the user can no longer access falls back to the default.
  const company =
    companies.find((c) => c.id === companyId) ??
    companies.find((c) => c.id === me.data?.defaultCompanyId) ??
    companies[0] ??
    null;
  return { company, companies, ready: hydrated && me.isSuccess };
}
