'use client';
// Group builder (`gh.GroupBuilder`, P5b-03; group-housing.md §2, §15): placed on the Group
// form. Shows the Group's members with the units each takes on the land (live), the unit holders
// of the land who aren't in a Group yet (add), the Group's total against the land's units, and
// earlier members (read-only history). After a decision the Group is locked: its members change
// through the project roster.
import {
  isApiError,
  useAddGroupMember,
  useCan,
  useGroupPreview,
  useRemoveGroupMember,
} from '@nexus/api-client';
import type { GroupPreview } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  type RegisteredComponentProps,
  Textarea,
  toast,
} from '@nexus/ui';
import { type FormEvent, useState } from 'react';

import { QueryState } from '../admin/common';

type Person = GroupPreview['members'][number] | GroupPreview['candidates'][number];

export function GroupBuilder({ record }: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const groupId = typeof record['id'] === 'string' ? record['id'] : null;
  const preview = useGroupPreview(groupId);
  const add = useAddGroupMember(groupId ?? '');
  const canEdit = useCan('gh.group.update');
  const [removing, setRemoving] = useState<Person | null>(null);

  if (!groupId) return <p className="text-sm text-muted-foreground">{t('gh.group.saveFirst')}</p>;

  const data = preview.data;
  const open = data ? data.group.status === 'forming' || data.group.status === 'assigned' : false;
  const units = (p: Person) => p.units.map((u) => u.code).join(', ');

  return (
    <section aria-labelledby={`${groupId}-builder`} className="flex flex-col gap-3">
      <h3 id={`${groupId}-builder`} className="text-base font-semibold">
        {t('gh.group.builder')}
      </h3>
      <QueryState
        isPending={preview.isPending}
        error={preview.error}
        onRetry={() => void preview.refetch()}
      >
        {data ? (
          <>
            <p className="text-sm" aria-live="polite">
              {t('gh.group.totals', {
                members: String(data.totals.members),
                units: String(data.totals.units),
                sold: String(data.totals.landSold),
                company: String(data.totals.landCompanyUnits),
                land: data.land.name,
              })}
            </p>
            {!open ? (
              <p className="rounded-card bg-muted px-3 py-2 text-sm">{t('gh.group.locked')}</p>
            ) : null}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="flex flex-col gap-2">
                <h4 className="text-sm font-medium">{t('gh.group.members')}</h4>
                {data.members.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('gh.group.noMembers')}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {data.members.map((m) => (
                      <li
                        key={m.memberId}
                        className="flex items-start justify-between gap-2 rounded-card border p-2 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-medium">{m.name}</span>{' '}
                          <span className="text-xs text-muted-foreground">{m.memberNo}</span>
                          <span className="block text-xs text-muted-foreground">
                            {t('gh.group.unitsOf', {
                              count: String(m.units.length),
                              codes: units(m),
                            })}
                          </span>
                        </span>
                        {open && canEdit ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={t('gh.group.removeN', { name: m.name })}
                            onClick={() => setRemoving(m)}
                          >
                            {t('gh.group.remove')}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <h4 className="text-sm font-medium">{t('gh.group.candidates')}</h4>
                {data.candidates.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('gh.group.noCandidates')}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {data.candidates.map((c) => (
                      <li
                        key={c.memberId}
                        className="flex items-start justify-between gap-2 rounded-card border border-dashed p-2 text-sm"
                      >
                        <span className="min-w-0">
                          <span className="font-medium">{c.name}</span>{' '}
                          <span className="text-xs text-muted-foreground">{c.memberNo}</span>
                          <span className="block text-xs text-muted-foreground">
                            {t('gh.group.unitsOf', {
                              count: String(c.units.length),
                              codes: units(c),
                            })}
                          </span>
                        </span>
                        {open && canEdit ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={add.isPending}
                            aria-label={t('gh.group.addN', { name: c.name })}
                            onClick={() =>
                              add.mutate(c.memberId, {
                                onSuccess: () =>
                                  toast.success(t('gh.group.added', { name: c.name })),
                                onError: (e) =>
                                  toast.error(isApiError(e) ? e.message : t('errors.network')),
                              })
                            }
                          >
                            {t('gh.group.add')}
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
            {data.history.length ? (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  {t('gh.group.history', { count: String(data.history.length) })}
                </summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {data.history.map((h) => (
                    <li key={`${h.memberId}-${h.leftOn}`} className="text-muted-foreground">
                      {h.name} ({h.memberNo}) · <DateText value={h.joinedOn} locale={locale} /> –{' '}
                      <DateText value={h.leftOn} locale={locale} />
                      {h.leftReason ? ` · ${h.leftReason}` : ''}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ) : null}
      </QueryState>
      <Dialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
          {removing ? (
            <RemoveMember groupId={groupId} person={removing} onDone={() => setRemoving(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function RemoveMember({
  groupId,
  person,
  onDone,
}: {
  groupId: string;
  person: Person;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const remove = useRemoveGroupMember(groupId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    // The dialog renders in a portal, but React bubbles its submit to the record form around
    // this component: stop it there, or the record would be saved too.
    e.stopPropagation();
    if (reason.trim().length < 3) {
      setError(t('form.required'));
      return;
    }
    remove.mutate(
      { memberId: person.memberId, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t('gh.group.removed', { name: person.name }));
          onDone();
        },
        onError: (err) => toast.error(isApiError(err) ? err.message : t('errors.network')),
      },
    );
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('gh.group.removeTitle', { name: person.name })}</DialogTitle>
        <DialogDescription>{t('gh.group.removeHelp')}</DialogDescription>
      </DialogHeader>
      <FormField label={t('gh.group.reason')} {...(error ? { error } : {})}>
        {(p) => (
          <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        )}
      </FormField>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" variant="destructive" disabled={remove.isPending}>
          {remove.isPending ? t('admin.saving') : t('gh.group.removeSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
