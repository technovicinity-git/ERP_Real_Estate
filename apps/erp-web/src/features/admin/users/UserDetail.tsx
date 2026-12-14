'use client';
// One user (wireframe core-access-control.md §2.3): profile, companies (and branches), roles,
// overrides, data assignments, delegation, effective permissions and history as tabs; "View
// as this user" in the header (P1-04c). Tabs the admin can't use are not shown.
import { useAdminUser, usePermissions } from '@nexus/api-client';
import { useI18n } from '@nexus/i18n/react';
import { Breadcrumbs, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../common';
import { EffectiveTab } from './EffectiveTab';
import { UserAssignmentsTab } from './UserAssignmentsTab';
import { UserCompaniesTab } from './UserCompaniesTab';
import { UserDelegationsTab } from './UserDelegationsTab';
import { UserHistoryTab } from './UserHistoryTab';
import { UserOverridesTab } from './UserOverridesTab';
import { UserProfileTab } from './UserProfileTab';
import { UserRolesTab } from './UserRolesTab';
import { UserStatusBadge } from './UserStatusBadge';
import { ViewAsButton } from './ViewAsButton';

type Tab =
  | 'profile'
  | 'companies'
  | 'roles'
  | 'overrides'
  | 'assignments'
  | 'delegation'
  | 'effective'
  | 'history';

export function UserDetail({ id }: { id: string }) {
  const { t } = useI18n();
  const { has } = usePermissions();
  const user = useAdminUser(id);
  const [tab, setTab] = useState<Tab>('profile');
  const canRoles = has('core.role.read');

  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: 'profile', label: t('admin.user.tab.profile'), show: true },
    { key: 'companies', label: t('admin.user.tab.companies'), show: true },
    { key: 'roles', label: t('admin.user.tab.roles'), show: canRoles },
    { key: 'overrides', label: t('admin.user.tab.overrides'), show: canRoles },
    { key: 'assignments', label: t('admin.user.tab.assignments'), show: canRoles },
    { key: 'delegation', label: t('admin.user.tab.delegation'), show: canRoles },
    { key: 'effective', label: t('admin.user.tab.effective'), show: canRoles },
    { key: 'history', label: t('admin.user.tab.history'), show: true },
  ];

  const name = user.data?.fullName ?? user.data?.username ?? t('admin.users.unnamed');

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <QueryState isPending={user.isPending} error={user.error} onRetry={() => void user.refetch()}>
        {user.data ? (
          <>
            <PageHeader
              breadcrumbs={
                <Breadcrumbs
                  label={t('admin.breadcrumbs')}
                  items={[{ label: t('admin.users.title'), href: '/admin/users' }, { label: name }]}
                  linkComponent={Link}
                />
              }
              title={name}
              actions={<ViewAsButton user={user.data} />}
              status={<UserStatusBadge status={user.data.status} locked={user.data.locked} />}
              meta={
                <>
                  {user.data.username ? <span>{user.data.username}</span> : null}
                  {user.data.isSelf ? <span>{t('admin.user.thisIsYou')}</span> : null}
                  {user.data.mustChangePassword ? (
                    <span>{t('admin.user.mustChangePassword')}</span>
                  ) : null}
                </>
              }
            />
            <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
              <TabsList className="relative w-full justify-start overflow-x-auto">
                {tabs
                  .filter((x) => x.show)
                  .map((x) => (
                    <TabsTrigger key={x.key} value={x.key}>
                      {x.label}
                    </TabsTrigger>
                  ))}
              </TabsList>
              <TabsContent value="profile" className="pt-4">
                <UserProfileTab user={user.data} />
              </TabsContent>
              <TabsContent value="companies" className="pt-4">
                <UserCompaniesTab user={user.data} />
              </TabsContent>
              {canRoles ? (
                <>
                  <TabsContent value="roles" className="pt-4">
                    <UserRolesTab user={user.data} />
                  </TabsContent>
                  <TabsContent value="overrides" className="pt-4">
                    <UserOverridesTab user={user.data} />
                  </TabsContent>
                  <TabsContent value="assignments" className="pt-4">
                    <UserAssignmentsTab user={user.data} />
                  </TabsContent>
                  <TabsContent value="delegation" className="pt-4">
                    <UserDelegationsTab user={user.data} />
                  </TabsContent>
                  <TabsContent value="effective" className="pt-4">
                    <EffectiveTab user={user.data} />
                  </TabsContent>
                </>
              ) : null}
              <TabsContent value="history" className="pt-4">
                <UserHistoryTab userId={id} />
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </QueryState>
    </div>
  );
}
