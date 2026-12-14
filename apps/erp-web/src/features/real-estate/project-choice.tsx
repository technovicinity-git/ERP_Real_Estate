'use client';
// Which project a one-project-at-a-time page shows (availability, construction), and its
// picker (docs/14 §4). The project comes from, in order: the address (`?project=` or the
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
};

export interface ProjectChoice {
  /** null while loading, or when there is no project. */
  projectId: string | null;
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
}

export function useProjectChoice(
  projects: readonly ProjectPickerItem[] | undefined,
  { linked, hrefFor, dropParams = [] }: ProjectChoiceOptions = {},
): ProjectChoice {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const me = useMe();
  const { company } = useCurrentCompany();
  const scope = me.data && company ? `${me.data.user.id}:${company.id}` : null;
  const hydrated = useProjectsHydrated();
  const recentIds = useProjectsStore(selectRecentProjects(scope));
  const markUsed = useProjectsStore((s) => s.markUsed);

  const projectId = useMemo(() => {
    if (!projects?.length) return null;
    const known = (id: string | null | undefined) =>
      id && projects.some((p) => p.id === id) ? id : null;
    return (
      known(linked) ??
      recentIds.map(known).find(Boolean) ??
      projects.find((p) => GROUP_OF[p.status] === 'ongoing')?.id ??
      projects[0]!.id
    );
  }, [projects, linked, recentIds]);
  // A link names the project, so it needn't wait for the device's history.
  const ready = Boolean(projects) && (hydrated || Boolean(linked)) && Boolean(scope || linked);

  // What the user looks at is their last project (also when it came from a link).
  useEffect(() => {
    if (ready && hydrated && scope && projectId) markUsed(scope, projectId);
  }, [ready, hydrated, scope, projectId, markUsed]);

  const choose = useCallback(
    (id: string) => {
      if (scope) markUsed(scope, id);
      if (hrefFor) {
        router.replace(hrefFor(id), { scroll: false });
        return;
      }
      const next = new URLSearchParams(params.toString());
      next.set('project', id);
      for (const p of dropParams) next.delete(p);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [scope, markUsed, hrefFor, router, params, pathname, dropParams],
  );

  return { projectId: ready ? projectId : null, ready, recentIds, choose };
}

/** The shared picker with real-estate projects, grouped by status, in the user's language. */
export function ProjectChoicePicker({
  id,
  projects,
  choice,
  className,
}: {
  id?: string;
  projects: readonly ProjectPickerItem[];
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
