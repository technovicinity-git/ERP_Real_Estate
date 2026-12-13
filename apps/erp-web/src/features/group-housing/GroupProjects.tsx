'use client';
// Group projects (P5b-05, wireframe gh-project-and-committee): the list, a new project (the
// project, its joint account = fund book, and the lands moving in, in one step) and the project
// page — lands, Groups in the project, Groups still deciding, the roster in numbers, the
// requirements and committees; add a land or a stayed Group from here.
import {
  isApiError,
  useAddProjectGroup,
  useAddProjectLand,
  useCan,
  useCreateGroupProject,
  useGroupProject,
  useGroupProjects,
  useUnassigned,
} from '@nexus/api-client';
import type { GroupProjectDetail, UnassignedResponse } from '@nexus/contracts';
import { type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  NativeSelect,
  PageHeader,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useState } from 'react';

import { ProjectTabs } from './Planning';

export const LAND_STATUS: Record<string, MessageKey> = {
  acquiring: 'gh.land.stAcquiring',
  selling: 'gh.land.stSelling',
  sold_out: 'gh.land.stSoldOut',
  in_project: 'gh.land.stInProject',
  closed: 'gh.land.stClosed',
};
export const GROUP_STATUS: Record<string, MessageKey> = {
  forming: 'gh.groupSt.forming',
  assigned: 'gh.groupSt.assigned',
  decision_pending: 'gh.groupSt.decisionPending',
  stayed: 'gh.groupSt.stayed',
  exited: 'gh.groupSt.exited',
  in_project: 'gh.groupSt.inProject',
};

function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">{t('state.loading')}</span>
      <Skeleton className="h-10 w-72" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useI18n();
  return (
    <EmptyState
      headingLevel={1}
      title={
        isApiError(error) && error.code === 'NOT_FOUND'
          ? t('entity.notFound.title')
          : t('state.error.title')
      }
      description={isApiError(error) ? error.message : t('errors.network')}
      action={
        <Button type="button" variant="outline" onClick={retry}>
          {t('state.error.retry')}
        </Button>
      }
    />
  );
}

export function GroupProjectsList() {
  const { t } = useI18n();
  const projects = useGroupProjects();
  const canCreate = useCan('gh.project.create');
  if (projects.isPending) return <Loading />;
  if (projects.error)
    return <Failed error={projects.error} retry={() => void projects.refetch()} />;
  const items = projects.data;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('gh.project.list')}
        description={t('gh.project.listHelp')}
        actions={
          canCreate ? (
            <Button asChild>
              <Link href="/group-housing/projects/new">{t('gh.project.new')}</Link>
            </Button>
          ) : null
        }
      />
      {items.length === 0 ? (
        <EmptyState
          title={t('gh.project.empty')}
          description={t('gh.project.emptyHelp')}
          action={
            canCreate ? (
              <Button asChild>
                <Link href="/group-housing/projects/new">{t('gh.project.new')}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((p) => (
            <li key={p.id}>
              <Link
                href={`/group-housing/projects/${p.id}`}
                className="flex h-full flex-col gap-2 rounded-card border p-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="font-semibold">
                  {p.code} · {p.name}
                </span>
                <span className="text-xs text-muted-foreground">
                  {p.fundBook
                    ? t('gh.project.jointAccount', { code: p.fundBook.code })
                    : t('gh.project.noFundBook')}
                </span>
                <span className="text-sm tabular-nums">
                  {t('gh.project.counts', { lands: p.lands, groups: p.groups, roster: p.roster })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NewGroupProject() {
  const { t } = useI18n();
  const router = useRouter();
  const create = useCreateGroupProject();
  const unassigned = useUnassigned();
  const [v, setV] = useState<Record<string, string>>({});
  const [landIds, setLandIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!/^[0-9A-Za-z_-]{1,20}$/.test(v['code']?.trim() ?? ''))
      found['code'] = t('gh.project.codeHint');
    if ((v['name']?.trim().length ?? 0) < 2) found['name'] = t('form.required');
    setErrors(found);
    if (Object.keys(found).length) return;
    create.mutate(
      {
        code: v['code']!.trim(),
        name: v['name']!.trim(),
        ...(v['nameBn']?.trim() ? { nameBn: v['nameBn'].trim() } : {}),
        ...(v['district']?.trim() ? { district: v['district'].trim() } : {}),
        ...(v['address']?.trim() ? { address: v['address'].trim() } : {}),
        landIds,
      },
      {
        onSuccess: (out) => {
          toast.success(t('gh.project.created', { code: out.project.code }));
          router.push(`/group-housing/projects/${out.project.id}`);
        },
        onError: (error) => {
          if (isApiError(error) && error.details?.length) {
            const mapped: Record<string, string> = {};
            for (const d of error.details) mapped[d.path] = d.message;
            setErrors(mapped);
          }
        },
      },
    );
  };
  const field = (key: string, label: string, hint?: string) => (
    <FormField label={label} error={errors[key]} hint={hint}>
      {(p) => <Input {...p} value={v[key] ?? ''} onChange={(e) => put(key, e.target.value)} />}
    </FormField>
  );
  const lands = unassigned.data?.lands ?? [];
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/projects"
            label={t('gh.project.list')}
            linkComponent={Link}
          />
        }
        title={t('gh.project.new')}
        description={t('gh.project.newHelp')}
      />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4 rounded-card border p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field('code', t('gh.project.code'), t('gh.project.codeHint'))}
          {field('name', t('gh.project.name'))}
          {field('nameBn', t('gh.project.nameBn'))}
          {field('district', t('gh.project.district'))}
          <div className="sm:col-span-2">
            <FormField label={t('gh.member.address')}>
              {(p) => (
                <Textarea
                  {...p}
                  rows={2}
                  value={v['address'] ?? ''}
                  onChange={(e) => put('address', e.target.value)}
                />
              )}
            </FormField>
          </div>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t('gh.project.landsIn')}</legend>
          <p className="text-xs text-muted-foreground">{t('gh.project.landsHelp')}</p>
          {unassigned.isPending ? (
            <Skeleton className="h-12 w-full" />
          ) : lands.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('gh.project.noFreeLands')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {lands.map((l) => (
                <li key={l.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={landIds.includes(l.id)}
                      onChange={(e) =>
                        setLandIds((x) =>
                          e.target.checked ? [...x, l.id] : x.filter((id) => id !== l.id),
                        )
                      }
                    />
                    {l.docNo} · {l.name} — {t(LAND_STATUS[l.status] ?? 'gh.land.stSelling')}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <InlineAlert tone="info">{t('gh.project.fundBookNote')}</InlineAlert>
        {create.error && !(isApiError(create.error) && create.error.details?.length) ? (
          <InlineAlert tone="danger">
            {isApiError(create.error) ? create.error.message : t('errors.network')}
          </InlineAlert>
        ) : null}
        <div className="sticky bottom-0 flex justify-end gap-2 bg-background py-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push('/group-housing/projects')}
          >
            {t('security.cancel')}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? t('admin.saving') : t('gh.project.create')}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function GroupProjectPage({ id }: { id: string }) {
  const project = useGroupProject(id);
  if (project.isPending) return <Loading />;
  if (project.error || !project.data)
    return <Failed error={project.error} retry={() => void project.refetch()} />;
  return <ProjectView p={project.data} />;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ProjectView({ p }: { p: GroupProjectDetail }) {
  const { t } = useI18n();
  const canUpdate = useCan('gh.project.update');
  const canCommittee = useCan('gh.committee.create');
  const unassigned = useUnassigned();
  const muted = (text: string) => (
    <p className="rounded-card border p-4 text-sm text-muted-foreground">{text}</p>
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/projects"
            label={t('gh.project.list')}
            linkComponent={Link}
          />
        }
        title={`${p.project.code} · ${p.project.name}`}
        description={
          p.project.fundBook
            ? t('gh.project.jointAccount', { code: p.project.fundBook.code })
            : t('gh.project.noFundBook')
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link
                href={
                  p.requirementId
                    ? `/e/group_housing/project_requirement/${p.requirementId}`
                    : '/e/group_housing/project_requirement/new'
                }
              >
                {t(p.requirementId ? 'gh.project.requirements' : 'gh.project.addRequirements')}
              </Link>
            </Button>
            {canCommittee ? (
              <Button asChild variant="outline">
                <Link href="/e/group_housing/committee/new">{t('gh.project.newCommittee')}</Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <ProjectTabs projectId={p.project.id} current="project" />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [t('gh.project.lands'), p.lands.length],
          [t('gh.project.groups'), p.groups.length],
          [t('gh.project.roster'), p.roster.active],
          [t('gh.project.rosterUnits'), p.roster.units],
        ].map(([label, value]) => (
          <div key={String(label)} className="flex flex-col gap-1 rounded-card border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="lands-h" title={t('gh.project.lands')}>
          {p.lands.length === 0 ? (
            muted(t('gh.project.noLands'))
          ) : (
            <ul className="flex flex-col gap-2">
              {p.lands.map((l) => (
                <li
                  key={l.id}
                  className="flex justify-between gap-2 rounded-card border p-3 text-sm"
                >
                  <Link
                    href={`/e/group_housing/land/${l.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {l.docNo} · {l.name}
                  </Link>
                  <span className="text-muted-foreground tabular-nums">
                    {t('gh.project.landUnits', {
                      sold: l.unitsSold,
                      company: l.companyUnits,
                      owner: l.ownerUnits,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canUpdate ? <AddLand projectId={p.project.id} options={unassigned.data} /> : null}
        </Section>
        <Section id="groups-h" title={t('gh.project.groups')}>
          {p.groups.length === 0 ? (
            muted(t('gh.project.noGroups'))
          ) : (
            <ul className="flex flex-col gap-2">
              {p.groups.map((g) => (
                <li
                  key={g.id}
                  className="flex justify-between gap-2 rounded-card border p-3 text-sm"
                >
                  <Link
                    href={`/e/group_housing/group/${g.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {g.code} · {g.name}
                  </Link>
                  <span className="text-muted-foreground tabular-nums">
                    {t('gh.project.groupJoined', { n: g.membersAdded })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {p.pendingGroups.length ? (
            <InlineAlert tone="warning">
              {t('gh.project.pending', {
                groups: p.pendingGroups
                  .map((g) => `${g.code} (${t(GROUP_STATUS[g.status] ?? 'gh.groupSt.forming')})`)
                  .join(', '),
              })}
            </InlineAlert>
          ) : null}
          {canUpdate ? <AddGroup projectId={p.project.id} options={unassigned.data} /> : null}
        </Section>
      </div>
      <Section id="committees-h" title={t('gh.project.committees')}>
        {p.committees.length === 0 ? (
          muted(t('gh.project.noCommittees'))
        ) : (
          <ul className="flex flex-col gap-2">
            {p.committees.map((c) => (
              <li key={c.id} className="flex justify-between gap-2 rounded-card border p-3 text-sm">
                <Link
                  href={`/e/group_housing/committee/${c.id}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {c.name}
                </Link>
                <StatusBadge tone={c.status === 'registered' ? 'success' : 'neutral'}>
                  {t(
                    c.status === 'registered'
                      ? 'gh.committee.registered'
                      : c.status === 'dissolved'
                        ? 'gh.committee.dissolved'
                        : 'gh.committee.proposed',
                  )}
                </StatusBadge>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm">
          <Link href="/e/group_housing/roster" className="underline underline-offset-2">
            {t('gh.project.openRoster', { n: p.roster.total })}
          </Link>
        </p>
      </Section>
    </div>
  );
}

function AddLand({
  projectId,
  options,
}: {
  projectId: string;
  options: UnassignedResponse | undefined;
}) {
  const { t } = useI18n();
  const add = useAddProjectLand(projectId);
  const [landId, setLandId] = useState('');
  const lands = options?.lands ?? [];
  if (!lands.length) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!landId) return;
    add.mutate(landId, {
      onSuccess: () => {
        toast.success(t('gh.project.landAdded'));
        setLandId('');
      },
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-card border border-dashed p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <FormField label={t('gh.project.addLand')} className="flex-1">
          {(p) => (
            <NativeSelect {...p} value={landId} onChange={(e) => setLandId(e.target.value)}>
              <option value="">{t('gh.sale.chooseLand')}</option>
              {lands.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.docNo} · {l.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <Button type="submit" variant="outline" disabled={!landId || add.isPending}>
          {t('gh.project.add')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('gh.project.addLandHelp')}</p>
      {add.error ? (
        <InlineAlert tone="danger">
          {isApiError(add.error) ? add.error.message : t('errors.network')}
        </InlineAlert>
      ) : null}
    </form>
  );
}

function AddGroup({
  projectId,
  options,
}: {
  projectId: string;
  options: UnassignedResponse | undefined;
}) {
  const { t } = useI18n();
  const add = useAddProjectGroup(projectId);
  const [groupId, setGroupId] = useState('');
  const groups = options?.groups ?? [];
  if (!groups.length) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!groupId) return;
    add.mutate(groupId, {
      onSuccess: (out) => {
        const joined = out.groups.find((g) => g.id === groupId);
        toast.success(t('gh.project.groupAdded', { n: joined?.membersAdded ?? 0 }));
        setGroupId('');
      },
    });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-card border border-dashed p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <FormField label={t('gh.project.addGroup')} className="flex-1">
          {(p) => (
            <NativeSelect {...p} value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">{t('gh.project.chooseGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.code} · {g.name} ({g.land.docNo})
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <Button type="submit" variant="outline" disabled={!groupId || add.isPending}>
          {t('gh.project.add')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('gh.project.addGroupHelp')}</p>
      {add.error ? (
        <InlineAlert tone="danger">
          {isApiError(add.error) ? add.error.message : t('errors.network')}
        </InlineAlert>
      ) : null}
    </form>
  );
}

/** Nothing dropped between stages (§4): lands without a project, stayed Groups outside one. */
export function UnassignedPage() {
  const { t } = useI18n();
  const data = useUnassigned();
  if (data.isPending) return <Loading />;
  if (data.error) return <Failed error={data.error} retry={() => void data.refetch()} />;
  const { lands, groups } = data.data;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('gh.unassigned.title')} description={t('gh.unassigned.help')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="ul-h" title={t('gh.unassigned.lands', { n: lands.length })}>
          {lands.length === 0 ? (
            <p className="rounded-card border p-4 text-sm text-muted-foreground">
              {t('gh.unassigned.noLands')}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {lands.map((l) => (
                <li
                  key={l.id}
                  className="flex flex-wrap justify-between gap-2 rounded-card border p-3 text-sm"
                >
                  <Link
                    href={`/e/group_housing/land/${l.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {l.docNo} · {l.name}
                  </Link>
                  <span className="flex items-center gap-2 text-muted-foreground tabular-nums">
                    {t('gh.project.landUnits', {
                      sold: l.unitsSold,
                      company: l.companyUnits,
                      owner: l.ownerUnits,
                    })}
                    <StatusBadge tone="neutral">
                      {t(LAND_STATUS[l.status] ?? 'gh.land.stSelling')}
                    </StatusBadge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section id="ug-h" title={t('gh.unassigned.groups', { n: groups.length })}>
          {groups.length === 0 ? (
            <p className="rounded-card border p-4 text-sm text-muted-foreground">
              {t('gh.unassigned.noGroups')}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {groups.map((g) => (
                <li
                  key={g.id}
                  className="flex flex-wrap justify-between gap-2 rounded-card border p-3 text-sm"
                >
                  <Link
                    href={`/e/group_housing/group/${g.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {g.code} · {g.name}
                  </Link>
                  <span className="text-muted-foreground tabular-nums">
                    {t('gh.unassigned.groupLine', {
                      land: g.land.docNo,
                      members: g.membersCount,
                      units: g.unitsCount,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {groups.length ? (
            <p className="text-sm text-muted-foreground">{t('gh.unassigned.groupHelp')}</p>
          ) : null}
        </Section>
      </div>
    </div>
  );
}
