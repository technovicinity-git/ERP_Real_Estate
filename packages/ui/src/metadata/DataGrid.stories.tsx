import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo, useState } from 'react';

import { storyLocale } from '../stories/copy.js';
import { gridLabels, visitRows } from '../stories/grid-labels.js';
import { formLabels, siteVisit, siteVisitView } from '../stories/metadata-fixture.js';
import { DataGrid, type SortState } from './DataGrid.js';

const meta = { title: 'Metadata/DataGrid', component: DataGrid } satisfies Meta<typeof DataGrid>;
export default meta;
type Story = StoryObj<typeof meta>;

function Live({
  locale,
  count,
  pageSize: initialSize,
}: {
  locale: 'en' | 'bn';
  count: number;
  pageSize: number;
}) {
  const all = useMemo(() => visitRows(count), [count]);
  const [sort, setSort] = useState<SortState[]>([]);
  const [filters, setFilters] = useState<Record<string, unknown>>({});
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialSize);
  const filtered = all.filter(
    (r) =>
      (!filters['mode'] || r['mode'] === filters['mode']) &&
      String(r['visitor']).toLowerCase().includes(search.toLowerCase()),
  );
  const s = sort[0];
  const sorted = s
    ? [...filtered].sort(
        (a, b) => String(a[s.field]).localeCompare(String(b[s.field])) * (s.dir === 'asc' ? 1 : -1),
      )
    : filtered;
  return (
    <DataGrid
      entity={siteVisit}
      view={siteVisitView}
      rows={sorted.slice((page - 1) * pageSize, page * pageSize)}
      total={sorted.length}
      page={page}
      pageSize={pageSize}
      onPageChange={setPage}
      onPageSizeChange={setPageSize}
      sort={sort}
      onSortChange={setSort}
      quickFilters={filters}
      onQuickFiltersChange={setFilters}
      search={search}
      onSearchChange={setSearch}
      bulkActions={[
        {
          key: 'delete',
          label: locale === 'bn' ? 'মুছুন' : 'Delete',
          tone: 'destructive',
          run: () => undefined,
        },
      ]}
      onExport={() => undefined}
      locale={locale}
      labels={gridLabels[locale]}
      formLabels={formLabels[locale]}
    />
  );
}

const args = {
  entity: siteVisit,
  view: siteVisitView,
  rows: [],
  total: 0,
  page: 1,
  pageSize: 25,
  onPageChange: () => undefined,
  sort: [],
  onSortChange: () => undefined,
  quickFilters: {},
  onQuickFiltersChange: () => undefined,
  search: '',
  onSearchChange: () => undefined,
  locale: 'en' as const,
  labels: gridLabels.en,
  formLabels: formLabels.en,
};

export const Paged: Story = {
  args,
  render: (_a, { globals }) => <Live locale={storyLocale(globals)} count={240} pageSize={25} />,
};

/** 10,000 rows in one list: windowed rendering keeps scrolling smooth. */
export const TenThousandRows: Story = {
  args,
  render: (_a, { globals }) => (
    <Live locale={storyLocale(globals)} count={10_000} pageSize={10_000} />
  ),
};

export const Empty: Story = {
  args,
  render: (_a, { globals }) => <Live locale={storyLocale(globals)} count={0} pageSize={25} />,
};
