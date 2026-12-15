'use client';
// Unit availability grid (docs/wireframes/re-availability-grid.md, P5-04; 14 §5 "grid / map"):
// one project's buildings as floor × column grids, coloured by unit status with the status text
// in every cell; filters (type, size, facing, price) and legend toggles (status) with counts;
// zoom; an ARIA grid with arrow-key navigation; a side panel with the price breakdown and the
// unit actions (hold, release, block, unblock). Phones get a list by floor that starts on
// "Available". The grid refetches every 60 s; a lost race (409) refreshes it in place.
import { AVAILABILITY_DATA_MARK, useAvailability, useRealEstateProjects } from '@nexus/api-client';
import {
  type AvailabilityResponse,
  type AvailabilityUnit,
  FACINGS,
  UNIT_STATUSES,
  UNIT_TYPES,
  type UnitStatus,
} from '@nexus/contracts';
import { formatDateTime, formatNumber, moneyAccessibleText } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  cn,
  EmptyState,
  ErrorState,
  Input,
  MoneyText,
  NativeSelect,
  PageHeader,
  Sheet,
  SheetContent,
  Skeleton,
  StatusBadge,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  type KeyboardEvent,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { adminErrorMessage } from '../admin/common';
import { ProjectChoicePicker, useProjectChoice } from '../projects/project-choice';
import { useOnline } from '../shell/use-online';
import {
  activeFilterCount,
  availableByBuilding,
  buildingGrid,
  facingKey,
  facingText,
  type GridFilters,
  matches,
  moveFocus,
  NO_FILTERS,
  statusCounts,
  statusKey,
  statusTone,
  type Zoom,
  ZOOMS,
} from './availability-model';
import { UnitPanel } from './UnitPanel';

const ZOOM_STORAGE = 'nexus.re.grid.zoom';
const CELL_WIDTH: Record<Zoom, string> = {
  75: 'w-16 text-[11px]',
  100: 'w-24 text-xs',
  125: 'w-28 text-sm',
  150: 'w-36 text-sm',
};

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (on) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', on);
      return () => m.removeEventListener('change', on);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

// Zoom is remembered on this device (wireframe §4); `storage` keeps other tabs in step.
const ZOOM_EVENT = 'nexus:re-grid-zoom';
function readZoom(): Zoom {
  const saved = Number(window.localStorage.getItem(ZOOM_STORAGE));
  return (ZOOMS as readonly number[]).includes(saved) ? (saved as Zoom) : 100;
}
function useZoom(): [Zoom, (step: 1 | -1) => void] {
  const zoom = useSyncExternalStore<Zoom>(
    (on) => {
      window.addEventListener('storage', on);
      window.addEventListener(ZOOM_EVENT, on);
      return () => {
        window.removeEventListener('storage', on);
        window.removeEventListener(ZOOM_EVENT, on);
      };
    },
    readZoom,
    () => 100,
  );
  const change = (step: 1 | -1) => {
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + step))]!;
    window.localStorage.setItem(ZOOM_STORAGE, String(next));
    window.dispatchEvent(new Event(ZOOM_EVENT));
  };
  return [zoom, change];
}

/** Phones start on "Available" (the field task is finding one to offer); one tap clears it. */
const PHONE_DEFAULT: GridFilters = { ...NO_FILTERS, statuses: ['available'] };

export interface AvailabilityGridProps {
  /** Deep link `/real-estate/projects/:id/availability`. */
  projectId?: string;
  /** `?building=` (code or id). */
  building?: string;
}

export function AvailabilityGrid({
  projectId: linked,
  building: linkedBuilding,
}: AvailabilityGridProps) {
  const { t, locale } = useI18n();
  const projects = useRealEstateProjects();
  const pathname = usePathname();
  // The deep link `/real-estate/projects/:id/availability` keeps its form when switching.
  const onProjectRoute = /^\/real-estate\/projects\/[^/]+\/availability/.test(pathname);
  const choice = useProjectChoice(projects.data, {
    linked,
    dropParams: ['building'],
    ...(onProjectRoute
      ? { hrefFor: (id: string) => `/real-estate/projects/${id}/availability` }
      : {}),
  });
  const projectId = choice.projectId;
  const grid = useAvailability(projectId);
  const online = useOnline();
  const phone = useMediaQuery('(max-width: 767px)');
  const wide = useMediaQuery('(min-width: 1024px)');
  // null until the user touches a filter: the default then depends on the screen size.
  const [chosen, setChosen] = useState<GridFilters | null>(null);
  const filters = chosen ?? (phone ? PHONE_DEFAULT : NO_FILTERS);
  const setFilters = (next: GridFilters | ((f: GridFilters) => GridFilters)) =>
    setChosen((prev) => {
      const base = prev ?? (phone ? PHONE_DEFAULT : NO_FILTERS);
      return typeof next === 'function' ? next(base) : next;
    });
  const [buildingId, setBuildingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, changeZoom] = useZoom();
  const filterId = useId();
  const returnFocus = useRef<HTMLElement | null>(null);

  const data = grid.data;
  const buildings = data?.buildings ?? [];
  const activeBuilding =
    buildings.find((b) => b.id === buildingId) ??
    buildings.find((b) => b.id === linkedBuilding || b.code === linkedBuilding) ??
    buildings[0] ??
    null;
  const unit = data?.units.find((u) => u.id === selected) ?? null;
  const counts = useMemo(
    () =>
      statusCounts(
        (data?.units ?? []).filter((u) => u.buildingId === activeBuilding?.id),
        filters,
      ),
    [data, activeBuilding?.id, filters],
  );
  const tabCounts = useMemo(
    () => (data ? availableByBuilding(data, filters) : {}),
    [data, filters],
  );
  const set = (patch: Partial<GridFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const toggleStatus = (s: UnitStatus) =>
    setFilters((f) => ({
      ...f,
      statuses: f.statuses.includes(s) ? f.statuses.filter((x) => x !== s) : [...f.statuses, s],
    }));
  const statusLabel = (s: UnitStatus) => t(`re.status.${statusKey(s)}`);

  const open = (u: AvailabilityUnit) => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setSelected(u.id);
  };
  const close = useCallback(() => {
    setSelected(null);
    requestAnimationFrame(() => returnFocus.current?.focus());
  }, []);

  const updated = grid.dataUpdatedAt
    ? formatDateTime(new Date(grid.dataUpdatedAt), { locale })
    : null;
  const project = data?.project ?? projects.data?.find((p) => p.id === projectId) ?? null;
  const projectName = project ? (locale === 'bn' && project.nameBn) || project.name : '';

  const panel = unit ? (
    <UnitPanel
      unit={unit}
      floorLabel={activeBuilding?.floors.find((f) => f.id === unit.floorId)?.label ?? null}
      holdHours={data!.holdHours}
      holdMaxHours={data!.holdMaxHours}
      online={online}
      onClose={close}
    />
  ) : null;

  if (projects.isPending || (projects.data?.length && !choice.ready))
    return <GridSkeleton title={t('re.grid.title')} />;
  if (projects.error)
    return (
      <ErrorState
        title={t('state.error.title')}
        description={adminErrorMessage(projects.error, t)}
        retryLabel={t('state.error.retry')}
        onRetry={() => void projects.refetch()}
        headingLevel={2}
      />
    );
  if (!projects.data.length)
    return (
      <div className="mx-auto flex max-w-7xl flex-col gap-4">
        <PageHeader title={t('re.grid.title')} />
        <EmptyState
          headingLevel={2}
          title={t('re.grid.noProjects')}
          description={t('re.grid.noProjectsHint')}
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/e/real_estate/project">{t('re.grid.openProjects')}</Link>
            </Button>
          }
        />
      </div>
    );

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-3 print:max-w-none">
      <PageHeader
        title={projectName ? t('re.grid.titleFor', { project: projectName }) : t('re.grid.title')}
        description={updated ? t('re.grid.updated', { time: updated }) : t('re.grid.description')}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <ProjectChoicePicker
              id={`${filterId}-project`}
              projects={projects.data}
              choice={{
                ...choice,
                choose: (id) => {
                  setBuildingId(null);
                  setSelected(null);
                  choice.choose(id);
                },
              }}
            />
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              {t('re.grid.print')}
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link href="/e/real_estate/unit">{t('re.grid.asList')}</Link>
            </Button>
          </div>
        }
      />

      {!online ? (
        <p
          role="status"
          className="rounded-card border border-warning/40 bg-warning-subtle px-3 py-2 text-sm text-warning-subtle-foreground"
        >
          {t('re.grid.offline')}
        </p>
      ) : null}

      {grid.error && !data ? (
        <ErrorState
          title={t('state.error.title')}
          description={adminErrorMessage(grid.error, t)}
          retryLabel={t('state.error.retry')}
          onRetry={() => void grid.refetch()}
          headingLevel={2}
        />
      ) : !data ? (
        <GridSkeleton />
      ) : !buildings.length ? (
        <EmptyState
          headingLevel={2}
          title={t('re.grid.noBuildings')}
          description={t('re.grid.noBuildingsHint')}
        />
      ) : (
        <>
          <div
            role="tablist"
            aria-label={t('re.grid.buildings')}
            className="flex flex-wrap gap-1 border-b print:hidden"
          >
            {buildings.map((b) => {
              const on = b.id === activeBuilding?.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  tabIndex={on ? 0 : -1}
                  onClick={() => {
                    setBuildingId(b.id);
                    setSelected(null);
                  }}
                  onKeyDown={(e) => {
                    const i = buildings.findIndex((x) => x.id === b.id);
                    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                    if (!step) return;
                    e.preventDefault();
                    const next = buildings[(i + step + buildings.length) % buildings.length]!;
                    setBuildingId(next.id);
                    requestAnimationFrame(() =>
                      document.getElementById(`${filterId}-tab-${next.id}`)?.focus(),
                    );
                  }}
                  id={`${filterId}-tab-${b.id}`}
                  className={cn(
                    '-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring',
                    on
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {b.name}{' '}
                  <span className="text-xs text-muted-foreground">
                    ·{' '}
                    {t('re.grid.availableCount', {
                      count: formatNumber(tabCounts[b.id] ?? 0, { locale }),
                    })}
                  </span>
                </button>
              );
            })}
          </div>

          <Filters
            id={filterId}
            filters={filters}
            set={set}
            phone={phone}
            zoom={zoom}
            changeZoom={changeZoom}
          />

          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label={t('re.grid.legend')}
          >
            {UNIT_STATUSES.map((s) => {
              const on = filters.statuses.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleStatus(s)}
                  className={cn(
                    'rounded-md border px-1 py-0.5 focus-visible:outline-2 focus-visible:outline-ring',
                    on ? 'border-foreground' : 'border-transparent',
                  )}
                >
                  <StatusBadge tone={statusTone(s)}>
                    {statusLabel(s)} {formatNumber(counts[s], { locale })}
                  </StatusBadge>
                </button>
              );
            })}
          </div>

          {activeBuilding ? (
            <BuildingView
              data={data}
              buildingId={activeBuilding.id}
              filters={filters}
              zoom={zoom}
              phone={phone}
              selected={selected}
              onOpen={open}
              onClear={() => setFilters(NO_FILTERS)}
              panel={wide && !phone ? panel : null}
            />
          ) : null}
        </>
      )}

      {!wide || phone ? (
        <Sheet open={!!unit} onOpenChange={(o) => !o && close()}>
          <SheetContent
            closeLabel={t('shell.nav.close')}
            className="w-full overflow-y-auto sm:max-w-md"
          >
            {panel}
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}

function GridSkeleton({ title }: { title?: string }) {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="mx-auto flex w-full max-w-7xl flex-col gap-3">
      {title ? <PageHeader title={title} /> : null}
      <Skeleton className="h-9 w-72" />
      <div className="grid grid-cols-5 gap-1">
        {Array.from({ length: 40 }, (_, i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
      <span className="sr-only">{t('state.loading')}</span>
    </div>
  );
}

function Filters({
  id,
  filters,
  set,
  phone,
  zoom,
  changeZoom,
}: {
  id: string;
  filters: GridFilters;
  set: (patch: Partial<GridFilters>) => void;
  phone: boolean;
  zoom: Zoom;
  changeZoom: (step: 1 | -1) => void;
}) {
  const { t, locale } = useI18n();
  const [shown, setShown] = useState(false);
  const n = activeFilterCount(filters);
  const label = (key: string, text: string) => (
    <label htmlFor={`${id}-${key}`} className="text-xs text-muted-foreground">
      {text}
    </label>
  );
  const body = (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        {label('type', t('re.grid.type'))}
        <NativeSelect
          id={`${id}-type`}
          className="w-36"
          value={filters.unitType}
          onChange={(e) => set({ unitType: e.target.value })}
        >
          <option value="">{t('re.grid.any')}</option>
          {UNIT_TYPES.map((u) => (
            <option key={u} value={u}>
              {t(`re.unitType.${u}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1">
        {label('min', t('re.grid.sizeFrom'))}
        <Input
          id={`${id}-min`}
          inputMode="decimal"
          className="w-24"
          value={filters.minSft}
          onChange={(e) => set({ minSft: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        {label('max', t('re.grid.sizeTo'))}
        <Input
          id={`${id}-max`}
          inputMode="decimal"
          className="w-24"
          value={filters.maxSft}
          onChange={(e) => set({ maxSft: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        {label('facing', t('re.grid.facing'))}
        <NativeSelect
          id={`${id}-facing`}
          className="w-32"
          value={filters.facing}
          onChange={(e) => set({ facing: e.target.value })}
        >
          <option value="">{t('re.grid.any')}</option>
          {FACINGS.map((f) => (
            <option key={f} value={f}>
              {t(`re.facing.${facingKey(f)!}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1">
        {label('price', t('re.grid.maxPrice'))}
        <Input
          id={`${id}-price`}
          inputMode="decimal"
          className="w-32"
          value={filters.maxPrice}
          onChange={(e) => set({ maxPrice: e.target.value })}
        />
      </div>
      <Button size="sm" variant="ghost" disabled={!n} onClick={() => set(NO_FILTERS)}>
        {t('re.grid.clearAll')}
      </Button>
      <div className="ms-auto flex items-center gap-1" role="group" aria-label={t('re.grid.zoom')}>
        <Button
          size="sm"
          variant="outline"
          aria-label={t('re.grid.zoomOut')}
          disabled={zoom === ZOOMS[0]}
          onClick={() => changeZoom(-1)}
        >
          −
        </Button>
        <span className="w-12 text-center text-sm tabular-nums" aria-live="polite">
          {formatNumber(zoom, { locale })}%
        </span>
        <Button
          size="sm"
          variant="outline"
          aria-label={t('re.grid.zoomIn')}
          disabled={zoom === ZOOMS[ZOOMS.length - 1]}
          onClick={() => changeZoom(1)}
        >
          +
        </Button>
      </div>
    </div>
  );
  if (!phone) return <div className="print:hidden">{body}</div>;
  return (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        variant="outline"
        aria-expanded={shown}
        onClick={() => setShown((s) => !s)}
        className="self-start"
      >
        {n ? t('re.grid.filtersN', { count: formatNumber(n, { locale }) }) : t('re.grid.filters')}
      </Button>
      {shown ? body : null}
    </div>
  );
}

function BuildingView({
  data,
  buildingId,
  filters,
  zoom,
  phone,
  selected,
  onOpen,
  onClear,
  panel,
}: {
  data: AvailabilityResponse;
  buildingId: string;
  filters: GridFilters;
  zoom: Zoom;
  phone: boolean;
  selected: string | null;
  onOpen: (u: AvailabilityUnit) => void;
  onClear: () => void;
  panel: React.ReactNode;
}) {
  const { t } = useI18n();
  const layout = useMemo(() => buildingGrid(data, buildingId), [data, buildingId]);
  const any =
    layout.floors.some((f) => f.cells.some((c) => c && matches(c, filters))) ||
    layout.loose.some((u) => matches(u, filters));
  const noMatch =
    !any && (layout.floors.some((f) => f.cells.some(Boolean)) || layout.loose.length > 0);

  const banner = noMatch ? (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-card border bg-muted px-3 py-2 text-sm"
    >
      {t('re.grid.noMatch')}
      <Button size="sm" variant="outline" onClick={onClear}>
        {t('re.grid.clearFilters')}
      </Button>
    </div>
  ) : null;

  if (phone)
    return (
      <>
        {banner}
        <PhoneList layout={layout} filters={filters} onOpen={onOpen} />
      </>
    );

  return (
    <>
      {banner}
      {!layout.columns.length ? (
        <EmptyState
          headingLevel={2}
          title={t('re.grid.noUnits')}
          description={t('re.grid.noUnitsHint')}
        />
      ) : (
        <div className="flex items-start gap-3">
          <UnitMatrix
            layout={layout}
            filters={filters}
            zoom={zoom}
            selected={selected}
            onOpen={onOpen}
          />
          {panel ? (
            <aside
              aria-label={t('re.panel.label')}
              className="sticky top-4 w-80 shrink-0 rounded-card border bg-card p-4 print:hidden"
            >
              {panel}
            </aside>
          ) : null}
        </div>
      )}
      {layout.loose.length ? (
        <section aria-label={t('re.grid.otherUnits')} className="flex flex-wrap gap-2">
          {layout.loose.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => onOpen(u)}
              className={cn('rounded-md', !matches(u, filters) && 'opacity-40')}
            >
              <StatusBadge tone={statusTone(u.status)}>
                {u.code} · {t(`re.status.${statusKey(u.status)}`)}
              </StatusBadge>
            </button>
          ))}
        </section>
      ) : null}
    </>
  );
}

/**
 * The ARIA grid: one tab stop (roving tabindex), arrows move, Home/End row ends, PageUp/Down
 * five floors, Enter/Space opens the panel. Render time of a new data set is written to
 * `data-render-ms` and a Performance mark (P5-04 AC: 500 units < 1 s).
 */
function UnitMatrix({
  layout,
  filters,
  zoom,
  selected,
  onOpen,
}: {
  layout: ReturnType<typeof buildingGrid>;
  filters: GridFilters;
  zoom: Zoom;
  selected: string | null;
  onOpen: (u: AvailabilityUnit) => void;
}) {
  const { t, locale } = useI18n();
  const [focus, setFocus] = useState({ row: 0, col: 0 });
  const table = useRef<HTMLTableElement>(null);
  // Time from the data arriving (mark set by useAvailability) to the grid on screen.
  useLayoutEffect(() => {
    if (!performance.getEntriesByName(AVAILABILITY_DATA_MARK).length) return;
    performance.mark('re.grid.rendered');
    const m = performance.measure('re.grid.render', AVAILABILITY_DATA_MARK, 're.grid.rendered');
    table.current?.setAttribute('data-render-ms', m.duration.toFixed(1));
    performance.clearMarks(AVAILABILITY_DATA_MARK);
  }, [layout]);

  const rows = layout.floors.length;
  const cols = layout.columns.length;
  const at = { row: Math.min(focus.row, rows - 1), col: Math.min(focus.col, cols - 1) };
  const focusCell = (row: number, col: number) => {
    setFocus({ row, col });
    // Every cell is in the DOM already: focus now, so fast key repeats aren't lost.
    table.current?.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLElement>, row: number, col: number) => {
    const u = layout.floors[row]?.cells[col];
    if ((e.key === 'Enter' || e.key === ' ') && u) {
      e.preventDefault();
      onOpen(u);
      return;
    }
    const next = moveFocus(e.key, { row, col }, { rows, cols });
    if (!next) return;
    e.preventDefault();
    focusCell(next.row, next.col);
  };
  const sft = t('re.grid.sft');

  return (
    <div
      className="min-w-0 flex-1 overflow-auto rounded-card border print:overflow-visible"
      // The grid scrolls; keyboard users reach it through its own cells (one tab stop).
    >
      <table
        ref={table}
        role="grid"
        aria-label={t('re.grid.gridLabel')}
        aria-rowcount={rows + 1}
        aria-colcount={cols + 1}
        className="border-separate border-spacing-1"
        data-testid="unit-grid"
      >
        <thead>
          <tr>
            <th
              scope="col"
              className="sticky left-0 z-10 bg-background px-2 text-start text-xs text-muted-foreground"
            >
              {t('re.grid.floor')}
            </th>
            {layout.columns.map((c) => (
              <th key={c} scope="col" className="px-2 text-xs font-medium text-muted-foreground">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {layout.floors.map((f, r) => (
            <tr key={f.id}>
              <th
                scope="row"
                className="sticky left-0 z-10 bg-background px-2 text-start text-xs font-medium tabular-nums"
              >
                {f.label}
              </th>
              {f.cells.map((u, c) => {
                const tabbable = r === at.row && c === at.col;
                if (!u)
                  return (
                    <td
                      key={c}
                      role="gridcell"
                      data-row={r}
                      data-col={c}
                      tabIndex={tabbable ? 0 : -1}
                      onKeyDown={(e) => onKey(e, r, c)}
                      onFocus={() => setFocus({ row: r, col: c })}
                      aria-label={t('re.grid.emptyCell', {
                        floor: f.label,
                        column: layout.columns[c]!,
                      })}
                      className={cn(
                        CELL_WIDTH[zoom],
                        'h-12 rounded-md border border-dashed focus-visible:outline-2 focus-visible:outline-ring',
                      )}
                    />
                  );
                const hit = matches(u, filters);
                const status = t(`re.status.${statusKey(u.status)}`);
                const short = t(`re.statusShort.${statusKey(u.status)}`);
                const shown = zoom === 75 ? short : status;
                const sizeShown = zoom >= 125 && !!u.sizeSft;
                const size = u.sizeSft
                  ? formatNumber(u.sizeSft, { locale, maximumFractionDigits: 0 })
                  : null;
                // The cell's name is its visible text plus these details (screen readers only),
                // so the visible words always start the name.
                const details = [
                  shown !== status ? status : null,
                  t('re.grid.floorN', { floor: f.label }),
                  size && !sizeShown ? `${size} ${t('re.grid.squareFeet')}` : null,
                  u.total !== '0.00' ? moneyAccessibleText(u.total, { locale }) : null,
                  u.ownership === 'landowner' ? t('re.grid.landownerShare') : null,
                  hit ? null : t('re.grid.filteredOut'),
                ].filter(Boolean);
                return (
                  <td
                    key={u.id}
                    role="gridcell"
                    data-row={r}
                    data-col={c}
                    data-status={u.status}
                    data-match={hit}
                    tabIndex={tabbable ? 0 : -1}
                    aria-selected={selected === u.id}
                    title={[u.code, status, ...details.slice(shown !== status ? 1 : 0)].join(', ')}
                    onClick={() => {
                      setFocus({ row: r, col: c });
                      onOpen(u);
                    }}
                    onKeyDown={(e) => onKey(e, r, c)}
                    onFocus={() => setFocus({ row: r, col: c })}
                    className={cn(
                      CELL_WIDTH[zoom],
                      'h-12 cursor-pointer rounded-md p-0 align-top focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                      selected === u.id && 'ring-2 ring-foreground',
                      !hit && 'opacity-30',
                    )}
                  >
                    <StatusBadge
                      tone={statusTone(u.status)}
                      dot={false}
                      className="flex h-full w-full flex-col items-start justify-start gap-0 rounded-md px-1.5 py-1 text-start"
                    >
                      <span className="font-semibold">{u.code}</span>{' '}
                      <span className="truncate">{shown}</span>
                      {sizeShown ? (
                        <span className="tabular-nums opacity-80">
                          {size} {sft}
                        </span>
                      ) : null}
                      <span className="sr-only">, {details.join(', ')}</span>
                    </StatusBadge>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones (< 768): floors as collapsible groups, units as cards (wireframe §2 "Phone"). */
function PhoneList({
  layout,
  filters,
  onOpen,
}: {
  layout: ReturnType<typeof buildingGrid>;
  filters: GridFilters;
  onOpen: (u: AvailabilityUnit) => void;
}) {
  const { t, locale } = useI18n();
  const floors = layout.floors
    .map((f) => ({
      ...f,
      units: f.cells.filter((u): u is AvailabilityUnit => !!u && matches(u, filters)),
    }))
    .filter((f) => f.units.length);
  const total = floors.reduce(
    (s, f) => s + f.units.filter((u) => u.status === 'available').length,
    0,
  );
  return (
    <div className="flex flex-col gap-2" data-testid="unit-list">
      <p className="text-sm text-muted-foreground">
        {t('re.grid.availableCount', { count: formatNumber(total, { locale }) })}
      </p>
      {floors.map((f) => {
        const available = f.units.filter((u) => u.status === 'available').length;
        return (
          <details key={f.id} open className="rounded-card border">
            <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
              {t('re.grid.floorN', { floor: f.label })} ·{' '}
              {t('re.grid.availableCount', { count: formatNumber(available, { locale }) })}
            </summary>
            <ul className="flex flex-col gap-2 p-2">
              {f.units.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(u)}
                    className="flex w-full flex-col gap-1 rounded-md border bg-card p-3 text-start focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{u.code}</span>
                      <StatusBadge tone={statusTone(u.status)}>
                        {t(`re.status.${statusKey(u.status)}`)}
                      </StatusBadge>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {[
                        u.sizeSft
                          ? `${formatNumber(u.sizeSft, { locale, maximumFractionDigits: 0 })} ${t('re.grid.sft')}`
                          : null,
                        u.facing ? facingText(t, u.facing) : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {u.total !== '0.00' ? (
                      <MoneyText amount={u.total} locale={locale} className="text-sm" />
                    ) : null}
                    {u.ownership === 'landowner' ? (
                      <Badge variant="secondary" className="self-start">
                        {t('re.grid.landownerShare')}
                      </Badge>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </div>
  );
}
