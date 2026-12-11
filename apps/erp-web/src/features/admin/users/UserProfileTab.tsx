'use client';
// Profile: name, e-mail, phone (as far as field access lets the admin see and edit them, 09 §2.4),
// and account actions — activate/deactivate, unlock, sign out everywhere.
import { useCan, useRevokeUserSessions, useUnlockUser, useUpdateUser } from '@nexus/api-client';
import type { AdminUserDetail } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  DateText,
  Input,
  SaveBar,
  toast,
} from '@nexus/ui';
import { useMemo, useState } from 'react';
import { z } from 'zod';

import { Field, useZodForm } from '../../../lib/form';
import { ErrorAlert } from '../common';

/**
 * Rules for the fields this admin may edit; others are shown as they come (possibly masked,
 * `*****test`) and never validated or sent.
 */
function profileSchema(editable: (field: string) => boolean) {
  const free = z.string();
  return z.object({
    fullName: editable('full_name')
      ? z.string().trim().min(1, 'form.required').max(200, 'form.invalid')
      : free,
    email: editable('email')
      ? z.union([
          z.literal(''),
          z.string().trim().toLowerCase().pipe(z.email('auth.forgot.emailInvalid')),
        ])
      : free,
    phone: editable('phone') ? z.string().trim().max(32, 'form.invalid') : free,
  });
}

export function UserProfileTab({ user }: { user: AdminUserDetail }) {
  const { t, locale } = useI18n();
  const canUpdate = useCan('core.user.update');
  const update = useUpdateUser(user.id);
  const unlock = useUnlockUser(user.id);
  const revoke = useRevokeUserSessions(user.id);
  const [confirm, setConfirm] = useState<'deactivate' | 'activate' | 'revoke' | null>(null);

  const level = (field: string) => user.fields[field] ?? 'hidden';
  const editable = (field: string) => canUpdate && level(field) === 'edit';
  const schema = useMemo(
    () => profileSchema((f) => canUpdate && (user.fields[f] ?? 'hidden') === 'edit'),
    [canUpdate, user.fields],
  );
  const saved = { fullName: user.fullName ?? '', email: user.email ?? '', phone: user.phone ?? '' };
  const form = useZodForm(schema, { defaultValues: saved });
  const { dirtyFields, isDirty } = form.formState;
  const changes = Object.keys(dirtyFields).length;

  const save = form.handleSubmit((v) => {
    update.mutate(
      {
        ...(dirtyFields.fullName ? { fullName: v.fullName } : {}),
        ...(dirtyFields.email ? { email: v.email || null } : {}),
        ...(dirtyFields.phone ? { phone: v.phone || null } : {}),
      },
      {
        onSuccess: () => {
          form.reset(v); // the saved values are the new baseline
          toast.success(t('admin.saved'));
        },
      },
    );
  });

  const field = (name: 'fullName' | 'email' | 'phone', snake: string, label: string) =>
    level(snake) === 'hidden' ? null : (
      <Field form={form} name={name} label={label}>
        {(props) => <Input {...props} readOnly={!editable(snake)} />}
      </Field>
    );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{t('admin.user.profile')}</h2>
          </CardTitle>
          {!canUpdate ? <CardDescription>{t('admin.readOnly')}</CardDescription> : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <ErrorAlert error={update.error} />
          <div className="grid gap-4 sm:grid-cols-2">
            {field('fullName', 'full_name', t('admin.users.col.name'))}
            {field('email', 'email', t('admin.users.col.email'))}
            {field('phone', 'phone', t('admin.users.col.phone'))}
          </div>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t('admin.user.created')}</dt>
              <dd>
                <DateText value={user.createdAt} locale={locale} mode="datetime" />
              </dd>
            </div>
            {user.lastLoginAt !== undefined ? (
              <div>
                <dt className="text-muted-foreground">{t('admin.users.col.lastLogin')}</dt>
                <dd>
                  {user.lastLoginAt ? (
                    <DateText value={user.lastLoginAt} locale={locale} mode="datetime" />
                  ) : (
                    t('admin.users.never')
                  )}
                </dd>
              </div>
            ) : null}
            {user.mfaEnabled !== undefined ? (
              <div>
                <dt className="text-muted-foreground">{t('security.mfa.title')}</dt>
                <dd>{user.mfaEnabled ? t('security.mfa.on') : t('security.mfa.off')}</dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      {canUpdate ? (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>{t('admin.user.account')}</h2>
            </CardTitle>
            <CardDescription>{t('admin.user.accountDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <ErrorAlert error={unlock.error ?? revoke.error} />
            {user.isSelf ? (
              <p className="text-sm text-muted-foreground">{t('admin.user.selfNote')}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {user.status === 'inactive' ? (
                <Button variant="outline" onClick={() => setConfirm('activate')}>
                  {t('admin.user.activate')}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={user.isSelf}
                  onClick={() => setConfirm('deactivate')}
                >
                  {t('admin.user.deactivate')}
                </Button>
              )}
              {user.locked ? (
                <Button
                  variant="outline"
                  disabled={unlock.isPending}
                  onClick={() =>
                    unlock.mutate(undefined, {
                      onSuccess: () => toast.success(t('admin.user.unlocked')),
                    })
                  }
                >
                  {t('admin.user.unlock')}
                </Button>
              ) : null}
              <Button variant="outline" onClick={() => setConfirm('revoke')}>
                {t('admin.user.revokeSessions')}
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <SaveBar
        dirty={isDirty}
        message={t('admin.unsaved', { count: changes })}
        saveLabel={t('admin.save')}
        savingLabel={t('admin.saving')}
        discardLabel={t('admin.discard')}
        regionLabel={t('admin.unsavedRegion')}
        saving={update.isPending}
        onSave={() => void save()}
        onDiscard={() => form.reset(saved)}
      />

      <ConfirmDialog
        open={confirm === 'deactivate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="danger"
        title={t('admin.user.deactivateTitle')}
        description={t('admin.user.deactivateDescription')}
        confirmLabel={t('admin.user.deactivate')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          update.mutateAsync({ status: 'inactive' }).then(() => {
            toast.success(t('admin.user.deactivated'));
          })
        }
      />
      <ConfirmDialog
        open={confirm === 'activate'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('admin.user.activateTitle')}
        description={t('admin.user.activateDescription')}
        confirmLabel={t('admin.user.activate')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          update.mutateAsync({ status: 'active' }).then(() => {
            toast.success(t('admin.user.activated'));
          })
        }
      />
      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="danger"
        title={t('admin.user.revokeTitle')}
        description={t('admin.user.revokeDescription')}
        confirmLabel={t('admin.user.revokeSessions')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          revoke.mutateAsync().then(() => {
            toast.success(t('admin.user.revoked'));
          })
        }
      />
    </div>
  );
}
