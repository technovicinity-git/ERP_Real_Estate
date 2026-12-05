// Print template checks for Studio (docs/wireframes/studio-print-template-editor.md §3, §5,
// P3-11): parse errors with line numbers, only the fixed helpers, variables that exist in the
// template's data context, scripts refused, and a warning for English text written outside
// `{{t}}` (a common Bangla pitfall). Uses the Handlebars parser only — nothing runs.
import Handlebars from 'handlebars';

import { PRINT_HELPERS } from './render.js';

export interface TemplateIssue {
  level: 'error' | 'warning';
  part: 'html' | 'header' | 'footer';
  line: number;
  column: number;
  code: 'parse' | 'helper' | 'variable' | 'script' | 'hardcoded_text';
  message: string;
}

export interface LintContext {
  /** Top-level names the template may read (record fields, child tables, company, user…). */
  roots: readonly string[];
}

/** Names every print context has (render.ts `renderPrint`). */
export const PRINT_CONTEXT_ROOTS = [
  'record',
  'company',
  'user',
  'today',
  'locale',
  'this',
] as const;

const BUILTIN_BLOCKS = new Set(['each', 'if', 'unless', 'with']);
const NO_SCRIPT = /<\s*script|\son[a-z]+\s*=|javascript:/i;

type Node = { type: string; loc?: { start: { line: number; column: number } } } & Record<
  string,
  unknown
>;

export function lintTemplate(
  parts: { html: string; header?: string | undefined; footer?: string | undefined },
  context: LintContext,
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const roots = new Set([...PRINT_CONTEXT_ROOTS, ...context.roots]);
  for (const part of ['html', 'header', 'footer'] as const) {
    const source = parts[part];
    if (!source) continue;
    const at = (node: Node | undefined) => ({
      line: node?.loc?.start.line ?? 1,
      column: (node?.loc?.start.column ?? 0) + 1,
    });
    const scriptLine = source.split('\n').findIndex((l) => NO_SCRIPT.test(l));
    if (scriptLine >= 0) {
      issues.push({
        level: 'error',
        part,
        line: scriptLine + 1,
        column: 1,
        code: 'script',
        message: "Templates can't run scripts or load external resources",
      });
    }
    let ast: Node;
    try {
      ast = Handlebars.parse(source) as unknown as Node;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const line = /line (\d+)/i.exec(message);
      issues.push({
        level: 'error',
        part,
        line: line ? Number(line[1]) : 1,
        column: 1,
        code: 'parse',
        message: message.split('\n')[0] ?? message,
      });
      continue;
    }
    // Walk with the block params / `each` scopes in force (inside them names are relative).
    const walk = (node: Node | undefined, scoped: boolean, locals: ReadonlySet<string>) => {
      if (!node || typeof node !== 'object') return;
      switch (node.type) {
        case 'Program':
          for (const s of (node['body'] as Node[]) ?? []) walk(s, scoped, locals);
          return;
        case 'ContentStatement': {
          const text = (typeof node['value'] === 'string' ? node['value'] : '')
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]*>/g, ' ')
            .replace(/&[a-z]+;/gi, ' ');
          if (/[A-Za-z]{3,}/.test(text) && part === 'html') {
            issues.push({
              level: 'warning',
              part,
              ...at(node),
              code: 'hardcoded_text',
              message: `English text outside {{t}}: "${text.trim().slice(0, 40)}"`,
            });
          }
          return;
        }
        case 'MustacheStatement':
        case 'SubExpression':
        case 'BlockStatement': {
          const path = node['path'] as Node & { original?: string; parts?: string[] };
          const params = (node['params'] as Node[]) ?? [];
          const hash = node['hash'] as { pairs?: { value: Node }[] } | undefined;
          const name = String(path.original ?? '');
          const isCall =
            params.length > 0 ||
            (hash?.pairs?.length ?? 0) > 0 ||
            node.type !== 'MustacheStatement';
          if (isCall || PRINT_HELPERS.includes(name as (typeof PRINT_HELPERS)[number])) {
            if (
              !PRINT_HELPERS.includes(name as (typeof PRINT_HELPERS)[number]) &&
              !BUILTIN_BLOCKS.has(name)
            ) {
              issues.push({
                level: 'error',
                part,
                ...at(node),
                code: 'helper',
                message: `Unknown helper "${name}" (allowed: ${[...PRINT_HELPERS, ...BUILTIN_BLOCKS].join(', ')})`,
              });
            }
          } else walk(path, scoped, locals);
          for (const p of params) walk(p, scoped, locals);
          for (const pair of hash?.pairs ?? []) walk(pair.value, scoped, locals);
          if (node.type === 'BlockStatement') {
            const program = node['program'] as Node & { blockParams?: string[] };
            const inner = name === 'each' || name === 'with';
            const nextLocals = new Set([...locals, ...(program?.blockParams ?? [])]);
            walk(program, scoped || inner, nextLocals);
            walk(node['inverse'] as Node, scoped, locals);
          }
          return;
        }
        case 'PathExpression': {
          const original = typeof node['original'] === 'string' ? node['original'] : '';
          const first = ((node['parts'] as string[]) ?? [])[0];
          const data = Boolean(node['data']); // @index, @first…
          if (data || scoped || !first || original.startsWith('this') || original.startsWith('..'))
            return;
          if (!roots.has(first) && !locals.has(first)) {
            issues.push({
              level: 'error',
              part,
              ...at(node),
              code: 'variable',
              message: `Unknown variable "${original}"`,
            });
          }
          return;
        }
        default:
          return;
      }
    };
    walk(ast, false, new Set());
  }
  return issues;
}
