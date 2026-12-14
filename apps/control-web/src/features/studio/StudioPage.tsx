'use client';
// Studio for one instance (docs/04 §3, P3-07..P3-13): entities and fields, forms, views,
// workflows, automations, number series, print templates, reports, dashboards, menus, role
// templates, translations, settings, diff & publish, the modules the license allows, starter
// templates and copying from another instance. Sections are in the URL (`?section=&item=`).
// Works on the draft; nothing reaches the client until a package is published and installed.
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Breadcrumbs,
  Button,
  Input,
  PageHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useId, useState } from 'react';

import { useVendorPermissions } from '../auth/hooks';
import { ErrorAlert, QueryBlock } from '../console/common';
import { useCatalog, useInstances } from '../console/hooks';
import { AutomationBuilder } from './AutomationBuilder';
import { DashboardEditor } from './DashboardEditor';
import { EntitiesPanel } from './EntitiesPanel';
import { FormDesigner } from './form/FormDesigner';
import {
  useApplyTemplate,
  useCopyConfig,
  useSaveDraft,
  useSaveTemplate,
  useStudio,
  useTemplates,
} from './hooks';
import { MenuEditor } from './MenuEditor';
import { NumberSeriesEditor } from './NumberSeriesEditor';
import type { Op } from './ops';
import { PrintEditor } from './print/PrintEditor';
import { IssueList, PublishPanel } from './PublishPanel';
import { ReportBuilder } from './ReportBuilder';
import { RoleEditor } from './RoleEditor';
import { SettingsEditor } from './SettingsEditor';
import { TranslationsEditor } from './TranslationsEditor';
import { ViewDesigner } from './ViewDesigner';
import { WorkflowDesigner } from './workflow/WorkflowDesigner';

/** Studio sections (04 §3.1) and the permission key that edits each. */
export const STUDIO_SECTIONS = [
  { id: 'entities', edit: 'studio.form.edit' },
  { id: 'forms', edit: 'studio.form.edit' },
  { id: 'views', edit: 'studio.form.edit' },
  { id: 'workflows', edit: 'studio.workflow.edit' },
  { id: 'automations', edit: 'studio.workflow.edit' },
  { id: 'numbering', edit: 'studio.form.edit' },
  { id: 'print', edit: 'studio.print.edit' },
  { id: 'reports', edit: 'studio.report.edit' },
  { id: 'dashboards', edit: 'studio.report.edit' },
  { id: 'menus', edit: 'studio.form.edit' },
  { id: 'roles', edit: 'studio.form.edit' },
  { id: 'translations', edit: 'studio.form.edit' },
  { id: 'settings', edit: 'studio.form.edit' },
  { id: 'publish', edit: 'studio.package.publish' },
  { id: 'modules', edit: null },
  { id: 'reuse', edit: 'studio.form.edit' },
] as const;
export type StudioSection = (typeof STUDIO_SECTIONS)[number]['id'];

export function StudioPage({ instanceId }: { instanceId: string }) {
  const { t } = useI18n();
  const studio = useStudio(instanceId);
  const save = useSaveDraft(instanceId);
  const can = useVendorPermissions();
  const canEdit = can.has('studio.form.edit');
  const advanced = can.has('studio.advanced.view');
  const ctx = studio.data;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const sectionParam = params.get('section');
  const section: StudioSection = STUDIO_SECTIONS.some((x) => x.id === sectionParam)
    ? (sectionParam as StudioSection)
    : 'entities';
  const item = params.get('item');
  const go = (next: StudioSection, nextItem: string | null = null) => {
    const q = new URLSearchParams();
    if (next !== 'entities') q.set('section', next);
    if (nextItem) q.set('item', nextItem);
    const qs = q.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const persist = (operations: Op[]) => {
    if (!ctx) return;
    save.mutate(
      { version: ctx.draft.version, operations },
      { onSuccess: () => toast.success(t('cp.studio.draftSaved')) },
    );
  };
  const designer = (id: StudioSection) => {
    if (!ctx) return null;
    const def = STUDIO_SECTIONS.find((x) => x.id === id)!;
    const props = {
      ctx,
      ops: ctx.draft.operations as Op[],
      canEdit: def.edit ? can.has(def.edit) : false,
      advanced,
      saving: save.isPending,
      onSave: persist,
      item,
      onItem: (key: string | null) => go(id, key),
    };
    switch (id) {
      case 'forms':
        return <FormDesigner {...props} />;
      case 'views':
        return <ViewDesigner {...props} />;
      case 'workflows':
        return <WorkflowDesigner {...props} />;
      case 'automations':
        return <AutomationBuilder {...props} />;
      case 'numbering':
        return <NumberSeriesEditor {...props} />;
      case 'print':
        return <PrintEditor {...props} instanceId={instanceId} />;
      case 'reports':
        return <ReportBuilder {...props} instanceId={instanceId} />;
      case 'dashboards':
        return <DashboardEditor {...props} />;
      case 'menus':
        return <MenuEditor {...props} />;
      case 'roles':
        return <RoleEditor {...props} />;
      case 'translations':
        return <TranslationsEditor {...props} />;
      case 'settings':
        return <SettingsEditor {...props} />;
      default:
        return null;
    }
  };
  return (
    <div className="mx-auto flex max-w-[110rem] flex-col gap-4">
      <QueryBlock
        isPending={studio.isPending}
        error={studio.error}
        onRetry={() => void studio.refetch()}
        rows={6}
      >
        {ctx ? (
          <>
            <PageHeader
              breadcrumbs={
                <Breadcrumbs
                  label={t('cp.breadcrumbs')}
                  items={[
                    { label: t('cp.clients.title'), href: '/clients' },
                    { label: ctx.client.name, href: `/clients/${ctx.client.id}` },
                    { label: ctx.instance.name, href: `/instances/${instanceId}` },
                    { label: t('cp.studio.title') },
                  ]}
                />
              }
              title={t('cp.studio.titleFor', { name: ctx.instance.name })}
              description={t('cp.studio.description')}
              status={
                <Badge variant="secondary">
                  {ctx.published
                    ? t('cp.studio.publishedVersion', { version: ctx.published.version })
                    : t('cp.studio.neverPublished')}
                </Badge>
              }
              meta={
                <span className="text-sm text-muted-foreground" aria-live="polite">
                  {save.isPending
                    ? t('cp.saving')
                    : t('cp.studio.draftOps', { count: ctx.draft.operations.length })}{' '}
                  · {t('cp.studio.runtime', { version: ctx.runtimeVersion })}
                </span>
              }
            />
            <ErrorAlert error={save.error} />
            <Tabs
              value={section}
              onValueChange={(v) => go(v as StudioSection)}
              orientation="vertical"
              className="grid gap-4 lg:grid-cols-[12rem_minmax(0,1fr)]"
            >
              <TabsList
                aria-label={t('cp.studio.sectionsLabel')}
                className="flex h-auto flex-row flex-wrap items-stretch justify-start gap-1 lg:flex-col"
              >
                {STUDIO_SECTIONS.map((x) => (
                  <TabsTrigger key={x.id} value={x.id} className="justify-start">
                    {t(`cp.studio.tabs.${x.id}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
              <TabsContent value="entities" className="flex min-w-0 flex-col gap-4">
                {ctx.issues.length ? <IssueList ctx={ctx} /> : null}
                <EntitiesPanel
                  ctx={ctx}
                  canEdit={canEdit}
                  onSave={persist}
                  saving={save.isPending}
                />
              </TabsContent>
              {STUDIO_SECTIONS.filter(
                (x) => !['entities', 'publish', 'modules', 'reuse'].includes(x.id),
              ).map((x) => (
                <TabsContent key={x.id} value={x.id} className="min-w-0">
                  {section === x.id ? designer(x.id) : null}
                </TabsContent>
              ))}
              <TabsContent value="publish" className="min-w-0">
                <PublishPanel
                  ctx={ctx}
                  instanceId={instanceId}
                  canPublish={can.has('studio.package.publish')}
                />
              </TabsContent>
              <TabsContent value="modules" className="min-w-0">
                <ModulesPanel
                  selection={ctx.selection}
                  source={ctx.selectionSource}
                  clientId={ctx.client.id}
                />
              </TabsContent>
              <TabsContent value="reuse" className="min-w-0">
                <ReusePanel
                  instanceId={instanceId}
                  clientId={ctx.client.id}
                  version={ctx.draft.version}
                  canEdit={canEdit}
                />
              </TabsContent>
            </Tabs>
          </>
        ) : null}
      </QueryBlock>
    </div>
  );
}

function ModulesPanel({
  selection,
  source,
  clientId,
}: {
  selection: { modules: string[]; features: string[] };
  source: 'license' | 'subscription';
  clientId: string;
}) {
  const { t, locale } = useI18n();
  const catalog = useCatalog();
  const name = (key: string) => {
    const walk = (
      nodes: { key: string; label: { en: string; bn?: string | undefined }; children: unknown[] }[],
    ): string | null => {
      for (const n of nodes) {
        if (n.key === key) return resolveText(n.label, locale);
        const hit = walk(n.children as typeof nodes);
        if (hit) return hit;
      }
      return null;
    };
    return (catalog.data && walk(catalog.data.tree)) ?? key;
  };
  return (
    <section className="flex flex-col gap-3" aria-labelledby="modules-heading">
      <h2 id="modules-heading" className="text-base font-semibold">
        {t('cp.studio.modulesTitle')}
      </h2>
      <p className="text-sm text-muted-foreground">
        {source === 'license' ? t('cp.studio.fromLicense') : t('cp.studio.fromSubscription')}
      </p>
      <ul className="flex flex-wrap gap-2" aria-label={t('cp.subscriptions.modules')}>
        {selection.modules.map((m) => (
          <li key={m}>
            <Badge>{name(m)}</Badge>
          </li>
        ))}
        {selection.features.map((f) => (
          <li key={f}>
            <Badge variant="secondary">{name(f)}</Badge>
          </li>
        ))}
      </ul>
      <div>
        <Button asChild variant="outline" size="sm">
          <Link href={`/clients/${clientId}`}>{t('cp.studio.changeModules')}</Link>
        </Button>
      </div>
    </section>
  );
}

function ReusePanel({
  instanceId,
  clientId,
  version,
  canEdit,
}: {
  instanceId: string;
  clientId: string;
  version: number;
  canEdit: boolean;
}) {
  const { t, locale } = useI18n();
  const templates = useTemplates();
  const instances = useInstances(clientId);
  const apply = useApplyTemplate(instanceId);
  const copy = useCopyConfig(instanceId);
  const saveTpl = useSaveTemplate();
  const [tplKey, setTplKey] = useState('');
  const [from, setFrom] = useState('');
  const [source, setSource] = useState<'draft' | 'published'>('published');
  const [newKey, setNewKey] = useState('');
  const [newName, setNewName] = useState('');
  const ids = { tpl: useId(), from: useId(), src: useId(), key: useId(), name: useId() };
  const others = (instances.data ?? []).filter((i) => i.id !== instanceId);
  const tplName = (tp: { name: string; nameBn: string | null }) =>
    locale === 'bn' && tp.nameBn ? tp.nameBn : tp.name;
  const chosen = (templates.data ?? []).find((tp) => tp.key === tplKey);
  const chosenText = chosen
    ? locale === 'bn' && chosen.descriptionBn
      ? chosen.descriptionBn
      : chosen.description
    : null;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section
        className="flex flex-col gap-3 rounded-card border p-4"
        aria-labelledby="tpl-heading"
      >
        <h2 id="tpl-heading" className="text-base font-semibold">
          {t('cp.studio.templates')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('cp.studio.templatesHint')}</p>
        <ErrorAlert error={apply.error ?? saveTpl.error} />
        <label htmlFor={ids.tpl} className="text-sm font-medium">
          {t('cp.studio.template')}
        </label>
        <Select value={tplKey} onValueChange={setTplKey}>
          <SelectTrigger id={ids.tpl}>
            <SelectValue
              placeholder={templates.data?.length ? t('form.select') : t('cp.studio.noTemplates')}
            />
          </SelectTrigger>
          <SelectContent>
            {(templates.data ?? []).map((tp) => (
              <SelectItem key={tp.key} value={tp.key}>
                {tplName(tp)}
                {tp.builtIn ? ` · ${t('cp.studio.builtIn')}` : ''} ·{' '}
                {t('cp.studio.opsCount', { count: tp.operations })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {chosenText ? <p className="text-sm text-muted-foreground">{chosenText}</p> : null}
        {canEdit ? (
          <div>
            <Button
              size="sm"
              disabled={!tplKey || apply.isPending}
              onClick={() =>
                apply.mutate(
                  { key: tplKey, version },
                  { onSuccess: () => toast.success(t('cp.studio.templateApplied')) },
                )
              }
            >
              {t('cp.studio.applyTemplate')}
            </Button>
          </div>
        ) : null}
        {canEdit ? (
          <div className="flex flex-col gap-2 border-t pt-3">
            <p className="text-sm font-medium">{t('cp.studio.saveAsTemplate')}</p>
            <label htmlFor={ids.key} className="text-sm">
              {t('cp.studio.key')}
            </label>
            <Input
              id={ids.key}
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              className="font-mono"
            />
            <label htmlFor={ids.name} className="text-sm">
              {t('cp.clients.name')}
            </label>
            <Input id={ids.name} value={newName} onChange={(e) => setNewName(e.target.value)} />
            <div>
              <Button
                size="sm"
                variant="outline"
                disabled={!newKey || !newName || saveTpl.isPending}
                onClick={() =>
                  saveTpl.mutate(
                    { key: newKey.trim(), name: newName.trim(), fromInstanceId: instanceId },
                    {
                      onSuccess: () => {
                        toast.success(t('cp.saved'));
                        setNewKey('');
                        setNewName('');
                      },
                    },
                  )
                }
              >
                {t('cp.save')}
              </Button>
            </div>
          </div>
        ) : null}
      </section>
      <section
        className="flex flex-col gap-3 rounded-card border p-4"
        aria-labelledby="copy-heading"
      >
        <h2 id="copy-heading" className="text-base font-semibold">
          {t('cp.studio.copyTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('cp.studio.copyHint')}</p>
        <ErrorAlert error={copy.error} />
        <label htmlFor={ids.from} className="text-sm font-medium">
          {t('cp.studio.copyFrom')}
        </label>
        <Select value={from} onValueChange={setFrom}>
          <SelectTrigger id={ids.from}>
            <SelectValue
              placeholder={others.length ? t('form.select') : t('cp.studio.noOtherInstances')}
            />
          </SelectTrigger>
          <SelectContent>
            {others.map((i) => (
              <SelectItem key={i.id} value={i.id}>
                {i.name} · {t(`cp.instances.env.${i.env}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label htmlFor={ids.src} className="text-sm font-medium">
          {t('cp.studio.copyWhat')}
        </label>
        <Select value={source} onValueChange={(v) => setSource(v as 'draft' | 'published')}>
          <SelectTrigger id={ids.src}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="published">{t('cp.studio.copyPublished')}</SelectItem>
            <SelectItem value="draft">{t('cp.studio.copyDraft')}</SelectItem>
          </SelectContent>
        </Select>
        {canEdit ? (
          <div>
            <Button
              size="sm"
              disabled={!from || copy.isPending}
              onClick={() =>
                copy.mutate(
                  { fromInstanceId: from, source, version },
                  { onSuccess: () => toast.success(t('cp.studio.copied')) },
                )
              }
            >
              {t('cp.studio.copy')}
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">{t('cp.studio.copyReplaces')}</p>
          </div>
        ) : null}
      </section>
    </div>
  );
}
