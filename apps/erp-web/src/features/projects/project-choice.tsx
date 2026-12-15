'use client';
// Which project a one-project-at-a-time page shows (availability, construction, the group
// housing project pages), and its picker (docs/14 §4.7). The project comes from, in order: the address (`?project=` or the
// route), the user's last project in this company on this device, the first ongoing project,
// the first project. Picking one puts it in the address (reload, Back and shared links keep
// it) and remembers it as the user's last project.
import { useMe } from '@nexus/api-client';
import type { ProjectPickerItem } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import { selectRecentProjects, useProjectsHydrated, useProjectsStore } from '@nexus/stores';
import { ProjectPicker, type ProjectPickerOption } from '@nexus/ui';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo } from 'react';

import { useCurrentCompany } from '../shell/use-shell-data';

/** Project status → picker group (closed projects are not offered by the API). */
const GROUP_OF: Record<string, 'ongoing' | 'planning' | 'completed'> = {
  launched: 'ongoing',
  under_construction: 'ongoing',
  planning: 'planning',
  completed: 'completed',
  handed_over: 'completed',
  // Group housing lists closed projects too (their records stay readable).
  closed: 'completed',
};

/** What the picker needs of a project (real-estate and group-housing lists both have it). */
export type ChoiceProject = Pick<ProjectPickerItem, 'id' | 'code' | 'name' | 'nameBn' | 'status'>;

export interface ProjectChoice {
  /** null while loading, or when there is no project. */
  projectId: string | null;
  /** Where it came from: the address, the user's last project, or the default. */
  source: 'link' | 'recent' | 'default' | null;
  /** False until the user's last project is known (avoids opening the first one first). */
  ready: boolean;
  recentIds: readonly string[];
  choose: (projectId: string) => void;
}

export interface ProjectChoiceOptions {
  /** The project in the address (`?project=` or the route's id). */
  linked?: string | undefined;
  /** Where a pick goes; default: this page with `?project=<id>`. */
  hrefFor?: (projectId: string) => string;
  /** Query parameters that belong to the old project and are dropped (e.g. `building`). */
  dropParams?: readonly string[];
  /** A separate recent list (e.g. `gh` for group housing). */
  scopeKey?: string;
  /** False: only looks (a page that decides where to go doesn't count as a visit). */
  record?: boolean;
}

export function useProjectChoice(
  projects: readonly ChoiceProject[] | undefined,
  { linked, hrefFor, dropParams = [], scopeKey, record = true }: ProjectChoiceOptions = {},
): ProjectChoice {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const me = useMe();
  const { company } = useCurrentCompany();
  const scope =
    me.data && company ? `${me.data.user.id}:${company.id}${scopeKey ? `:${scopeKey}` : ''}` : null;
  const hydrated = useProjectsHydrated();
  const recentIds = useProjectsStore(selectRecentProjects(scope));
  const markUsed = useProjectsStore((s) => s.markUsed);

  const [projectId, source] = useMemo((): [string | null, ProjectChoice['source']] => {
    if (!projects?.length) return [null, null];
    const known = (id: string | null | undefined) =>
      id && projects.some((p) => p.id === id) ? id : null;
    const fromLink = known(linked);
    if (fromLink) return [fromLink, 'link'];
    const fromRecent = recentIds.map(known).find(Boolean);
    if (fromRecent) return [fromRecent, 'recent'];
    return [
      projects.find((p) => GROUP_OF[p.status] === 'ongoing')?.id ?? projects[0]!.id,
      'default',
    ];
  }, [projects, linked, recentIds]);
  // A link names the project, so it needn't wait for the device's history.
  const ready = Boolean(projects) && (hydrated || Boolean(linked)) && Boolean(scope || linked);

  // What the user looks at is their last project (also when it came from a link).
  useEffect(() => {
    if (record && ready && hydrated && scope && projectId) markUsed(scope, projectId);
  }, [record, ready, hydrated, scope, projectId, markUsed]);

  const choose = useCallback(
    (id: string) => {
      if (scope) markUsed(scope, id);
      // Another page: a new history entry, so Back returns to the previous project.
      if (hrefFor) {
        router.push(hrefFor(id));
        return;
      }
      const next = new URLSearchParams(params.toString());
      next.set('project', id);
      for (const p of dropParams) next.delete(p);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [scope, markUsed, hrefFor, router, params, pathname, dropParams],
  );

  return {
    projectId: ready ? projectId : null,
    source: ready ? source : null,
    ready,
    recentIds,
    choose,
  };
}

/** The shared picker with real-estate projects, grouped by status, in the user's language. */
export function ProjectChoicePicker({
  id,
  projects,
  choice,
  className,
}: {
  id?: string;
  projects: readonly ChoiceProject[];
  choice: ProjectChoice;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const options = useMemo<ProjectPickerOption[]>(
    () =>
      projects.map((p) => {
        const bn = locale === 'bn' && p.nameBn;
        return {
          id: p.id,
          code: p.code,
          name: bn ? p.nameBn! : p.name,
          keywords: [bn ? p.name : (p.nameBn ?? '')].filter(Boolean),
          group: GROUP_OF[p.status] ?? 'ongoing',
        };
      }),
    [projects, locale],
  );
  const groups = useMemo(
    () => [
      { key: 'ongoing', label: t('re.projectPicker.ongoing') },
      { key: 'planning', label: t('re.projectPicker.planning') },
      { key: 'completed', label: t('re.projectPicker.completed') },
    ],
    [t],
  );
  return (
    <ProjectPicker
      {...(id ? { id } : {})}
      {...(className ? { className } : {})}
      projects={options}
      groups={groups}
      recentIds={choice.recentIds}
      value={choice.projectId}
      onChange={choice.choose}
      labels={{
        project: t('re.grid.project'),
        searchPlaceholder: t('re.projectPicker.search'),
        noResults: t('re.projectPicker.none'),
        recent: t('re.projectPicker.recent'),
      }}
    />
  );
}
