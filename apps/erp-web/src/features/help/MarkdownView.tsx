// Renders a parsed guide (markdown.ts; this file has another name so the two never clash on a
// case-insensitive disk) as React elements: React escapes every text, so a guide
// can't inject markup. App links use next/link; external ones open in a new tab without the
// opener. Headings with an id get `scroll-mt` so the sticky top bar doesn't cover them.
import Link from 'next/link';
import type { ReactNode } from 'react';

import type { Block, Inline } from './markdown';

function inlines(nodes: readonly Inline[], prefix: string): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${prefix}.${i}`;
    switch (n.kind) {
      case 'text':
        return n.text;
      case 'strong':
        return (
          <strong key={key} className="font-semibold">
            {inlines(n.children, key)}
          </strong>
        );
      case 'em':
        return <em key={key}>{inlines(n.children, key)}</em>;
      case 'code':
        return (
          <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">
            {n.text}
          </code>
        );
      case 'link': {
        const cls =
          'text-primary underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm';
        if (n.external) {
          return (
            <a key={key} href={n.href} target="_blank" rel="noopener noreferrer" className={cls}>
              {inlines(n.children, key)}
            </a>
          );
        }
        return (
          <Link key={key} href={n.href} className={cls}>
            {inlines(n.children, key)}
          </Link>
        );
      }
    }
  });
}

const HEADING_CLASS = {
  1: 'text-2xl font-semibold tracking-tight',
  2: 'mt-8 border-b pb-1 text-xl font-semibold',
  3: 'mt-6 text-base font-semibold',
} as const;

function block(b: Block, key: string, skipTitle: boolean): ReactNode {
  switch (b.kind) {
    case 'heading': {
      if (b.level === 1 && skipTitle) return null;
      const Tag = `h${b.level}` as const;
      return (
        <Tag key={key} id={b.id ?? undefined} className={`scroll-mt-20 ${HEADING_CLASS[b.level]}`}>
          {inlines(b.children, key)}
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p key={key} className="leading-7">
          {inlines(b.children, key)}
        </p>
      );
    case 'list': {
      const Tag = b.ordered ? 'ol' : 'ul';
      return (
        <Tag
          key={key}
          className={`${b.ordered ? 'list-decimal' : 'list-disc'} flex flex-col gap-1 ps-6 leading-7`}
        >
          {b.items.map((item, i) => (
            <li key={`${key}.${i}`}>{inlines(item, `${key}.${i}`)}</li>
          ))}
        </Tag>
      );
    }
    case 'note':
      return (
        <aside
          key={key}
          className="flex flex-col gap-2 rounded-card border-s-4 border-primary bg-muted/50 px-4 py-3"
        >
          {b.children.map((c, i) => block(c, `${key}.${i}`, false))}
        </aside>
      );
    case 'table':
      return (
        // Wide tables scroll inside their own box, never the page (14 §8 phones).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region (axe scrollable-region-focusable)
        <div key={key} className="relative overflow-x-auto rounded-card border" tabIndex={0}>
          <table className="w-full border-collapse text-sm">
            <thead className="bg-muted/50">
              <tr>
                {b.head.map((c, i) => (
                  <th key={i} scope="col" className="px-3 py-2 text-start font-semibold">
                    {inlines(c, `${key}.h${i}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r} className="border-t">
                  {row.map((c, i) => (
                    <td key={i} className="px-3 py-2 align-top">
                      {inlines(c, `${key}.${r}.${i}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'code':
      return (
        <pre
          key={key}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region (axe scrollable-region-focusable)
          tabIndex={0}
          className="relative overflow-x-auto rounded-card bg-muted px-4 py-3 font-mono text-sm"
        >
          <code>{b.text}</code>
        </pre>
      );
    case 'rule':
      return <hr key={key} className="my-4" />;
  }
}

export interface MarkdownProps {
  blocks: readonly Block[];
  /** Leave out the `# ` title (the page header shows it). */
  skipTitle?: boolean;
  className?: string;
}

export function Markdown({ blocks, skipTitle = false, className }: MarkdownProps) {
  return (
    <div className={`flex flex-col gap-4 ${className ?? ''}`}>
      {blocks.map((b, i) => block(b, `b${i}`, skipTitle))}
    </div>
  );
}
