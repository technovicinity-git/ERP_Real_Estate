'use client';
// Data assignments (09 §2.5, wireframe §2.3, P1-04c): which projects, warehouses and
// departments a user belongs to — what the `project` scope (and later warehouse/department
// filters) reach. Each kind comes from its module; without it the kind can't be assigned yet.
import {
  useAssignmentKinds,
  useAssignmentTargets,
  useCan,
  useDataAssignments,
  useSetDataAssignments,
} from '@nexus/api-client';
import type { AdminUserDetail, DataAssignmentKind } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { ErrorAlert, QueryState } from '../common';

const KIND_KEYS: Record<DataAssignmentKind, MessageKey> = {
  project: 'admin.assign.kind.project',
  warehouse: 'admin.assign.kind.warehouse',
  department: 'admin.assign.kind.department',
};

export function UserAssignmentsTab({ user }: { user: AdminUserDetail }) {
  const { t } = useI18n();
  const kinds = useAssignmentKinds();
  const current = useDataAssignments(user.id);
  return (
    <QueryState
      isPending={kinds.isPending || current.isPending}
      error={kinds.error ?? current.error}
      onRetry={() => {
        void kinds.refetch();
        void current.refetch();
      }}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t('admin.assign.description')}</p>
        {kinds.data?.items.map((k) => (
          <KindCard
            key={k.kind}
            userId={user.id}
            kind={k.kind}
            available={k.available}
            items={(current.data?.items ?? []).filter((a) => a.kind === k.kind)}
          />
        ))}
      </div>
    </QueryState>
  );
}

function KindCard({
  userId,
  kind,
  available,
  items,
}: {
  userId: string;
  kind: DataAssignmentKind;
  available: boolean;
  items: { refId: string; target: { id: string; code: string | null; name: string } | null }[];
}) {
  const { t } = useI18n();
  const canAssign = useCan('core.role.assign');
  const save = useSetDataAssignments(userId);
  const [q, setQ] = useState('');
  const searchId = useId();
  const targets = useAssignmentTargets(kind, q, available && canAssign);
  const ids = items.map((i) => i.refId);
  const set = (refIds: string[]) =>
    save.mutate({ kind, refIds }, { onSuccess: () => toast.success(t('admin.saved')) });
  const name = t(KIND_KEYS[kind]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{name}</h2>
        </CardTitle>
        {!available ? <CardDescription>{t('admin.assign.unavailable')}</CardDescription> : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorAlert error={save.error} />
        {items.length ? (
          <ul
            className="flex flex-col divide-y text-sm"
            aria-label={t('admin.assign.current', { kind: name })}
          >
            {items.map((i) => (
              <li key={i.refId} className="flex items-center justify-between gap-2 py-1.5">
                <span>
                  {i.target ? (
                    <>
                      {i.target.name}
                      {i.target.code ? (
                        <span className="ms-2 font-mono text-xs text-muted-foreground">
                          {i.target.code}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-muted-foreground">
                      {t('admin.assign.missing')}{' '}
                      <span className="font-mono text-xs">{i.refId}</span>
                    </span>
                  )}
                </span>
                {canAssign ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={save.isPending}
                    aria-label={t('admin.assign.removeNamed', { name: i.target?.name ?? i.refId })}
                    onClick={() => set(ids.filter((x) => x !== i.refId))}
                  >
                    {t('admin.restrict.remove')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('admin.assign.none')}</p>
        )}
        {available && canAssign ? (
          <div className="flex flex-col gap-2">
            <label htmlFor={searchId} className="text-sm font-medium">
              {t('admin.assign.search', { kind: name })}
            </label>
            <Input id={searchId} type="search" value={q} onChange={(e) => setQ(e.target.value)} />
            <ul className="flex flex-col divide-y text-sm">
              {(targets.data?.items ?? [])
                .filter((x) => !ids.includes(x.id))
                .map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>
                      {x.name}
                      {x.code ? (
                        <span className="ms-2 font-mono text-xs text-muted-foreground">
                          {x.code}
                        </span>
                      ) : null}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={save.isPending}
                      aria-label={t('admin.assign.addNamed', { name: x.name })}
                      onClick={() => set([...ids, x.id])}
                    >
                      {t('admin.assign.add')}
                    </Button>
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
