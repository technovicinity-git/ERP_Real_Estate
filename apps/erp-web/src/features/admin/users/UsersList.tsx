'use client';
// Users (core-admin "Users", wireframe core-access-control.md §2.1): search, status filter,
// pages. Rows and columns are what the signed-in admin may see — the API applies their
// `core.user.read` scope and field access (hidden columns disappear, masked values stay masked).
import { useAdminUsers, useCan } from '@nexus/api-client';
import type { AdminUserRow } from '@nexus/contracts';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  EmptyState,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import Link from 'next/link';
import { useEffect, useId, useState } from 'react';

import { useCurrentCompany } from '../../shell/use-shell-data';
import { QueryState, useLabel } from '../common';
import { CreateUserDialog } from './CreateUserDialog';
import { UserStatusBadge } from './UserStatusBadge';

const PAGE_SIZE = 25;
type StatusFilter = 'all' | 'active' | 'inactive' | 'locked';

export function UsersList() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const { company } = useCurrentCompany();
  const canCreate = useCan('core.user.create');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const searchId = useId();

  // Search as you type, without a request per key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const users = useAdminUsers(company?.id ?? null, {
    page,
    pageSize: PAGE_SIZE,
    ...(q ? { q } : {}),
    ...(status !== 'all' ? { status } : {}),
  });
  const fields = users.data?.fields ?? {};
  const shows = (field: string) => (fields[field] ?? 'hidden') !== 'hidden';
  const total = users.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = q !== '' || status !== 'all';

  const name = (u: AdminUserRow) => u.fullName ?? u.username ?? t('admin.users.unnamed');

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.users.title')}
        description={t('admin.users.description')}
        primaryAction={
          canCreate ? (
            <Button type="button" onClick={() => setCreating(true)}>
              {t('admin.users.new')}
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-56 flex-1 flex-col gap-1.5">
          <label htmlFor={searchId} className="text-sm font-medium">
            {t('admin.users.search')}
          </label>
          <Input
            id={searchId}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('admin.users.searchPlaceholder')}
          />
        </div>
        <div className="flex w-44 flex-col gap-1.5">
          <span className="text-sm font-medium" id={`${searchId}-status`}>
            {t('admin.users.status')}
          </span>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as StatusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger aria-labelledby={`${searchId}-status`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('admin.users.statusAll')}</SelectItem>
              <SelectItem value="active">{t('admin.users.statusActive')}</SelectItem>
              <SelectItem value="inactive">{t('admin.users.statusInactive')}</SelectItem>
              <SelectItem value="locked">{t('admin.users.statusLocked')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <QueryState
        isPending={users.isPending}
        error={users.error}
        onRetry={() => void users.refetch()}
      >
        {users.data && users.data.data.length === 0 ? (
          <EmptyState
            headingLevel={2}
            title={filtered ? t('admin.users.noResults') : t('admin.users.empty')}
            description={
              filtered ? t('admin.users.noResultsDescription') : t('admin.users.emptyDescription')
            }
            action={
              filtered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch('');
                    setStatus('all');
                  }}
                >
                  {t('admin.users.clearFilters')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="rounded-card border bg-surface">
            <Table aria-label={t('admin.users.title')} aria-busy={users.isFetching}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('admin.users.col.name')}</TableHead>
                  {shows('username') ? (
                    <TableHead scope="col">{t('admin.users.col.username')}</TableHead>
                  ) : null}
                  {shows('email') ? (
                    <TableHead scope="col">{t('admin.users.col.email')}</TableHead>
                  ) : null}
                  {shows('phone') ? (
                    <TableHead scope="col">{t('admin.users.col.phone')}</TableHead>
                  ) : null}
                  {shows('status') ? (
                    <TableHead scope="col">{t('admin.users.col.status')}</TableHead>
                  ) : null}
                  <TableHead scope="col">{t('admin.users.col.roles')}</TableHead>
                  {shows('last_login_at') ? (
                    <TableHead scope="col">{t('admin.users.col.lastLogin')}</TableHead>
                  ) : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.data?.data.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">
                      <Link
                        href={`/admin/users/${u.id}`}
                        className="rounded-control text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {name(u)}
                      </Link>
                    </TableCell>
                    {shows('username') ? <TableCell>{u.username}</TableCell> : null}
                    {shows('email') ? (
                      <TableCell className="break-all">{u.email ?? '—'}</TableCell>
                    ) : null}
                    {shows('phone') ? <TableCell>{u.phone ?? '—'}</TableCell> : null}
                    {shows('status') ? (
                      <TableCell>
                        <UserStatusBadge status={u.status} locked={u.locked} />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {u.roles.length
                          ? u.roles.map((r) => (
                              <StatusBadge key={r.key} tone="neutral" dot={false}>
                                {label(r.name)}
                              </StatusBadge>
                            ))
                          : '—'}
                      </div>
                    </TableCell>
                    {shows('last_login_at') ? (
                      <TableCell>
                        {u.lastLoginAt ? (
                          <DateText value={u.lastLoginAt} locale={locale} mode="relative" />
                        ) : (
                          t('admin.users.never')
                        )}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <nav
              aria-label={t('admin.users.pagination')}
              className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-sm"
            >
              <span>
                {t('admin.users.pageOf', {
                  page: formatNumber(page, { locale }),
                  pages: formatNumber(pages, { locale }),
                  total: formatNumber(total, { locale }),
                })}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {t('admin.users.previous')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('admin.users.next')}
                </Button>
              </div>
            </nav>
          </div>
        )}
      </QueryState>
      <CreateUserDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
