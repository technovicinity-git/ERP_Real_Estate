'use client';
// Clients (04 §1, P3-02): search, status filter, paging; "New client" for holders of
// cp.client.write. Rows open the client.
import { CLIENT_STATUSES } from '@nexus/control-contracts';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, SearchIcon } from '@nexus/icons';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { QueryBlock, StatusPill } from '../console/common';
import { useClients } from '../console/hooks';
import { ClientDialog } from './ClientForm';

const ALL = 'all';

export function ClientsPage() {
  const { t, locale } = useI18n();
  const can = useVendorPermissions();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>(ALL);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const list = useClients({ page, q, status: status === ALL ? undefined : status });
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 25));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('cp.clients.title')}
        description={t('cp.clients.description')}
        primaryAction={
          can.has('cp.client.write') ? (
            <Button onClick={() => setCreating(true)}>
              <PlusIcon size={16} />
              {t('cp.clients.new')}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full max-w-sm">
          <SearchIcon
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('cp.clients.search')}
            aria-label={t('cp.clients.search')}
            className="ps-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44" aria-label={t('cp.clients.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('cp.clients.allStatuses')}</SelectItem>
            {CLIENT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`cp.status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <QueryBlock isPending={list.isPending} error={list.error} onRetry={() => void list.refetch()}>
        {list.data && list.data.data.length === 0 ? (
          <EmptyState
            title={q || status !== ALL ? t('cp.clients.noMatch') : t('cp.clients.empty')}
            description={t('cp.clients.emptyHint')}
          />
        ) : (
          <div className="relative overflow-x-auto rounded-card border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t('cp.clients.code')}</TableHead>
                  <TableHead scope="col">{t('cp.clients.name')}</TableHead>
                  <TableHead scope="col">{t('cp.clients.status')}</TableHead>
                  <TableHead scope="col" className="text-end">
                    {t('cp.clients.instances')}
                  </TableHead>
                  <TableHead scope="col">{t('cp.clients.contractEnd')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data?.data.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-mono text-sm">{c.code}</TableCell>
                    <TableCell>
                      <Link
                        href={`/clients/${c.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {c.name}
                      </Link>
                      {c.legalName ? (
                        <div className="text-xs text-muted-foreground">{c.legalName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusPill status={c.status} />
                    </TableCell>
                    <TableCell className="text-end tabular-nums">{c.instanceCount}</TableCell>
                    <TableCell>
                      {c.contractEnd ? <DateText value={c.contractEnd} locale={locale} /> : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {pages > 1 ? (
          <nav aria-label={t('cp.pagination')} className="flex items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              {t('cp.previous')}
            </Button>
            <span className="text-sm">{t('cp.pageOf', { page, pages })}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('cp.next')}
            </Button>
          </nav>
        ) : null}
      </QueryBlock>
      <ClientDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
