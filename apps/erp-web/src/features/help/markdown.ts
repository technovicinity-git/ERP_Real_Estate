// In-app help (P9-11): a small Markdown parser for the guides in `content/help`. It covers what
// the guides use: headings with optional ids (`## Receive a payment {#receive-payment}`),
// paragraphs, bulleted and numbered lists, notes (`> …`), tables, code blocks, rules, and inline
// **bold**, *italic*, `code` and [links](/path). It builds a tree that `Markdown.tsx` turns into
// React elements, so no raw HTML ever reaches the page (strict CSP, no dangerouslySetInnerHTML):
// HTML in a guide shows as text. Links go only to app paths, #anchors, https: and mailto:;
// anything else (javascript:, data:, //host) shows as plain text.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; children: Inline[] }
  | { kind: 'em'; children: Inline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; href: string; external: boolean; children: Inline[] };

export type Block =
  | { kind: 'heading'; level: 1 | 2 | 3; id: string | null; children: Inline[] }
  | { kind: 'paragraph'; children: Inline[] }
  | { kind: 'list'; ordered: boolean; items: Inline[][] }
  | { kind: 'note'; children: Block[] }
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'code'; text: string }
  | { kind: 'rule' };

const HEADING = /^(#{1,3})\s+(.*?)(?:\s+\{#([a-z0-9][a-z0-9-]*)\})?\s*$/;
const BULLET = /^[-*]\s+(.*)$/;
const NUMBERED = /^\d+[.)]\s+(.*)$/;
const TABLE_ROW = /^\|.*\|\s*$/;
const TABLE_RULE = /^\|(\s*:?-+:?\s*\|)+\s*$/;
const RULE = /^(-{3,}|\*{3,})\s*$/;
const FENCE = /^```/;

/** A link target the guide may use, or null (the link then shows as plain text). */
export function safeHref(href: string): { href: string; external: boolean } | null {
  if (/^\/(?!\/)[^\s\\]*$/.test(href)) return { href, external: false };
  if (/^#[a-z0-9][a-z0-9-]*$/.test(href)) return { href, external: false };
  if (/^https:\/\/[^\s]+$/i.test(href) || /^mailto:[^\s]+$/i.test(href)) {
    return { href, external: true };
  }
  return null;
}

// One token at a time: `code`, **strong**, *em*, [text](href). Code first, so `**` inside it
// stays literal.
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\s][^*]*?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (t: string) => {
    if (!t) return;
    const last = out.at(-1);
    if (last?.kind === 'text') last.text += t;
    else out.push({ kind: 'text', text: t });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    const [whole, code, strong, em, label, href] = m;
    if (code !== undefined) out.push({ kind: 'code', text: code });
    else if (strong !== undefined) out.push({ kind: 'strong', children: parseInline(strong) });
    else if (em !== undefined) out.push({ kind: 'em', children: parseInline(em) });
    else if (label !== undefined && href !== undefined) {
      const safe = safeHref(href);
      if (safe) out.push({ kind: 'link', ...safe, children: parseInline(label) });
      else push(label);
    } else push(whole);
  }
  push(text.slice(at));
  return out;
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
}

/** Parses a guide. Never throws: anything it doesn't recognise is a paragraph. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i] ?? '')) body.push(lines[i++] ?? '');
      i++; // closing fence (or end of file)
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = (h[1] ?? '#').length as 1 | 2 | 3;
      blocks.push({ kind: 'heading', level, id: h[3] ?? null, children: parseInline(h[2] ?? '') });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      i++;
      continue;
    }
    if (line.startsWith('>')) {
      const body: string[] = [];
      while (i < lines.length && (lines[i] ?? '').startsWith('>')) {
        body.push((lines[i++] ?? '').replace(/^>\s?/, ''));
      }
      blocks.push({ kind: 'note', children: parseMarkdown(body.join('\n')) });
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? '')) {
      const head = cells(line).map(parseInline);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && TABLE_ROW.test(lines[i] ?? '')) {
        rows.push(cells(lines[i++] ?? '').map(parseInline));
      }
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    const ordered = NUMBERED.test(line);
    if (ordered || BULLET.test(line)) {
      const marker = ordered ? NUMBERED : BULLET;
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i] ?? '';
        const m = marker.exec(l);
        if (m) items.push(m[1] ?? '');
        else if (/^\s{2,}\S/.test(l) && items.length) items[items.length - 1] += ` ${l.trim()}`;
        else break;
        i++;
      }
      blocks.push({ kind: 'list', ordered, items: items.map(parseInline) });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length) {
      const l = lines[i] ?? '';
      if (!l.trim() || HEADING.test(l) || FENCE.test(l) || l.startsWith('>')) break;
      if (BULLET.test(l) || NUMBERED.test(l) || RULE.test(l)) break;
      if (TABLE_ROW.test(l) && TABLE_RULE.test(lines[i + 1] ?? '')) break;
      para.push(l.trim());
      i++;
    }
    blocks.push({ kind: 'paragraph', children: parseInline(para.join(' ')) });
  }
  return blocks;
}

/** Plain text of inline content (titles, summaries, the page title). */
export function plainText(nodes: readonly Inline[]): string {
  return nodes
    .map((n) => (n.kind === 'text' || n.kind === 'code' ? n.text : plainText(n.children)))
    .join('');
}

export interface GuideOutline {
  /** The `# ` heading. */
  title: string;
  /** The first paragraph, shown on the help index. */
  summary: string;
  /** `## ` sections with an id: the "On this page" list and the screen links. */
  sections: { id: string; title: string }[];
}

export function outline(blocks: readonly Block[]): GuideOutline {
  const h1 = blocks.find((b) => b.kind === 'heading' && b.level === 1);
  const first = blocks.find((b) => b.kind === 'paragraph');
  return {
    title: h1?.kind === 'heading' ? plainText(h1.children) : '',
    summary: first?.kind === 'paragraph' ? plainText(first.children) : '',
    sections: blocks.flatMap((b) =>
      b.kind === 'heading' && b.level === 2 && b.id
        ? [{ id: b.id, title: plainText(b.children) }]
        : [],
    ),
  };
}

/** Every heading id in the guide (EN and BN versions must have the same ones). */
export function headingIds(blocks: readonly Block[]): string[] {
  return blocks.flatMap((b) => {
    if (b.kind === 'heading' && b.id) return [b.id];
    if (b.kind === 'note') return headingIds(b.children);
    return [];
  });
}
