'use client';
// Studio · Workflow designer (docs/04 §3.1 (6), wireframe studio-workflow-designer.md, P3-10):
// states and transitions as a diagram (React Flow) and as accessible tables (the keyboard way
// to edit), transition properties — labels EN/BN, from/to, condition, comment, approval steps
// (approvers by permission / user / field / manager, any/all, condition, SLA, escalation),
// effects and the service hook — and Simulate (available transitions and applicable steps for a
// sample record). Base states/transitions can't be removed and base hooks stay locked.
import { type Action, resolveText, transitionPermission } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import {
  Badge,
  Button,
  Checkbox,
  Input,
  NativeSelect,
  STATUS_TONES,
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
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { ActionsEditor } from '../ActionsEditor';
import { I18nInputs, KEY_RULE, Prop } from '../kit';
import { type DesignerProps, type EditorApi, ObjectDesigner } from '../ObjectDesigner';
import { omit } from '../ops';
import { RuleBuilder, type RuleField } from '../RuleBuilder';
import {
  addState,
  addTransition,
  removeState,
  simulate,
  type Transition,
  updateState,
  updateTransition,
  type Workflow,
} from './model';

const Diagram = dynamic(() => import('./Diagram'), { ssr: false });

type Sel = { kind: 'state' | 'transition'; key: string } | null;

export function WorkflowDesigner(props: DesignerProps) {
  const { t } = useI18n();
  return (
    <ObjectDesigner<Workflow>
      kind="workflow"
      props={props}
      title={t('cp.studio.wf.title')}
      newLabel={t('cp.studio.wf.new')}
      pickHint={t('cp.studio.wf.pickHint')}
      meta={(w) => w.entity}
      needsEntity
      build={({ key, entity }, live) => {
        const e = live.entities.find((x) => x.key === entity)!;
        const stateField =
          e.fields.find((f) => f.key === 'status')?.key ??
          e.fields.find((f) => f.type === 'select')?.key ??
          'status';
        return {
          key,
          entity,
          stateField,
          initial: 'draft',
          states: [
            { key: 'draft', label: { en: 'Draft', bn: 'খসড়া' }, color: 'neutral', editable: true },
            {
              key: 'done',
              label: { en: 'Done', bn: 'সম্পন্ন' },
              color: 'success',
              editable: false,
              final: true,
            },
          ],
          transitions: [
            {
              key: 'complete',
              from: ['draft'],
              to: 'done',
              label: { en: 'Complete', bn: 'সম্পন্ন করুন' },
            },
          ],
        };
      }}
      editor={(api) => (
        <WorkflowEditor
          api={api}
          hooks={props.ctx.codeRefs.hooks}
          permissions={props.ctx.permissions}
        />
      )}
      side={({ value }) => <Simulate wf={value} />}
    />
  );
}

function WorkflowEditor({
  api,
  hooks,
  permissions,
}: {
  api: EditorApi<Workflow>;
  hooks: DesignerProps['ctx']['codeRefs']['hooks'];
  permissions: DesignerProps['ctx']['permissions'];
}) {
  const { t, locale } = useI18n();
  const { value: wf, set, live, canEdit, advanced } = api;
  const [sel, setSel] = useState<Sel>(null);
  const disabled = !canEdit;
  const entity = live.entities.find((e) => e.key === wf.entity);
  const baseWf = api.baseValue;
  const baseStates = new Set(baseWf?.states.map((s) => s.key) ?? []);
  const baseTransitions = new Map(baseWf?.transitions.map((x) => [x.key, x]) ?? []);
  const stateLabel = (k: string) => {
    const s = wf.states.find((x) => x.key === k);
    return s ? resolveText(s.label, locale) : k;
  };
  const ruleFields: RuleField[] = (entity?.fields ?? [])
    .filter((f) => !['table', 'json'].includes(f.type))
    .map((f) => ({ key: f.key, type: f.type, label: f.label, options: f.options }));
  const [newState, setNewState] = useState('');
  const [newT, setNewT] = useState({ from: wf.initial, to: wf.states[1]?.key ?? wf.initial });
  const selectedT =
    sel?.kind === 'transition' ? wf.transitions.find((x) => x.key === sel.key) : undefined;
  const selectedS = sel?.kind === 'state' ? wf.states.find((x) => x.key === sel.key) : undefined;

  return (
    <>
      <div className="grid gap-3 md:grid-cols-3">
        <p className="text-sm">
          <span className="text-muted-foreground">{t('cp.studio.kit.entity')}: </span>
          <span className="font-mono">{wf.entity}</span>
        </p>
        <Prop label={t('cp.studio.wf.stateField')}>
          {(id) => (
            <NativeSelect
              id={id}
              disabled={disabled}
              value={wf.stateField}
              onChange={(e) => set({ ...wf, stateField: e.target.value })}
            >
              {(entity?.fields ?? [])
                .filter((f) => f.type === 'select' || f.type === 'text')
                .map((f) => (
                  <option key={f.key} value={f.key}>
                    {resolveText(f.label, locale)}
                  </option>
                ))}
            </NativeSelect>
          )}
        </Prop>
        <Prop label={t('cp.studio.wf.initialState')}>
          {(id) => (
            <NativeSelect
              id={id}
              disabled={disabled}
              value={wf.initial}
              onChange={(e) => set({ ...wf, initial: e.target.value })}
            >
              {wf.states.map((s) => (
                <option key={s.key} value={s.key}>
                  {resolveText(s.label, locale)}
                </option>
              ))}
            </NativeSelect>
          )}
        </Prop>
      </div>
      <Tabs defaultValue="table">
        <TabsList>
          <TabsTrigger value="table">{t('cp.studio.wf.tableView')}</TabsTrigger>
          <TabsTrigger value="diagram">{t('cp.studio.wf.diagram')}</TabsTrigger>
        </TabsList>
        <TabsContent value="diagram" className="pt-3">
          <Diagram
            wf={wf}
            selected={sel}
            onSelect={setSel}
            editable={canEdit}
            onConnect={(from, to) => set(addTransition(wf, from, to))}
          />
          <p className="mt-1 text-xs text-muted-foreground">{t('cp.studio.wf.diagramHint')}</p>
        </TabsContent>
        <TabsContent value="table" className="flex flex-col gap-4 pt-3">
          {/* -------------------------------------------------------------- states */}
          <section aria-labelledby="wf-states" className="flex flex-col gap-2">
            <h3 id="wf-states" className="text-sm font-semibold">
              {t('cp.studio.wf.states')}
            </h3>
            <div className="relative overflow-x-auto rounded-card border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('cp.studio.kit.key')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.kit.label')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.color')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.editable')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.final')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('cp.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {wf.states.map((s) => (
                    <TableRow key={s.key} aria-selected={selectedS?.key === s.key || undefined}>
                      <TableCell className="font-mono text-xs">
                        {s.key}
                        {s.key === wf.initial ? (
                          <Badge variant="secondary" className="ms-2">
                            {t('cp.studio.wf.initial')}
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1">
                          <Input
                            aria-label={t('cp.studio.wf.labelEnOf', { key: s.key })}
                            disabled={disabled}
                            value={s.label.en}
                            onChange={(e) =>
                              set(
                                updateState(wf, s.key, (x) => ({
                                  ...x,
                                  label: { ...x.label, en: e.target.value },
                                })),
                              )
                            }
                          />
                          <Input
                            aria-label={t('cp.studio.wf.labelBnOf', { key: s.key })}
                            lang="bn"
                            disabled={disabled}
                            value={s.label.bn ?? ''}
                            onChange={(e) =>
                              set(
                                updateState(wf, s.key, (x) => ({
                                  ...x,
                                  label: e.target.value
                                    ? { ...x.label, bn: e.target.value }
                                    : { en: x.label.en },
                                })),
                              )
                            }
                          />
                        </div>
                      </TableCell>
                      <TableCell>
                        <NativeSelect
                          aria-label={t('cp.studio.wf.colorOf', { key: s.key })}
                          disabled={disabled}
                          value={s.color}
                          onChange={(e) =>
                            set(updateState(wf, s.key, (x) => ({ ...x, color: e.target.value })))
                          }
                        >
                          {[...new Set([...STATUS_TONES, s.color])].map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </NativeSelect>
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          aria-label={t('cp.studio.wf.editableOf', { key: s.key })}
                          disabled={disabled}
                          checked={s.editable}
                          onCheckedChange={(c) =>
                            set(updateState(wf, s.key, (x) => ({ ...x, editable: c === true })))
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          aria-label={t('cp.studio.wf.finalOf', { key: s.key })}
                          disabled={disabled}
                          checked={s.final === true}
                          onCheckedChange={(c) =>
                            set(updateState(wf, s.key, (x) => ({ ...x, final: c === true })))
                          }
                        />
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={disabled || baseStates.has(s.key) || s.key === wf.initial}
                          aria-label={t('cp.studio.wf.removeState', { key: s.key })}
                          onClick={() => set(removeState(wf, s.key))}
                        >
                          <TrashIcon aria-hidden className="size-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {canEdit ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!KEY_RULE.test(newState)) return;
                  set(addState(wf, newState, { en: newState.replace(/_/g, ' ') }));
                  setNewState('');
                }}
              >
                <Prop label={t('cp.studio.wf.newStateKey')}>
                  {(id) => (
                    <Input
                      id={id}
                      className="w-48 font-mono"
                      value={newState}
                      onChange={(e) => setNewState(e.target.value.trim())}
                      aria-invalid={newState !== '' && !KEY_RULE.test(newState) ? true : undefined}
                    />
                  )}
                </Prop>
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!KEY_RULE.test(newState)}
                >
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.wf.addState')}
                </Button>
              </form>
            ) : null}
          </section>

          {/* -------------------------------------------------------------- transitions */}
          <section aria-labelledby="wf-transitions" className="flex flex-col gap-2">
            <h3 id="wf-transitions" className="text-sm font-semibold">
              {t('cp.studio.wf.transitions')}
            </h3>
            <div className="relative overflow-x-auto rounded-card border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('cp.studio.kit.label')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.from')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.to')}</TableHead>
                    <TableHead scope="col">{t('cp.studio.wf.approval')}</TableHead>
                    <TableHead scope="col">
                      <span className="sr-only">{t('cp.actions')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {wf.transitions.map((x) => (
                    <TableRow key={x.key} aria-selected={selectedT?.key === x.key || undefined}>
                      <TableCell>
                        {resolveText(x.label, locale)}{' '}
                        <span className="font-mono text-xs text-muted-foreground">{x.key}</span>
                      </TableCell>
                      <TableCell>{x.from.map(stateLabel).join(', ')}</TableCell>
                      <TableCell>{stateLabel(x.to)}</TableCell>
                      <TableCell>
                        {x.approval
                          ? t('cp.studio.wf.stepsN', { n: x.approval.steps.length })
                          : '—'}
                      </TableCell>
                      <TableCell className="text-end">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSel({ kind: 'transition', key: x.key })}
                          >
                            {t('cp.studio.wf.editTransition', {
                              name: resolveText(x.label, locale),
                            })}
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={disabled || baseTransitions.has(x.key)}
                            aria-label={t('cp.studio.wf.removeTransition', {
                              name: resolveText(x.label, locale),
                            })}
                            onClick={() => {
                              set({
                                ...wf,
                                transitions: wf.transitions.filter((y) => y.key !== x.key),
                              });
                              setSel(null);
                            }}
                          >
                            <TrashIcon aria-hidden className="size-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {canEdit ? (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = addTransition(wf, newT.from, newT.to, {
                    en: `To ${stateLabel(newT.to)}`,
                  });
                  set(next);
                  setSel({
                    kind: 'transition',
                    key: next.transitions[next.transitions.length - 1]!.key,
                  });
                }}
              >
                <Prop label={t('cp.studio.wf.newFrom')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      className="w-44"
                      value={newT.from}
                      onChange={(e) => setNewT({ ...newT, from: e.target.value })}
                    >
                      {wf.states
                        .filter((s) => !s.final)
                        .map((s) => (
                          <option key={s.key} value={s.key}>
                            {resolveText(s.label, locale)}
                          </option>
                        ))}
                    </NativeSelect>
                  )}
                </Prop>
                <Prop label={t('cp.studio.wf.newTo')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      className="w-44"
                      value={newT.to}
                      onChange={(e) => setNewT({ ...newT, to: e.target.value })}
                    >
                      {wf.states.map((s) => (
                        <option key={s.key} value={s.key}>
                          {resolveText(s.label, locale)}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Prop>
                <Button type="submit" size="sm" variant="outline">
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.wf.addTransition')}
                </Button>
              </form>
            ) : null}
          </section>
        </TabsContent>
      </Tabs>

      {selectedT ? (
        <TransitionProps
          key={selectedT.key}
          wf={wf}
          tr={selectedT}
          onChange={(fn) => set(updateTransition(wf, selectedT.key, fn))}
          ruleFields={ruleFields}
          advanced={advanced}
          disabled={disabled}
          hookLocked={!!baseTransitions.get(selectedT.key)?.serviceHook}
          hooks={hooks.filter((h) => !h.entity || h.entity === wf.entity)}
          permissions={permissions}
          live={live}
          allHooks={hooks}
          userFields={(entity?.fields ?? [])
            .filter((f) => f.type === 'lookup')
            .map((f) => ({ value: f.key, label: resolveText(f.label, locale) }))}
        />
      ) : null}
    </>
  );
}

function TransitionProps({
  wf,
  tr,
  onChange,
  ruleFields,
  advanced,
  disabled,
  hookLocked,
  hooks,
  allHooks,
  permissions,
  live,
  userFields,
}: {
  wf: Workflow;
  tr: Transition;
  onChange: (fn: (t: Transition) => Transition) => void;
  ruleFields: RuleField[];
  advanced: boolean;
  disabled: boolean;
  hookLocked: boolean;
  hooks: DesignerProps['ctx']['codeRefs']['hooks'];
  allHooks: DesignerProps['ctx']['codeRefs']['hooks'];
  permissions: DesignerProps['ctx']['permissions'];
  live: EditorApi<Workflow>['live'];
  userFields: { value: string; label: string }[];
}) {
  const { t, locale } = useI18n();
  const steps = tr.approval?.steps ?? [];
  const setSteps = (next: typeof steps) =>
    onChange((x) => {
      const rest = omit(x, 'approval');
      return next.length ? { ...rest, approval: { steps: next } } : rest;
    });
  type Approver = (typeof steps)[number]['approvers'][number];
  const approverEditor = (a: Approver, change: (a: Approver) => void, n: string) => (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-1.5">
      <NativeSelect
        aria-label={t('cp.studio.wf.approverType', { n })}
        disabled={disabled}
        value={a.type}
        onChange={(e) => {
          const type = e.target.value as Approver['type'];
          change(
            type === 'permission'
              ? { type, value: permissions[0]?.key ?? 'core.user.read' }
              : type === 'field'
                ? { type, value: userFields[0]?.value ?? 'created_by' }
                : type === 'manager_of'
                  ? { type, value: 'requester' }
                  : { type: 'user', value: '00000000-0000-4000-8000-000000000000' },
          );
        }}
      >
        <option value="permission">{t('cp.studio.wf.byPermission')}</option>
        <option value="field">{t('cp.studio.wf.byField')}</option>
        <option value="manager_of">{t('cp.studio.wf.byManager')}</option>
        <option value="user">{t('cp.studio.wf.byUser')}</option>
      </NativeSelect>
      {a.type === 'permission' ? (
        <NativeSelect
          aria-label={t('cp.studio.wf.approverValue', { n })}
          disabled={disabled}
          value={a.value}
          onChange={(e) => change({ type: 'permission', value: e.target.value })}
        >
          {!permissions.some((p) => p.key === a.value) ? (
            <option value={a.value}>{a.value}</option>
          ) : null}
          {permissions.map((p) => (
            <option key={p.key} value={p.key}>
              {p.key} — {resolveText(p.label, locale)}
            </option>
          ))}
        </NativeSelect>
      ) : a.type === 'field' ? (
        <NativeSelect
          aria-label={t('cp.studio.wf.approverValue', { n })}
          disabled={disabled}
          value={a.value}
          onChange={(e) => change({ type: 'field', value: e.target.value })}
        >
          {userFields.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </NativeSelect>
      ) : a.type === 'manager_of' ? (
        <NativeSelect
          aria-label={t('cp.studio.wf.approverValue', { n })}
          disabled={disabled}
          value={a.value}
          onChange={(e) =>
            change({ type: 'manager_of', value: e.target.value as 'requester' | 'owner' })
          }
        >
          <option value="requester">{t('cp.studio.wf.requester')}</option>
          <option value="owner">{t('cp.studio.wf.owner')}</option>
        </NativeSelect>
      ) : (
        <Input
          aria-label={t('cp.studio.wf.approverValue', { n })}
          className="font-mono"
          disabled={disabled}
          value={a.value}
          onChange={(e) => change({ type: 'user', value: e.target.value })}
        />
      )}
    </div>
  );
  return (
    <section aria-labelledby="wf-tprops" className="flex flex-col gap-4 rounded-card border p-4">
      <h3 id="wf-tprops" className="text-base font-semibold">
        {t('cp.studio.wf.transitionTitle', { name: resolveText(tr.label, locale) })}
      </h3>
      <div className="grid gap-4 md:grid-cols-2">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={tr.label}
          onChange={(label) => onChange((x) => ({ ...x, label }))}
          disabled={disabled}
        />
        <div className="flex flex-col gap-3">
          <fieldset className="flex flex-col gap-1" disabled={disabled}>
            <legend className="mb-1 text-sm font-medium">{t('cp.studio.wf.from')}</legend>
            {wf.states
              .filter((s) => !s.final)
              .map((s) => (
                <label key={s.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={tr.from.includes(s.key)}
                    onCheckedChange={(c) => {
                      const from = c ? [...tr.from, s.key] : tr.from.filter((f) => f !== s.key);
                      if (from.length) onChange((x) => ({ ...x, from }));
                    }}
                  />
                  {resolveText(s.label, locale)}
                </label>
              ))}
          </fieldset>
          <Prop label={t('cp.studio.wf.to')}>
            {(id) => (
              <NativeSelect
                id={id}
                disabled={disabled}
                value={tr.to}
                onChange={(e) => onChange((x) => ({ ...x, to: e.target.value }))}
              >
                {wf.states.map((s) => (
                  <option key={s.key} value={s.key}>
                    {resolveText(s.label, locale)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Prop>
          <p className="text-sm">
            <span className="text-muted-foreground">{t('cp.studio.wf.implicitPermission')}: </span>
            <code className="font-mono">{transitionPermission(wf.key, tr.key)}</code>
          </p>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              disabled={disabled}
              checked={tr.requireComment === true}
              onCheckedChange={(c) => onChange((x) => ({ ...x, requireComment: c === true }))}
            />
            {t('cp.studio.wf.requireComment')}
          </label>
        </div>
      </div>
      <RuleBuilder
        label={t('cp.studio.wf.condition')}
        fields={ruleFields}
        value={tr.condition}
        advanced={advanced}
        disabled={disabled}
        onChange={(c) =>
          onChange((x) => {
            const rest = omit(x, 'condition');
            return c ? { ...rest, condition: c } : rest;
          })
        }
      />

      <fieldset className="flex flex-col gap-3 rounded-md border p-3" disabled={disabled}>
        <legend className="px-1 text-sm font-medium">{t('cp.studio.wf.approvalSteps')}</legend>
        {steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('cp.studio.wf.noApproval')}</p>
        ) : null}
        {steps.map((s, i) => {
          const setStep = (fn: (x: typeof s) => typeof s) =>
            setSteps(steps.map((y, j) => (j === i ? fn(y) : y)));
          return (
            <div key={i} className="flex flex-col gap-3 rounded-md border p-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{t('cp.studio.wf.stepN', { n: i + 1 })}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t('cp.studio.wf.removeStep', { n: i + 1 })}
                  onClick={() => setSteps(steps.filter((_, j) => j !== i))}
                >
                  <TrashIcon aria-hidden className="size-4" />
                </Button>
              </div>
              <I18nInputs
                label={t('cp.studio.wf.stepName')}
                value={s.name}
                onChange={(name) => setStep((x) => ({ ...x, name }))}
                disabled={disabled}
              />
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">{t('cp.studio.wf.approvers')}</span>
                {s.approvers.map((a, k) => (
                  <div key={k} className="flex items-center gap-1">
                    <div className="min-w-0 flex-1">
                      {approverEditor(
                        a,
                        (na) =>
                          setStep((x) => ({
                            ...x,
                            approvers: x.approvers.map((y, m) => (m === k ? na : y)),
                          })),
                        `${i + 1}.${k + 1}`,
                      )}
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      disabled={s.approvers.length <= 1}
                      aria-label={t('cp.studio.wf.removeApprover', { n: `${i + 1}.${k + 1}` })}
                      onClick={() =>
                        setStep((x) => ({ ...x, approvers: x.approvers.filter((_, m) => m !== k) }))
                      }
                    >
                      <TrashIcon aria-hidden className="size-4" />
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={s.approvers.length >= 10}
                    onClick={() =>
                      setStep((x) => ({
                        ...x,
                        approvers: [
                          ...x.approvers,
                          { type: 'permission', value: permissions[0]?.key ?? 'core.user.read' },
                        ],
                      }))
                    }
                  >
                    <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.wf.addApprover')}
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <Prop label={t('cp.studio.wf.rule')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      value={s.rule}
                      onChange={(e) =>
                        setStep((x) => ({ ...x, rule: e.target.value as 'any' | 'all' }))
                      }
                    >
                      <option value="any">{t('cp.studio.wf.ruleAny')}</option>
                      <option value="all">{t('cp.studio.wf.ruleAll')}</option>
                    </NativeSelect>
                  )}
                </Prop>
                <Prop label={t('cp.studio.wf.slaHours')}>
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      value={s.slaHours ?? ''}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        setStep((x) => {
                          const rest = omit(x, 'slaHours', 'escalateTo');
                          return e.target.value && Number.isInteger(n) && n > 0
                            ? {
                                ...rest,
                                slaHours: n,
                                ...(x.escalateTo ? { escalateTo: x.escalateTo } : {}),
                              }
                            : rest;
                        });
                      }}
                    />
                  )}
                </Prop>
              </div>
              {s.slaHours ? (
                <div className="flex flex-col gap-1.5">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={!!s.escalateTo}
                      onCheckedChange={(c) =>
                        setStep((x) => {
                          const rest = omit(x, 'escalateTo');
                          return c
                            ? {
                                ...rest,
                                escalateTo: {
                                  type: 'permission',
                                  value: permissions[0]?.key ?? 'core.user.read',
                                },
                              }
                            : rest;
                        })
                      }
                    />
                    {t('cp.studio.wf.escalate')}
                  </label>
                  {s.escalateTo
                    ? approverEditor(
                        s.escalateTo,
                        (na) => setStep((x) => ({ ...x, escalateTo: na })),
                        `${i + 1}.esc`,
                      )
                    : null}
                </div>
              ) : null}
              <RuleBuilder
                label={t('cp.studio.wf.stepCondition')}
                fields={ruleFields}
                value={s.condition}
                advanced={advanced}
                disabled={disabled}
                onChange={(c) =>
                  setStep((x) => {
                    const rest = omit(x, 'condition');
                    return c ? { ...rest, condition: c } : rest;
                  })
                }
              />
            </div>
          );
        })}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={steps.length >= 10}
            onClick={() =>
              setSteps([
                ...steps,
                {
                  name: { en: `Step ${steps.length + 1}` },
                  rule: 'any',
                  approvers: [
                    { type: 'permission', value: permissions[0]?.key ?? 'core.user.read' },
                  ],
                },
              ])
            }
          >
            <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.wf.addStep')}
          </Button>
        </div>
      </fieldset>

      <ActionsEditor
        label={t('cp.studio.wf.effects')}
        actions={(tr.effects ?? []) as Action[]}
        onChange={(effects) => onChange((x) => ({ ...x, effects }))}
        entity={wf.entity}
        live={live}
        hooks={allHooks}
        advanced={advanced}
        disabled={disabled}
      />
      <Prop
        label={t('cp.studio.wf.serviceHook')}
        hint={hookLocked ? t('cp.studio.wf.hookLocked') : t('cp.studio.wf.hookHint')}
      >
        {(id) => (
          <NativeSelect
            id={id}
            disabled={disabled || hookLocked}
            value={tr.serviceHook ?? ''}
            onChange={(e) =>
              onChange((x) => {
                const rest = omit(x, 'serviceHook');
                return e.target.value ? { ...rest, serviceHook: e.target.value } : rest;
              })
            }
          >
            <option value="">{t('cp.studio.kit.none')}</option>
            {tr.serviceHook && !hooks.some((h) => h.key === tr.serviceHook) ? (
              <option value={tr.serviceHook}>{tr.serviceHook}</option>
            ) : null}
            {hooks.map((h) => (
              <option key={h.key} value={h.key}>
                {resolveText(h.label, locale)} ({h.key})
              </option>
            ))}
          </NativeSelect>
        )}
      </Prop>
    </section>
  );
}

function Simulate({ wf }: { wf: Workflow }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState(wf.initial);
  const [json, setJson] = useState('{}');
  const values = parseValues(json);
  const results = simulate(wf, state, values);
  return (
    <section aria-labelledby="wf-sim" className="flex flex-col gap-2">
      <h3 id="wf-sim" className="text-sm font-semibold">
        {t('cp.studio.wf.simulate')}
      </h3>
      <Prop label={t('cp.studio.wf.simState')}>
        {(id) => (
          <NativeSelect id={id} value={state} onChange={(e) => setState(e.target.value)}>
            {wf.states.map((s) => (
              <option key={s.key} value={s.key}>
                {resolveText(s.label, locale)}
              </option>
            ))}
          </NativeSelect>
        )}
      </Prop>
      <Prop label={t('cp.studio.wf.simValues')} hint={t('cp.studio.wf.simValuesHint')}>
        {(id) => (
          <textarea
            id={id}
            className="min-h-16 rounded-control border bg-background p-2 font-mono text-xs"
            value={json}
            onChange={(e) => setJson(e.target.value)}
          />
        )}
      </Prop>
      {results.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('cp.studio.wf.simNone')}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm" aria-live="polite">
          {results.map((r) => (
            <li key={r.transition.key} className="rounded-md border p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{resolveText(r.transition.label, locale)}</span>
                <Badge variant={r.allowed ? 'secondary' : 'outline'}>
                  {r.allowed ? t('cp.studio.wf.simAllowed') : t('cp.studio.wf.simBlocked')}
                </Badge>
              </div>
              <p className="font-mono text-xs text-muted-foreground">{r.permission}</p>
              {r.steps.map((s, i) => (
                <p key={i} className="text-xs">
                  {resolveText(s.name, locale)}:{' '}
                  {s.applies
                    ? `${t(s.rule === 'all' ? 'cp.studio.wf.ruleAll' : 'cp.studio.wf.ruleAny')} — ${s.approvers.join(', ')}`
                    : t('cp.studio.wf.simSkipped')}
                </p>
              ))}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2" aria-label={t('cp.studio.wf.simButtons')} role="group">
        {results.map((r) => (
          <Button
            key={r.transition.key}
            type="button"
            size="sm"
            variant="outline"
            lang="bn"
            tabIndex={-1}
          >
            {r.transition.label.bn ?? r.transition.label.en}
          </Button>
        ))}
      </div>
    </section>
  );
}

function parseValues(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
