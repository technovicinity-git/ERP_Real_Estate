'use client';
// Role editor (09 §2.6 #2–#5, #10; wireframe §2.5): permissions matrix, resources, fields,
// holders, history. Permissions and resources are one working copy with one save bar; saving
// reports separation-of-duties warnings or explains a block.
import {
  useAdminCatalog,
  useCan,
  useRole,
  useRoleHistory,
  useSetRolePermissions,
} from '@nexus/api-client';
import type { RoleDetail, SodWarning } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Breadcrumbs,
  InlineAlert,
  Input,
  PageHeader,
  SaveBar,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useMemo, useState } from 'react';

import { announceWrite, ErrorAlert, HistoryList, QueryState, useLabel } from '../common';
import {
  changeCount,
  filterCatalog,
  fromGrants,
  type MatrixState,
  toGrants,
} from '../matrix-model';
import { SodWarnings } from '../users/UserRolesTab';
import { FieldAccessGrid } from './FieldAccessGrid';
import { MONEY_INPUT, PermissionMatrix } from './PermissionMatrix';
import { ResourcesPanel } from './ResourcesPanel';
import { RoleActions } from './RoleActions';

type Tab = 'permissions' | 'resources' | 'fields' | 'users' | 'history';

export function RoleEditor({ id }: { id: string }) {
  const role = useRole(id);
  const catalog = useAdminCatalog();
  // Kept here: the editor below remounts when the saved role changes.
  const [warnings, setWarnings] = useState<SodWarning[]>([]);
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <QueryState
        isPending={role.isPending || catalog.isPending}
        error={role.error ?? catalog.error}
        onRetry={() => {
          void role.refetch();
          void catalog.refetch();
        }}
      >
        {role.data && catalog.data ? (
          // Remount on a new server version: the working copy restarts from what was saved.
          <Editor
            key={role.data.updatedAt}
            role={role.data}
            catalog={catalog.data}
            warnings={warnings}
            setWarnings={setWarnings}
          />
        ) : null}
      </QueryState>
    </div>
  );
}

function Editor({
  role,
  catalog,
  warnings,
  setWarnings,
}: {
  role: RoleDetail;
  catalog: NonNullable<ReturnType<typeof useAdminCatalog>['data']>;
  warnings: SodWarning[];
  setWarnings: (w: SodWarning[]) => void;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const canUpdate = useCan('core.role.update');
  const readOnly = role.isSystem || !canUpdate;
  const saved = useMemo(() => fromGrants(role.grants), [role.grants]);
  const [state, setState] = useState<MatrixState>(saved);
  const [tab, setTab] = useState<Tab>('permissions');
  const [query, setQuery] = useState('');
  const save = useSetRolePermissions(role.id);
  const history = useRoleHistory(role.id, tab === 'history');
  const searchId = useId();

  const modules = useMemo(() => filterCatalog(catalog, query), [catalog, query]);
  const changes = changeCount(saved, state);
  const invalidLimits = new Set(
    [...state.entries()]
      .filter(([, g]) => g.amountLimit !== null && !MONEY_INPUT.test(g.amountLimit))
      .map(([k]) => k),
  );

  const submit = () => {
    if (invalidLimits.size) {
      setTab('permissions');
      document.getElementById(`limit-${[...invalidLimits][0]!}`)?.focus();
      return;
    }
    setWarnings([]);
    save.mutate(toGrants(state), {
      onSuccess: (res) => {
        setWarnings(res.warnings);
        // Held for a second admin: nothing changed — back to what is saved.
        if (announceWrite(res, t)) setState(saved);
      },
    });
  };

  return (
    <>
      <PageHeader
        breadcrumbs={
          <Breadcrumbs
            label={t('admin.breadcrumbs')}
            items={[
              { label: t('admin.roles.title'), href: '/admin/roles' },
              { label: label(role.name) },
            ]}
            linkComponent={Link}
          />
        }
        title={label(role.name)}
        actions={<RoleActions role={role} />}
        status={
          <StatusBadge tone={role.active ? 'success' : 'neutral'}>
            {role.active ? t('admin.roles.active') : t('admin.roles.inactive')}
          </StatusBadge>
        }
        meta={
          <>
            <span className="font-mono">{role.key}</span>
            <span>{t('admin.roles.holders', { count: role.usersCount })}</span>
          </>
        }
      />
      {role.isSystem ? (
        <InlineAlert tone="info">{t('admin.roles.systemReadOnly')}</InlineAlert>
      ) : !canUpdate ? (
        <InlineAlert tone="info">{t('admin.readOnly')}</InlineAlert>
      ) : null}
      <ErrorAlert error={save.error} />
      <SodWarnings warnings={warnings} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="relative w-full justify-start overflow-x-auto">
          <TabsTrigger value="permissions">{t('admin.roles.tab.permissions')}</TabsTrigger>
          <TabsTrigger value="resources">{t('admin.roles.tab.resources')}</TabsTrigger>
          <TabsTrigger value="fields">{t('admin.roles.tab.fields')}</TabsTrigger>
          <TabsTrigger value="users">{t('admin.roles.tab.users')}</TabsTrigger>
          <TabsTrigger value="history">{t('admin.roles.tab.history')}</TabsTrigger>
        </TabsList>
        <TabsContent value="permissions" className="flex flex-col gap-4 pt-4">
          <div className="flex max-w-md flex-col gap-1.5">
            <label htmlFor={searchId} className="text-sm font-medium">
              {t('admin.roles.search')}
            </label>
            <Input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {modules.length ? (
            <PermissionMatrix
              modules={modules}
              state={state}
              onChange={setState}
              readOnly={readOnly}
              invalidLimits={invalidLimits}
              fieldEntities={catalog.fieldEntities}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('admin.roles.noMatch')}</p>
          )}
        </TabsContent>
        <TabsContent value="resources" className="pt-4">
          <ResourcesPanel modules={modules} state={state} onChange={setState} readOnly={readOnly} />
        </TabsContent>
        <TabsContent value="fields" className="pt-4">
          <FieldAccessGrid
            roleId={role.id}
            catalog={catalog}
            saved={role.fieldAccess}
            readOnly={readOnly}
          />
        </TabsContent>
        <TabsContent value="users" className="pt-4">
          {role.holders.length ? (
            <Table aria-label={t('admin.roles.tab.users')}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.users.col.name')}</TableHead>
                  <TableHead scope="col">{t('admin.user.where')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {role.holders.map((h) => (
                  <TableRow key={`${h.userId}:${h.companyId ?? 'all'}`}>
                    <TableCell>
                      <Link
                        href={`/admin/users/${h.userId}`}
                        className="rounded-control text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {h.fullName}
                      </Link>
                      <span className="ms-2 text-xs text-muted-foreground">{h.username}</span>
                    </TableCell>
                    <TableCell>{h.companyName ?? t('admin.user.allCompanies')}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">{t('admin.roles.noHolders')}</p>
          )}
        </TabsContent>
        <TabsContent value="history" className="pt-4">
          <QueryState
            isPending={history.isPending}
            error={history.error}
            onRetry={() => void history.refetch()}
          >
            <HistoryList items={history.data?.items ?? []} />
          </QueryState>
        </TabsContent>
      </Tabs>
      {tab === 'fields' ? null : (
        <SaveBar
          dirty={changes > 0}
          message={t('admin.unsaved', { count: changes })}
          saveLabel={t('admin.save')}
          savingLabel={t('admin.saving')}
          discardLabel={t('admin.discard')}
          regionLabel={t('admin.unsavedRegion')}
          saving={save.isPending}
          onSave={submit}
          onDiscard={() => setState(saved)}
        />
      )}
    </>
  );
}
