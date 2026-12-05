// Form designer model (P3-09): pure operations on a form layout — place, move (also by keyboard:
// one step up/down, crossing section and tab boundaries), move to a section, duplicate, remove,
// add tabs/sections — and building the `FormDefinition` the `putForm` operation carries. Empty
// sections and tabs are allowed while designing and dropped when saving (the schema needs ≥ 1).
import type { FormDefinitionInput, FormItem } from '@nexus/core-metadata';

export type Layout = FormDefinitionInput;
export type Tab = Layout['layout']['tabs'][number];
export type Section = Tab['sections'][number];

/** Where an item sits. */
export interface Pos {
  tab: number;
  section: number;
  item: number;
}

export const itemAt = (f: Layout, p: Pos): FormItem | undefined =>
  f.layout.tabs[p.tab]?.sections[p.section]?.items[p.item] as FormItem | undefined;

/** A short id for an item (fields by key, others by kind + position). */
export function itemId(item: FormItem, p: Pos): string {
  if ('field' in item) return `field:${item.field}`;
  if ('childTable' in item) return `table:${item.childTable}`;
  if ('component' in item) return `component:${item.component}:${p.tab}.${p.section}.${p.item}`;
  return `note:${p.tab}.${p.section}.${p.item}`;
}

/** Field keys placed on the form (fields and child tables). */
export function placedFields(f: Layout): Set<string> {
  const out = new Set<string>();
  for (const t of f.layout.tabs)
    for (const s of t.sections)
      for (const i of s.items) {
        if ('field' in i) out.add(i.field);
        if ('childTable' in i) out.add(i.childTable);
      }
  return out;
}

const withSections = (f: Layout, tab: number, fn: (sections: Section[]) => Section[]): Layout => ({
  ...f,
  layout: {
    ...f.layout,
    tabs: f.layout.tabs.map((t, i) => (i === tab ? { ...t, sections: fn(t.sections) } : t)),
  },
});

const withItems = (
  f: Layout,
  tab: number,
  section: number,
  fn: (items: FormItem[]) => FormItem[],
): Layout =>
  withSections(f, tab, (sections) =>
    sections.map((s, i) => (i === section ? { ...s, items: fn(s.items as FormItem[]) } : s)),
  );

export function removeItem(f: Layout, p: Pos): Layout {
  return withItems(f, p.tab, p.section, (items) => items.filter((_, i) => i !== p.item));
}

/** Inserts at `p` (item index may equal the length = append). */
export function insertItem(f: Layout, p: Pos, item: FormItem): Layout {
  return withItems(f, p.tab, p.section, (items) => [
    ...items.slice(0, p.item),
    item,
    ...items.slice(p.item),
  ]);
}

/** Moves an item to `to` (index counted before removal; same-section moves adjust). */
export function moveItem(f: Layout, from: Pos, to: Pos): { form: Layout; at: Pos } {
  const item = itemAt(f, from);
  if (!item) return { form: f, at: from };
  const removed = removeItem(f, from);
  let index = to.item;
  if (from.tab === to.tab && from.section === to.section && from.item < to.item) index -= 1;
  const at = { tab: to.tab, section: to.section, item: Math.max(0, index) };
  return { form: insertItem(removed, at, item), at };
}

/** Sections in reading order across tabs. */
function flatSections(f: Layout): { tab: number; section: number }[] {
  return f.layout.tabs.flatMap((t, ti) => t.sections.map((_, si) => ({ tab: ti, section: si })));
}

/**
 * One keyboard step: up/down within the section; past an end it continues at the end of the
 * previous section / start of the next one (also across tabs). Null when it can't move.
 */
export function stepItem(f: Layout, p: Pos, dir: -1 | 1): { form: Layout; at: Pos } | null {
  const section = f.layout.tabs[p.tab]!.sections[p.section]!;
  const target = p.item + dir;
  if (target >= 0 && target < section.items.length) {
    const item = itemAt(f, p)!;
    const without = removeItem(f, p);
    const at = { ...p, item: target };
    return { form: insertItem(without, at, item), at };
  }
  const order = flatSections(f);
  const idx = order.findIndex((s) => s.tab === p.tab && s.section === p.section);
  const next = order[idx + dir];
  if (!next) return null;
  const item = itemAt(f, p)!;
  const without = removeItem(f, p);
  const length = without.layout.tabs[next.tab]!.sections[next.section]!.items.length;
  const at = { ...next, item: dir === 1 ? 0 : length };
  return { form: insertItem(without, at, item), at };
}

/** Moves to the end of another section ("Move to…"). */
export function moveToSection(
  f: Layout,
  p: Pos,
  tab: number,
  section: number,
): { form: Layout; at: Pos } {
  const length = f.layout.tabs[tab]!.sections[section]!.items.length;
  return moveItem(f, p, { tab, section, item: length });
}

/** Duplicates notes and components (a field can be placed only once). */
export function duplicateItem(f: Layout, p: Pos): Layout | null {
  const item = itemAt(f, p);
  if (!item || 'field' in item || 'childTable' in item) return null;
  return insertItem(f, { ...p, item: p.item + 1 }, structuredClone(item));
}

export function updateItem(f: Layout, p: Pos, fn: (item: FormItem) => FormItem): Layout {
  return withItems(f, p.tab, p.section, (items) => items.map((x, i) => (i === p.item ? fn(x) : x)));
}

const uniqueKey = (taken: string[], base: string) => {
  let n = taken.length + 1;
  while (taken.includes(`${base}_${n}`)) n++;
  return `${base}_${n}`;
};

export function addSection(
  f: Layout,
  tab: number,
  label?: { en: string; bn?: string | undefined },
): Layout {
  const keys = f.layout.tabs.flatMap((t) => t.sections.map((s) => s.key));
  return withSections(f, tab, (sections) => [
    ...sections,
    { key: uniqueKey(keys, 'section'), columns: 2, items: [], ...(label ? { label } : {}) },
  ]);
}

export function addTab(f: Layout, label: { en: string; bn?: string | undefined }): Layout {
  const keys = f.layout.tabs.map((t) => t.key);
  const sectionKeys = f.layout.tabs.flatMap((t) => t.sections.map((s) => s.key));
  return {
    ...f,
    layout: {
      ...f.layout,
      tabs: [
        ...f.layout.tabs,
        {
          key: uniqueKey(keys, 'tab'),
          label,
          sections: [{ key: uniqueKey(sectionKeys, 'section'), columns: 2, items: [] }],
        },
      ],
    },
  };
}

export function updateSection(
  f: Layout,
  tab: number,
  section: number,
  fn: (s: Section) => Section,
): Layout {
  return withSections(f, tab, (sections) => sections.map((s, i) => (i === section ? fn(s) : s)));
}

export function updateTab(f: Layout, tab: number, fn: (t: Tab) => Tab): Layout {
  return {
    ...f,
    layout: { ...f.layout, tabs: f.layout.tabs.map((t, i) => (i === tab ? fn(t) : t)) },
  };
}

/** Removes a section; its items move to the previous section of the tab (or the next one). */
export function removeSection(f: Layout, tab: number, section: number): Layout {
  const sections = f.layout.tabs[tab]!.sections;
  const items = sections[section]!.items;
  const heir = section > 0 ? section - 1 : sections.length > 1 ? 1 : -1;
  let out = f;
  if (heir >= 0 && items.length) {
    out = withItems(out, tab, heir, (list) => [...list, ...(items as FormItem[])]);
  }
  return withSections(out, tab, (list) => list.filter((_, i) => i !== section));
}

export function removeTab(f: Layout, tab: number): Layout {
  if (f.layout.tabs.length <= 1) return f;
  const moved = f.layout.tabs[tab]!.sections;
  const heir = tab > 0 ? tab - 1 : 1;
  const tabs = f.layout.tabs.map((t, i) =>
    i === heir ? { ...t, sections: [...t.sections, ...moved] } : t,
  );
  return { ...f, layout: { ...f.layout, tabs: tabs.filter((_, i) => i !== tab) } };
}

/** The definition to save: empty sections and tabs dropped, colSpan clamped to the section. */
export function toDefinition(f: Layout): Layout {
  const tabs = f.layout.tabs
    .map((t) => ({
      ...t,
      sections: t.sections
        .filter((s) => s.items.length > 0)
        .map((s) => ({
          ...s,
          items: (s.items as FormItem[]).map((i) =>
            'colSpan' in i && i.colSpan && i.colSpan > s.columns ? { ...i, colSpan: s.columns } : i,
          ),
        })),
    }))
    .filter((t) => t.sections.length > 0);
  return { ...f, layout: { tabs } };
}

/** A new form for an entity: one tab, one section with the required fields (in order). */
export function newForm(
  key: string,
  entity: string,
  label: { en: string; bn?: string | undefined },
  fields: { key: string; required?: unknown; system?: boolean | undefined; type: string }[],
  tabLabel: { en: string; bn?: string | undefined },
): Layout {
  const required = fields.filter(
    (f) => f.required === true && !['formula', 'rollup', 'table'].includes(f.type),
  );
  return {
    key,
    entity,
    label,
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: tabLabel,
          sections: [
            {
              key: 'main',
              columns: 2,
              items: required.map((f) => ({ field: f.key })),
            },
          ],
        },
      ],
    },
    actions: [],
  };
}
