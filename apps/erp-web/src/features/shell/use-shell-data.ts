'use client';
// Shell data. The menu comes from GET /meta/bootstrap (P2-11: module manifests + the client's
// package, cut to the user's `menu.<item>` permissions); branding is a fixture until tenant
// settings carry it; the user's companies come from GET /auth/me (P1-02).
import { useMe, useMetaBootstrap } from '@nexus/api-client';
import type { MeCompany } from '@nexus/contracts';
import type { Menu } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { useSessionHydrated, useSessionStore } from '@nexus/stores';

import { SHELL_FIXTURE, type ShellData } from './fixtures';

const EMPTY_MENU: Menu = { key: 'main', groups: [] };

export function useShellData(): ShellData {
  const { locale } = useI18n();
  const me = useMe();
  // Only signed-in users have a menu (the auth pages use the branding only).
  const bootstrap = useMetaBootstrapWhen(me.isSuccess, locale);
  return {
    menu: (bootstrap.data?.menu as Menu | undefined) ?? EMPTY_MENU,
    branding: SHELL_FIXTURE.branding,
  };
}

function useMetaBootstrapWhen(enabled: boolean, locale: string) {
  return useMetaBootstrap(locale, { enabled });
}

export type ShellCompany = Pick<MeCompany, 'id' | 'code' | 'name' | 'kind'>;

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
