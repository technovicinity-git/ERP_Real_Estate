// In-app help (P9-11): the Markdown parser and renderer, the screen → guide links, and the
// guides themselves (every guide in English and Bangla, same sections, valid links).
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { HELP_DIR, loadGuide } from '../src/features/help/content';
import {
  guideVisible,
  HELP_GUIDES,
  helpForPath,
  SCREEN_HELP_TARGETS,
} from '../src/features/help/guides';
import {
  type Block,
  headingIds,
  type Inline,
  outline,
  parseInline,
  parseMarkdown,
  safeHref,
} from '../src/features/help/markdown';
import { Markdown } from '../src/features/help/MarkdownView';

// next/link needs the Next router; a plain anchor is enough here.
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

describe('parseMarkdown', () => {
  it('reads headings with ids, paragraphs, lists, notes, tables, code and rules', () => {
    const blocks = parseMarkdown(
      [
        '# Title',
        '',
        'First line',
        'continues here.',
        '',
        '## Receive a payment {#receive-payment}',
        '- one',
        '- two',
        '  wrapped',
        '1. first',
        '2. second',
        '> **Tip:** a note',
        '> second line',
        '| A | B |',
        '|---|:-:|',
        '| 1 | 2 |',
        '```',
        'nexus status',
        '```',
        '---',
      ].join('\r\n'),
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'list',
      'list',
      'note',
      'table',
      'code',
      'rule',
    ]);
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      children: [{ kind: 'text', text: 'First line continues here.' }],
    });
    expect(blocks[2]).toMatchObject({ kind: 'heading', level: 2, id: 'receive-payment' });
    expect(blocks[3]).toMatchObject({
      ordered: false,
      items: [[{ text: 'one' }], [{ text: 'two wrapped' }]],
    });
    expect(blocks[4]).toMatchObject({ ordered: true });
    expect(blocks[6]).toMatchObject({
      head: [[{ text: 'A' }], [{ text: 'B' }]],
      rows: [[[{ text: '1' }], [{ text: '2' }]]],
    });
    expect(blocks[7]).toEqual({ kind: 'code', text: 'nexus status' });
  });

  it('never throws on odd input', () => {
    expect(() => parseMarkdown('```\nunclosed')).not.toThrow();
    expect(parseMarkdown('| not | a table |')[0]?.kind).toBe('paragraph');
    expect(parseMarkdown('')).toEqual([]);
  });
});

describe('parseInline', () => {
  it('reads bold, italic, code and links, nested', () => {
    expect(
      parseInline('Press **Save & print** (`Ctrl Enter`), see [the *guide*](/help/sales#booking).'),
    ).toEqual<Inline[]>([
      { kind: 'text', text: 'Press ' },
      { kind: 'strong', children: [{ kind: 'text', text: 'Save & print' }] },
      { kind: 'text', text: ' (' },
      { kind: 'code', text: 'Ctrl Enter' },
      { kind: 'text', text: '), see ' },
      {
        kind: 'link',
        href: '/help/sales#booking',
        external: false,
        children: [
          { kind: 'text', text: 'the ' },
          { kind: 'em', children: [{ kind: 'text', text: 'guide' }] },
        ],
      },
      { kind: 'text', text: '.' },
    ]);
  });

  it('keeps ** inside code literal', () => {
    expect(parseInline('`a **b**`')).toEqual([{ kind: 'code', text: 'a **b**' }]);
  });

  it('shows unsafe links as plain text', () => {
    for (const href of [
      'javascript:alert',
      'data:text/html,x',
      '//evil.example',
      'http://plain.example',
      'help/x',
    ]) {
      expect(parseInline(`[click](${href})`)).toEqual([{ kind: 'text', text: 'click' }]);
    }
    // A ) inside the target ends it early: still no link.
    expect(parseInline('[x](javascript:alert(1))').some((n) => n.kind === 'link')).toBe(false);
  });
});

describe('safeHref', () => {
  it('allows app paths, anchors, https and mailto', () => {
    expect(safeHref('/real-estate/collections/new')).toEqual({
      href: '/real-estate/collections/new',
      external: false,
    });
    expect(safeHref('#year-end')).toEqual({ href: '#year-end', external: false });
    expect(safeHref('https://example.com/a')).toEqual({
      href: 'https://example.com/a',
      external: true,
    });
    expect(safeHref('mailto:support@example.com')?.external).toBe(true);
    expect(safeHref('/\\evil')).toBeNull();
  });
});

describe('Markdown', () => {
  it('renders elements, never raw HTML', () => {
    const blocks = parseMarkdown(
      '# T\n\n<script>alert(1)</script> and <b>bold</b>\n\n[bad](javascript:alert(1)) [ok](https://example.com) [app](/help)\n\n## S {#s}\n\n| a |\n|---|\n| b |',
    );
    const { container } = render(<Markdown blocks={blocks} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    const links = [...container.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://example.com', '/help']);
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.querySelector('h2#s')).not.toBeNull();
    expect(container.querySelector('th')?.getAttribute('scope')).toBe('col');
  });

  it('can leave the title out', () => {
    const { container } = render(<Markdown blocks={parseMarkdown('# T\n\nx')} skipTitle />);
    expect(container.querySelector('h1')).toBeNull();
  });
});

describe('helpForPath', () => {
  it('links a screen to its guide section, longest match first', () => {
    expect(helpForPath('/')).toBe('/help/getting-started#home');
    expect(helpForPath('/real-estate/collections/new')).toBe('/help/collections#receive-payment');
    expect(helpForPath('/real-estate/sales/123')).toBe('/help/after-sale#sale-360');
    expect(helpForPath('/crm/capture-keys')).toBe('/help/crm#web-capture');
    expect(helpForPath('/crm/leads')).toBe('/help/crm');
    expect(helpForPath('/e/accounting/voucher/abc')).toBe('/help/accounting#vouchers');
    expect(helpForPath('/e/inventory/item')).toBe('/help/lists-and-forms');
    expect(helpForPath('/hr/payroll/runs')).toBeNull();
  });
});

describe('guideVisible', () => {
  it('shows a guide when the menu has its screens', () => {
    const crm = HELP_GUIDES.find((g) => g.slug === 'crm');
    const start = HELP_GUIDES.find((g) => g.slug === 'getting-started');
    if (!crm || !start) throw new Error('guides missing');
    expect(guideVisible(crm, ['/crm/leads'])).toBe(true);
    expect(guideVisible(crm, ['/real-estate/availability'])).toBe(false);
    expect(guideVisible(start, [])).toBe(true);
  });
});

function links(blocks: readonly Block[]): string[] {
  const fromInline = (nodes: readonly Inline[]): string[] =>
    nodes.flatMap((n) =>
      n.kind === 'link'
        ? [n.href, ...fromInline(n.children)]
        : n.kind === 'strong' || n.kind === 'em'
          ? fromInline(n.children)
          : [],
    );
  return blocks.flatMap((b) => {
    switch (b.kind) {
      case 'heading':
      case 'paragraph':
        return fromInline(b.children);
      case 'list':
        return b.items.flatMap(fromInline);
      case 'table':
        return [...b.head, ...b.rows.flat()].flatMap(fromInline);
      case 'note':
        return links(b.children);
      default:
        return [];
    }
  });
}

describe('the guides', () => {
  it('every file belongs to a guide (no stray pages)', async () => {
    const slugs = new Set(HELP_GUIDES.map((g) => g.slug));
    for (const locale of ['en', 'bn']) {
      const files = (await readdir(path.join(HELP_DIR, locale))).filter((f) => f.endsWith('.md'));
      expect(files.map((f) => f.replace(/\.md$/, '')).sort()).toEqual([...slugs].sort());
    }
  });

  it.each(HELP_GUIDES.map((g) => g.slug))(
    '%s: English and Bangla with the same sections',
    async (slug) => {
      const en = await loadGuide('en', slug);
      const bn = await loadGuide('bn', slug);
      expect(en?.locale).toBe('en');
      expect(bn?.locale).toBe('bn');
      if (!en || !bn) return;
      expect(en.title).not.toBe('');
      expect(en.summary).not.toBe('');
      expect(bn.title).not.toBe(en.title);
      expect(bn.summary).not.toBe(en.summary);
      const ids = headingIds(en.blocks);
      expect(new Set(ids).size).toBe(ids.length);
      expect(headingIds(bn.blocks)).toEqual(ids);
      // Every section has an id (stable anchors for "Help for this screen").
      expect(en.sections.length).toBe(
        en.blocks.filter((b) => b.kind === 'heading' && b.level === 2).length,
      );
      // Links: anchors on this page, other guides (and their sections), or app screens.
      for (const guide of [en, bn]) {
        for (const href of links(guide.blocks)) {
          if (href.startsWith('#')) expect(ids).toContain(href.slice(1));
          const m = /^\/help\/([^#]+)(?:#(.+))?$/.exec(href);
          if (m) {
            const target = await loadGuide('en', m[1] ?? '');
            expect(target, href).not.toBeNull();
            if (m[2] && target) expect(headingIds(target.blocks)).toContain(m[2]);
          }
        }
      }
    },
  );

  it('every screen link points at a section that exists', async () => {
    for (const target of SCREEN_HELP_TARGETS) {
      const guide = await loadGuide('en', target.slug);
      expect(guide, target.path).not.toBeNull();
      if (target.anchor && guide)
        expect(headingIds(guide.blocks), target.path).toContain(target.anchor);
    }
  });

  it('a slug that is not a guide reads nothing', async () => {
    expect(await loadGuide('en', '../../package')).toBeNull();
    expect(await loadGuide('en', 'nope')).toBeNull();
  });

  it('outline: title, first paragraph and the ## sections', () => {
    expect(outline(parseMarkdown('# A\n\nB c.\n\n## D {#d}\n\nx\n\n## E\n\ny'))).toEqual({
      title: 'A',
      summary: 'B c.',
      sections: [{ id: 'd', title: 'D' }],
    });
  });
});
