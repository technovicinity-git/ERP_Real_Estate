'use client';
// Studio · Print template editor (docs/04 §3.1 (9), wireframe studio-print-template-editor.md,
// P3-11): Handlebars HTML + CSS + header/footer in a code editor, the variable explorer (click
// inserts `{{path}}`), paper/margins/orientation, and a live preview rendered by the runtime's
// own pipeline on a sample record — refreshed 1 s after typing stops, Ctrl+Enter to refresh now,
// EN/BN. The preview is the HTML the worker prints to PDF, shown in a sandboxed frame (no
// scripts, no network: the template's own CSP). Diff vs base for package updates.
import { type PrintTemplateInput, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { Button, Checkbox, Input, NativeSelect, Skeleton } from '@nexus/ui';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';

import { usePrintPreview } from '../hooks';
import { I18nInputs, Prop } from '../kit';
import { type DesignerProps, type EditorApi, ObjectDesigner } from '../ObjectDesigner';
import { putObject } from '../ops';
import type { CodeProblem } from './CodeEditor';

const CodeEditor = dynamic(() => import('./CodeEditor'), {
  ssr: false,
  loading: () => <Skeleton className="h-96 w-full" />,
});

type Template = PrintTemplateInput & { key: string };
const HELPERS = [
  'money',
  'amountInWords',
  'date',
  'number',
  'bnDigits',
  'qr',
  'barcode',
  't',
  'asset',
  'ifEq',
  'title',
  'each',
  'if',
  'unless',
  'with',
];

export function PrintEditor(props: DesignerProps & { instanceId: string }) {
  const { t } = useI18n();
  return (
    <ObjectDesigner<Template>
      kind="print"
      props={props}
      title={t('cp.studio.print.title')}
      newLabel={t('cp.studio.print.new')}
      pickHint={t('cp.studio.print.pickHint')}
      meta={(p) => p.entity}
      needsEntity
      wide
      build={({ key, label, entity }, live) => {
        const e = live.entities.find((x) => x.key === entity)!;
        const rows = e.fields
          .filter((f) => !['table', 'json', 'file', 'image', 'files'].includes(f.type))
          .slice(0, 6)
          .map(
            (f) =>
              `    <tr><th>{{t "${e.key}.field.${f.key}"}}</th><td>{{${f.type === 'money' ? `money ${f.key}` : f.type === 'date' ? `date ${f.key}` : f.key}}}</td></tr>`,
          )
          .join('\n');
        return {
          key,
          entity,
          label,
          paper: 'A4',
          html: `<h1>{{t "${key}.title"}}</h1>\n<table class="fields">\n${rows}\n</table>\n`,
          css: '.fields th { text-align: left; padding: 4px 12px 4px 0; }\n',
        };
      }}
      editor={(api) => <TemplateEditor api={api} instanceId={props.instanceId} ops={props.ops} />}
    />
  );
}

function TemplateEditor({
  api,
  instanceId,
  ops,
}: {
  api: EditorApi<Template>;
  instanceId: string;
  ops: DesignerProps['ops'];
}) {
  const { t, locale: uiLocale } = useI18n();
  const { value: tpl, set, canEdit } = api;
  const disabled = !canEdit;
  const preview = usePrintPreview(instanceId);
  const [locale, setLocale] = useState<'en' | 'bn'>(uiLocale);
  const [sample, setSample] = useState(0);
  const [part, setPart] = useState<'html' | 'css' | 'header' | 'footer'>('html');
  const insert = useRef<((text: string) => void) | null>(null);
  const [lastHtml, setLastHtml] = useState<string | null>(null);
  const run = () =>
    preview.mutate(
      { template: tpl, locale, sample, operations: putObject(ops, 'print', tpl) },
      // Keep the last good render while the template has errors.
      { onSuccess: (r) => r.html && setLastHtml(r.html) },
    );
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  // Debounced live preview: 1 s after the last change.
  useEffect(() => {
    const id = setTimeout(() => runRef.current(), 1000);
    return () => clearTimeout(id);
  }, [tpl, locale, sample]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const result = preview.data;
  const problems = (p: typeof part): CodeProblem[] =>
    (result?.issues ?? [])
      .filter((i) => i.part === p)
      .map((i) => ({ line: i.line, column: i.column, level: i.level, message: i.message }));
  const completions = useMemo(
    () => [
      ...(result?.variables ?? []).map((v) => ({ label: v.path, detail: v.type })),
      ...HELPERS.map((h) => ({ label: h, detail: t('cp.studio.print.helper') })),
    ],
    [result, t],
  );
  const base = api.baseValue;
  const paper = result?.paper ?? { widthMm: 210, heightMm: 297 };
  const codeValue =
    part === 'html' ? tpl.html : part === 'css' ? (tpl.css ?? '') : (tpl[part] ?? '');
  const setCode = (v: string) => {
    if (part === 'html') set({ ...tpl, html: v });
    else if (part === 'css') set({ ...tpl, css: v });
    else
      set((prev) => {
        const next = { ...prev };
        if (v.trim()) next[part] = v;
        else delete next[part];
        return next;
      });
  };
  return (
    <>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={tpl.label}
          onChange={(label) => set({ ...tpl, label })}
          disabled={disabled}
        />
        <div className="grid grid-cols-2 gap-3">
          <Prop label={t('cp.studio.print.paper')}>
            {(id) => (
              <NativeSelect
                id={id}
                disabled={disabled}
                value={typeof tpl.paper === 'string' ? tpl.paper : 'A4'}
                onChange={(e) => set({ ...tpl, paper: e.target.value as 'A4' })}
              >
                {['A4', 'A5', 'Letter', 'Legal'].map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Prop>
          <Prop label={t('cp.studio.print.orientation')}>
            {(id) => (
              <NativeSelect
                id={id}
                disabled={disabled}
                value={tpl.orientation ?? 'portrait'}
                onChange={(e) =>
                  set({ ...tpl, orientation: e.target.value as 'portrait' | 'landscape' })
                }
              >
                <option value="portrait">{t('cp.studio.print.portrait')}</option>
                <option value="landscape">{t('cp.studio.print.landscape')}</option>
              </NativeSelect>
            )}
          </Prop>
          <Prop label={t('cp.studio.print.margins')}>
            {(id) => (
              <Input
                id={id}
                inputMode="numeric"
                disabled={disabled}
                value={tpl.marginsMm?.top ?? 15}
                onChange={(e) => {
                  const n = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                  set({ ...tpl, marginsMm: { top: n, right: n, bottom: n, left: n } });
                }}
              />
            )}
          </Prop>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <Checkbox
              disabled={disabled}
              checked={tpl.pageNumbers !== false}
              onCheckedChange={(c) => set({ ...tpl, pageNumbers: c === true })}
            />
            {t('cp.studio.print.pageNumbers')}
          </label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('cp.studio.print.keysHelp')}</p>
      <div className="grid gap-4 2xl:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1fr)]">
        <aside aria-labelledby="print-vars" className="flex flex-col gap-2">
          <h3 id="print-vars" className="text-sm font-semibold">
            {t('cp.studio.print.variables')}
          </h3>
          <ul className="flex max-h-96 flex-col gap-0.5 overflow-y-auto text-sm">
            {(result?.variables ?? []).map((v) => (
              <li key={v.path}>
                <button
                  type="button"
                  disabled={disabled}
                  title={v.sample}
                  className="min-h-6 w-full truncate rounded px-1.5 py-0.5 text-start font-mono text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() =>
                    insert.current?.(
                      v.type === 'money'
                        ? `{{money ${v.path}}}`
                        : v.type === 'date'
                          ? `{{date ${v.path}}}`
                          : `{{${v.path}}}`,
                    )
                  }
                  aria-label={t('cp.studio.print.insertVar', { name: v.path })}
                >
                  {v.path}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {t('cp.studio.print.helpers')}: {HELPERS.slice(0, 11).join(', ')}
          </p>
        </aside>
        <div className="flex min-w-0 flex-col gap-2">
          <div
            role="group"
            aria-label={t('cp.studio.print.parts')}
            className="flex flex-wrap gap-1"
          >
            {(['html', 'css', 'header', 'footer'] as const).map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={part === p ? 'secondary' : 'ghost'}
                aria-pressed={part === p}
                onClick={() => setPart(p)}
              >
                {t(`cp.studio.print.part.${p}`)}
                {problems(p).some((x) => x.level === 'error') ? ' ●' : ''}
              </Button>
            ))}
          </div>
          <CodeEditor
            key={part}
            value={codeValue}
            onChange={setCode}
            label={t(`cp.studio.print.part.${part}`)}
            completions={completions}
            problems={part === 'css' ? [] : problems(part)}
            readOnly={disabled}
            language={part === 'css' ? 'css' : 'html'}
            onReady={(fn) => (insert.current = fn)}
          />
          {(result?.issues ?? []).length ? (
            <ul className="flex flex-col gap-0.5 text-sm" aria-live="polite">
              {result!.issues.map((i, n) => (
                <li
                  key={n}
                  className={i.level === 'error' ? 'text-danger' : 'text-warning-subtle-foreground'}
                >
                  {t(`cp.studio.print.part.${i.part}`)} {t('cp.studio.print.line', { n: i.line })}:{' '}
                  {i.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <section aria-labelledby="print-preview" className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <h3 id="print-preview" className="me-auto text-sm font-semibold">
              {t('cp.studio.form.preview')}
            </h3>
            <label className="flex flex-col text-xs">
              {t('cp.studio.print.record')}
              <NativeSelect
                aria-label={t('cp.studio.print.record')}
                value={sample}
                onChange={(e) => setSample(Number(e.target.value))}
                className="w-28"
              >
                {[0, 1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {t('cp.studio.print.sampleN', { n: n + 1 })}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="flex flex-col text-xs">
              {t('cp.studio.form.language')}
              <NativeSelect
                aria-label={t('cp.studio.form.language')}
                value={locale}
                onChange={(e) => setLocale(e.target.value as 'en' | 'bn')}
                className="w-28"
              >
                <option value="en">English</option>
                <option value="bn">বাংলা</option>
              </NativeSelect>
            </label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={run}
              aria-keyshortcuts="Control+Enter"
              disabled={preview.isPending}
            >
              {t('cp.studio.print.refresh')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('cp.studio.kit.sample')}</p>
          {result && !result.html && lastHtml ? (
            <p role="status" className="text-sm text-danger">
              {t('cp.studio.print.lastGood')}
            </p>
          ) : null}
          <div
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region (axe scrollable-region-focusable)
            tabIndex={0}
            aria-label={t('cp.studio.form.preview')}
            role="region"
            className="overflow-auto rounded-card border bg-muted/40 p-3"
            style={{ maxHeight: '40rem' }}
          >
            {lastHtml ? (
              <iframe
                title={t('cp.studio.print.frameTitle', { name: resolveText(tpl.label, locale) })}
                sandbox=""
                srcDoc={lastHtml}
                data-testid="print-frame"
                className={`mx-auto block bg-white shadow ${preview.isPending ? 'opacity-60' : ''}`}
                style={{
                  width: `${paper.widthMm}mm`,
                  height: `${paper.heightMm}mm`,
                  maxWidth: 'none',
                }}
              />
            ) : (
              <Skeleton className="mx-auto h-[28rem] w-80" />
            )}
          </div>
        </section>
      </div>
      {base && api.isBase ? <BaseDiff base={base.html} current={tpl.html} /> : null}
    </>
  );
}

/** Lines added/removed against the base template (longest common subsequence). */
export function lineDiff(a: string, b: string): { kind: 'same' | 'add' | 'del'; text: string }[] {
  const x = a.split('\n');
  const y = b.split('\n');
  const dp = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { kind: 'same' | 'add' | 'del'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ kind: 'same', text: x[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: 'del', text: x[i++]! });
    else out.push({ kind: 'add', text: y[j++]! });
  }
  while (i < x.length) out.push({ kind: 'del', text: x[i++]! });
  while (j < y.length) out.push({ kind: 'add', text: y[j++]! });
  return out;
}

function BaseDiff({ base, current }: { base: string; current: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => (open ? lineDiff(base, current) : []), [open, base, current]);
  return (
    <section className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t('cp.studio.print.diffBase')}
        </Button>
      </div>
      {open ? (
        <pre
          className="max-h-80 overflow-auto rounded-card border p-2 text-xs"
          aria-label={t('cp.studio.print.diffBase')}
        >
          {lines.map((l, n) => (
            <div
              key={n}
              className={
                l.kind === 'add' ? 'bg-success-subtle' : l.kind === 'del' ? 'bg-danger-subtle' : ''
              }
            >
              {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}
              {l.text}
            </div>
          ))}
        </pre>
      ) : null}
    </section>
  );
}
