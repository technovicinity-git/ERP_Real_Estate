# 11 — Coding Standards

## 1. General
- TypeScript `strict: true`, `noUncheckedIndexedAccess: true`. No `any` (use `unknown` + Zod).
- ESLint (typescript-eslint, import order, no-floating-promises), Prettier (2 spaces, single quotes, 100 cols).
- File names: `kebab-case.ts`; React components `PascalCase.tsx`; one exported component per file.
- Functions small (< 50 lines preferred); services are classes or factory functions with injected deps (`ctx`, repos).
- No business logic in controllers or React components.
- Errors: throw typed `AppError(code, message, details)`; global handler maps to HTTP.
- Money: `decimal.js` via `packages/contracts/money.ts` (`money()`, `roundMoney()`, `sumMoney()`, `toMoneyString()`); rounding is half-up; never `+` on numbers for money; money functions never accept `number`.
- Dates: `date-fns` + `@date-fns/tz` via `packages/contracts/dates.ts` (`todayIn()`, `addDays()`, `addMonths()`, `daysBetween()`); business dates stay `'YYYY-MM-DD'` strings; never `new Date('YYYY-MM-DD')` for business dates. (`date-fns-tz` is not used: unmaintained since 2024; `@date-fns/tz` is the official date-fns v4 time-zone package.)
- Logging: `ctx.log.info({ event: 'collection.created', id }, 'msg')`; never log passwords, tokens, NID.

## 2. Backend structure per module
```
modules/real-estate/
  src/
    index.ts            (moduleManifest)
    public.ts           (public service interface for other modules)
    metadata/           (base entity/form/view/workflow JSON/TS)
    db/schema.ts        (Drizzle tables)
    db/migrations/
    services/booking.service.ts
    services/schedule.generator.ts
    repositories/
    routes/booking.routes.ts
    events/handlers.ts
    jobs/
    print-templates/
    reports/
    i18n/en.json, bn.json
  test/
    unit/  api/  fixtures/
```
- **Files** (P1-08): store and serve files only through `@nexus/core-files` (`StorageDriver`, never `fs` on user paths) and the erp-api files service. A module whose records take attachments registers a `RecordAccessRule` (its `read` / `update` keys and how to find a record within a scope); without one its attachments are refused.
- **Expressions** (P2-02): evaluate metadata expressions only with `evaluate()`/`evaluateCondition()` from `@nexus/core-metadata` — never `eval`, `new Function` or a third-party JSONLogic library; build the data with `exprContext()`; store results with `toJsonValue()` (Decimal → string). The server re-evaluates at save; the browser result is for UX only.
- **Messages** (P1-10): never send e-mail/SMS directly. Declare a `messageTemplates` entry in the module manifest (variables + EN/BN defaults; owned by its feature) and call `MessagingService.queue(repo, {channel, to, template, vars, locale, entity, recordId})` **inside the transaction** of what it is about — the worker delivers after commit through the client's providers, logged in `message_log`. In-app notices: `NotificationService.notify(tx, …)` from an `in_app` template. Third-party providers are configured by the client in platform settings, never by env only.
- **Document numbers** (03 §10, P1-09): a numbered document type is declared in its module manifest (`documentTypes`, owned by its feature when optional) and gets its number from `NumberingService.next(tx, …)` **inside the transaction that saves the document** — never before, never in a separate transaction, never by `max()+1`. Drafts use `draft()`; the final number is taken when the document is posted/confirmed.
- **Events and jobs** (02 §3, P1-07): define an event once (`defineEvent('<module>.<entity>.<what_happened>', zodSchema)`), publish it inside the service's transaction (`publish(repo, event, payload, { aggregate, aggregateId })`) — never after commit, never from a route. Subscribe in the module's `eventHandlers` with a stable handler key (`accounting.post_collection`); handlers are idempotent on `envelope.id` (delivery is at least once). Scheduled work is a `defineScheduledJob({ key, label{en,bn}, everyMs, defaultMode, run })` in the module's `jobs` — the client can switch it between Auto and Manual.
- **Data access** (AGENTS §3 rules 2–4): business tables use `standardColumns()` + `tenantIsolation()` and are read/written only through a repository from `defineRepository` (`@nexus/db`, 06 §1.2). Services get their transaction from `inTransaction(req, db, { permission, entity }, fn)`; route handlers never query tables. Pass the permission whose data scope applies (`re.unit.read` for reads, the action's key for writes) and the entity for field checks; always send the record's `version` on update/delete/restore.

### 2.1 Workspace conventions
- pnpm workspace members: `apps/*`, `packages/*`, `modules/*`. `plugins/` is **not** a member (separate private build).
- Package names: `@nexus/<dir>` for apps and packages (e.g. `@nexus/contracts`), `@nexus/module-<dir>` for modules (e.g. `@nexus/module-real-estate`). All packages are `private`.
- ESM everywhere (`"type": "module"`, TS `module: NodeNext`). CommonJS appears only in release bundles (05 §2.1).
- Library packages compile with `tsc -p tsconfig.build.json` to `dist/` and expose `exports` → `dist/index.js` + `.d.ts`; Turborepo builds dependencies first (`^build`).
- Every package has the scripts `build`, `typecheck`, `lint`, `test`, `clean`; `tsconfig.json` extends the root `tsconfig.base.json`; one shared root `eslint.config.js` and `.prettierrc.json`.
- Root dev tools only (TypeScript, ESLint, Prettier, Vitest, Turborepo); packages add their own runtime dependencies as tasks need them, always with exact versions.
- Dependency install scripts are **denied by default** (`allowBuilds` in `pnpm-workspace.yaml`). pnpm 12 refuses to install while any script is undecided, so a new dependency with an install script must be added there — `false` unless the script is proven necessary — or `pnpm install --frozen-lockfile` (CI) fails with `ERR_PNPM_IGNORED_BUILDS`.
- `test/workspace.test.ts` enforces these conventions, the AGENTS.md §4 layout and the §7 version pins.

## 3. Frontend architecture (Next.js)

### 3.1 Stack
| Concern | Tool | Rule |
|---|---|---|
| Framework | Next.js 16 App Router (React 19) | Server Components for layout/bootstrap; Client Components for interactive screens |
| Server state (API data) | **TanStack Query v5** | The only way to fetch/mutate API data in the browser |
| API access | **Custom hooks** in `packages/api-client` | Components call hooks, never `fetch`/`apiClient` directly |
| Client state | **Zustand** | UI/session/preferences only; never a copy of server data |
| Forms | react-hook-form + zod resolver (generated from metadata) | Hand-written forms use `useZodForm(schema)` + `<Field>` from `apps/erp-web/src/lib/form.tsx`: schema messages are i18n keys (translated on display), server `VALIDATION_FAILED` details go back to fields with `setServerErrors`. No `useState` per field, no hand-written validation in `onSubmit` |
| Tables | TanStack Table + TanStack Virtual | via `packages/ui` DataGrid |
| Styling | Tailwind CSS 4 + shadcn/ui primitives + `cva` variants + `cn()` | Design tokens as CSS variables |
| Icons | **Reusable SVG components** in `packages/icons` | No inline `<svg>` in features, no extra icon libraries. shadcn's default `lucide-react` imports are replaced with `packages/icons`; `lucide-react` is blocked by ESLint `no-restricted-imports` |
| i18n | `packages/i18n` (`t('re.unit.facing')`) | No hard-coded labels. Metadata labels are inline `I18nText` (03 §2); `t()` keys are for coded UI. See §3.8 |

### 3.2 Folder structure
```
apps/erp-web/
  src/app/
    layout.tsx                                    <html lang>, fonts, skip link, Providers
    providers.tsx                                 QueryClientProvider, theme, i18n, toaster
    loading.tsx  error.tsx                        translated loading / error states outside the shell (own <main>)
    not-found.tsx                                 404 for unknown URLs, rendered inside the shell (real 404 status)
    (auth)/layout.tsx  login/page.tsx  change-password/page.tsx   sign-in pages without the shell (features/auth)
  src/proxy.ts                                    session gate: no `nexus_session` cookie → /login?next=… (presence only; the API validates)
    (app)/layout.tsx                              app shell (sidebar, topbar, company switcher) → features/shell/ErpShell
    (app)/loading.tsx  error.tsx  not-found.tsx   the same states inside the shell's <main>
    (app)/page.tsx                                home (dashboard placeholder)
    (app)/[module]/[entity]/page.tsx              generic list (metadata)
    (app)/[module]/[entity]/[id]/page.tsx         generic form (metadata)
    (app)/real-estate/availability/page.tsx       specialized screen
  src/features/                                   app-specific feature components
    shell/ErpShell.tsx  CompanySwitcher.tsx  NavToggle.tsx  SidebarCollapseToggle.tsx  LanguageToggle.tsx  ThemeToggle.tsx
    shell/use-shell-data.ts   menu + companies as a TanStack query (fixture until P1-02 /auth/me, P2-11 /meta/bootstrap)
    shell/to-sidebar-groups.tsx  Menu metadata → Sidebar groups (locale labels, DynamicIcon, active item)
    shell/CommandPalette.tsx  ShortcutsDialog.tsx  shortcuts.ts  use-global-shortcuts.ts   palette + "?" sheet + one key handler
    shell/NotificationsBell.tsx  use-notifications.ts  notifications-api.ts (stand-in until the API)
    shell/FavoriteToggle.tsx  use-favorites.ts  use-record-recent.ts  OfflineNotice.tsx  use-online.ts  BrandLink.tsx
    states/                   NotFoundContent, ErrorContent, LoadingContent, AccessDeniedContent (shared by root and (app) pages)
  src/lib/branding.ts                             server: client brand → AA-safe CSS tokens inlined by the root layout
    real-estate/availability/AvailabilityGrid.tsx
    real-estate/collections/CollectionEntry.tsx
  src/lib/                                        app-only helpers (no API calls), e.g. locale.ts
  test/                                           component tests (Vitest + jsdom)
  e2e/                                            Playwright specs (`test:e2e`)

packages/i18n/
  src/dictionaries/en.json, bn.json               flat dotted keys; en is the source of truth
  src/locales.ts  translate.ts  load.ts           framework-free core (`@nexus/i18n`)
  src/react.tsx                                   I18nProvider + useI18n (`@nexus/i18n/react`)

packages/api-client/
  src/
    http.ts                    typed fetch wrapper (base URL, credentials, CSRF, X-Company-Id, Accept-Language, error → AppError)
    server-http.ts             server-side client for Server Components (forwards session cookie + headers); prefetch only
    query-client.ts            QueryClient factory + defaults
    keys/                      query-key factories per resource
      entity.keys.ts  meta.keys.ts  real-estate.keys.ts  accounting.keys.ts ...
    hooks/
      meta/      useBootstrap.ts  useEntityMeta.ts  useFormMeta.ts
      entity/    useEntityList.ts  useEntityRecord.ts  useCreateRecord.ts  useUpdateRecord.ts  useTransition.ts
      real-estate/ useAvailability.ts  useHoldUnit.ts  useCreateBooking.ts  useSaleSchedule.ts  useCreateCollection.ts
      accounting/  useVoucher.ts  usePostVoucher.ts  useTrialBalance.ts
      reports/   useRunReport.ts  useJob.ts (polling)
    index.ts

packages/stores/
  src/
    create-store.ts            helper (devtools in dev, persist where allowed)
    ui.store.ts                sidebar collapsed, theme, density, open dialogs
    session.store.ts           current company id, branch, locale (synced to cookie)
    preferences.store.ts       per-user UI prefs (persisted)
    grid.store.ts              transient grid selection/column state per view key

packages/icons/
  svg/                         raw optimized SVG files (SVGO), 24×24 viewBox, stroke="currentColor"
  src/generated/               React components generated by SVGR (do not edit)
  src/Icon.tsx                 base wrapper (size, color, strokeWidth, title/aria)
  src/index.ts                 named exports: BuildingIcon, UnitIcon, MoneyReceiptIcon ...
  scripts/build-icons.ts       svgo + svgr pipeline (`pnpm icons:build`)

packages/ui/
  .storybook/                  Storybook (Tailwind via @tailwindcss/vite, self-hosted fonts, locale/theme/density toolbar)
  e2e/stories.spec.ts          every story × (BN laptop, BN phone, EN dark): no clipped text, no page scroll, axe, no console errors
  src/
    styles/                    tokens.css (values), theme.css (Tailwind utilities), index.css → `@nexus/ui/styles.css`
    stories/                   Foundations/Tokens, Icons/Gallery, story helpers (EN/BN copy, nav fixture)
    primitives/                shadcn-based: Button, Input, Select, Checkbox, Dialog, Sheet, Popover, Tooltip, Tabs, Badge, Card, Skeleton, Toast
    composites/                PageHeader, Toolbar, SearchInput, FilterBar, EmptyState, ErrorState, ConfirmDialog, StatusBadge, MoneyText, DateText, AmountInput, LookupSelect, FileUploader, Timeline, StatCard, KeyValueList
    data-grid/                 DataGrid (sorting, filtering, pagination, virtual rows, column picker, bulk actions)
    form-renderer/             MetadataForm, FieldWidget registry, ChildTable
    field-widgets/             one widget per FieldType
    layout/                    AppShell, Sidebar, Topbar, Breadcrumbs, Section, Grid
    registry.ts                registered components for metadata forms
    lib/cn.ts  lib/variants.ts
```

### 3.3 API calls: TanStack Query + custom hooks
Rules:
1. **One custom hook per API operation.** Queries `useXxx`, mutations `useCreateXxx/useUpdateXxx/use<Action>Xxx`.
2. **Query keys only from key factories** — never inline arrays.
3. Hooks return typed data (Zod-validated response types from `packages/contracts`).
4. Mutations invalidate or update affected keys in `onSuccess` inside the hook, so screens don't repeat that logic.
5. Errors are `AppError`; global `QueryCache`/`MutationCache` `onError` shows toasts for unexpected errors; field validation errors are mapped to forms. In detail (`packages/api-client/src/errors.ts`):
   - an HTTP error is an **`ApiError`** (`AppError` + `httpStatus` + `requestId`); a body that is not the 07 §2 shape (proxy HTML) becomes `INTERNAL` with the `X-Request-Id` header; a 2xx body that fails its Zod schema becomes `INTERNAL` "Unexpected response from server" (contract mismatch is loud, never mistyped);
   - no response / timeout (30 s default) is a **`NetworkError`** (`kind: 'offline' | 'timeout'`); a caller's own abort is re-thrown unchanged;
   - **toasted globally** (`isUnexpectedError`): `NetworkError`, 5xx, `INTERNAL`, `RATE_LIMITED`, and non-API errors (bugs) — with the request id as reference (`errors.unexpected`). Toasts use a fixed id, so a burst of failures shows one toast;
   - **not toasted** (the screen handles them): `VALIDATION_FAILED` → form fields, `BUSINESS_RULE` → inline banner, `VERSION_CONFLICT` → conflict dialog (14 §4.3), `FORBIDDEN`/`NOT_FOUND` → the screen's error state;
   - `SESSION_EXPIRED`/`UNAUTHENTICATED` → `onSessionExpired` (login redirect with P1-02);
   - a query/mutation can opt out of the global toast with `meta: { silent: true }`.
6. Money-posting mutations send `Idempotency-Key` (generated in the hook). The key is generated **once per submit** and reused if the same submit is retried, then reset after success (`useCreateRecord(entity, schema, { idempotent: true })` shows the pattern).
7. Defaults (`createQueryClient`, `STALE_TIME`): `staleTime` 30s for lists, 5 min for metadata (plus ETag), `retry` 1 for queries **only for unexpected errors** (never for 4xx or 429) / 0 for mutations, `refetchOnWindowFocus` false for forms (`useEntityRecord`).
8. Company switch → drop all company-scoped queries (everything except the signed-in user's own `auth` keys, which don't change with the company). Wired in `providers.tsx` with `bindCompanyScope(session, …)` from `@nexus/stores` (fires only on a real change); `clear()` also aborts in-flight requests of the old company. The page content is keyed by company, so it remounts and every query refetches for the new company; grid selections are cleared too.
9. Server Components may prefetch with `HydrationBoundary` for first-load speed.
10. Hooks get the HTTP client from context (`useHttp()` under `<ApiClientProvider http={…}>`), never from a module-level singleton (SSR-safe; tests inject their own). The app creates the client once with `getContext()` returning the current `companyId`/`locale`, so a switch applies to the next request.
11. Offline: TanStack's `onlineManager` is the single source (`useOnline()` in `features/shell/use-online.ts`). Queries pause offline and refetch on reconnect. Forms disable Save with `useCanSave()`, and the shell shows the offline banner.

Example:
```ts
// packages/api-client/src/keys/real-estate.keys.ts
export const reKeys = {
  all: ['real-estate'] as const,
  availability: (projectId: string, filters?: AvailabilityFilter) =>
    [...reKeys.all, 'availability', projectId, filters ?? {}] as const,
  sale: (id: string) => [...reKeys.all, 'sale', id] as const,
  schedule: (saleId: string) => [...reKeys.sale(saleId), 'schedule'] as const,
};

// packages/api-client/src/hooks/real-estate/useAvailability.ts
export function useAvailability(projectId: string, filters?: AvailabilityFilter) {
  const http = useHttp();
  return useQuery({
    queryKey: reKeys.availability(projectId, filters),
    queryFn: () => http.get(`/real-estate/projects/${projectId}/availability`, {
      query: filters, schema: AvailabilityResponse }),
    enabled: !!projectId,
  });
}

// packages/api-client/src/hooks/real-estate/useCreateCollection.ts
export function useCreateCollection() {
  const http = useHttp();
  const qc = useQueryClient();
  const pendingKey = useRef<string | null>(null); // one key per submit (rule 6)
  return useMutation({
    mutationFn: (input: CreateCollectionInput) =>
      http.post('/real-estate/collections', {
        body: input, schema: CollectionResponse,
        idempotencyKey: (pendingKey.current ??= newIdempotencyKey()) }),
    onSuccess: (res) => {
      pendingKey.current = null;
      qc.invalidateQueries({ queryKey: reKeys.schedule(res.saleId) });
      qc.invalidateQueries({ queryKey: reKeys.sale(res.saleId) });
    },
  });
}
```
Generic metadata hooks (`useEntityList(entity, itemSchema, params)`, `useEntityRecord(entity, id, schema)`, `useCreateRecord(entity, schema)`, `useUpdateRecord(entity, schema)`, keys from `entityKeys`) power all metadata screens; module hooks exist only for module action endpoints. Hook tests use MSW with `onUnhandledFrame: 'error'`, so an unmocked request fails the test instead of reaching the network.

### 3.4 Client state: Zustand
- Allowed: UI state (sidebar, modals, density), session context (current company/branch), user preferences, transient multi-step wizard state, grid selection.
- **Not allowed**: API data, permissions copies, anything TanStack Query already caches. **Enforced**: ESLint blocks `@tanstack/*`, `@nexus/api-client`, `axios`, `next/*` and `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource` in `packages/stores/src`, and blocks importing `zustand` anywhere outside `packages/stores` (every store lives — and is reviewed — there); `test/stores-contract.test.ts` scans the source too.
- One store per concern, small and typed; hooks **require** a selector (`useUiStore(s => s.commandPaletteOpen)`) so components re-render only for their slice. A selector must not build a new array/object per call (use the stable helpers, e.g. `selectSelectedIds(gridId)`).
- **SSR-safe**: stores are vanilla `createStore` factories; `<StoresProvider>` creates them once per mount (never module singletons, so nothing leaks between server requests). `useStoreApis()` gives the store objects for wiring outside render (`getState`/`subscribe`).
- Stores (`packages/stores`):

| Store | State | Persisted |
|---|---|---|
| `session` | `companyId`, `branchId`; `setCompany` (clears branch; same id = no-op), `setBranch`, `reset` | `sessionStorage` `nexus.session` — **per tab** (X-Company-Id is per request, 07 §1), survives reload; restored after mount, before children's effects, so the first render matches the server; invalid data ignored |
| `preferences` | `density`, `sidebarCollapsed` | cookie `nexus_prefs` (`density=compact&sidebar=1`), read by the root layout so `<html data-density>` and the sidebar are right on first paint; bad values → defaults |
| `ui` | `mobileNavOpen`, `commandPaletteOpen`, `shortcutsOpen` (one modal at a time), `closeAll` | no |
| `grid` | row-id selection per `gridId` (ids only, never rows) | no |
| `nav` | `favorites` (≤ 20) and `recent` (≤ 10, newest first, unique by href): `{ href, label: {en,bn?}, icon? }` links the user chose — not API data; `toggleFavorite`, `removeFavorite`/`restoreFavorite` and `clearRecent`/`restoreRecent` (for Undo), `addRecent` | `localStorage` `nexus.nav` (per device, validated; in-app hrefs only) until a server-side user-preferences API (then only the storage changes) |

- **Language** is owned by `I18nProvider` (`@nexus/i18n`: dictionary loading, `nexus_locale` cookie, `<html lang>`), not by a store. **Theme** stays with next-themes (own persistence + no-flash script).
- `persist` only for preferences and the tab's company — never tokens or PII.
- `useSessionHydrated()` is false on the server and until the tab's company is restored: anything that shows the current company (switcher, "Current company") renders a skeleton until then, so a reload never flashes the default company.

**App shell (erp-web, P0-11)**: `(app)/layout.tsx` renders `ErpShell` = `AppShell` + `Sidebar` (menu metadata via `visibleMenu` → `toSidebarGroups`; rail collapsed from `preferences.sidebarCollapsed`, drawer below 1024px from `ui.mobileNavOpen`, closed on navigation) + `Topbar` (menu button, app name, company switcher, theme, language). Only the page content inside `<main>` is keyed by company, so a company switch remounts the page but not the shell. Menu links use `prefetch={false}` (a real menu has dozens of entries; they load on click). The drawer returns focus to the button that opened it (`AppShell`).

```ts
// packages/stores/src/ui.store.ts — the pattern every store follows
export function createUiStore() {
  return createStore<UiState>()(devtools((set) => ({
    mobileNavOpen: false,
    setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }, false, 'ui/setMobileNavOpen'),
  }), devtoolsOptions('ui')));          // DevTools only in dev + when the extension exists
}
// packages/stores/src/provider.tsx
export function useUiStore<T>(selector: (s: UiState) => T): T {
  return useStore(useStores('useUiStore').ui, selector);
}
```
The browser `http` wrapper gets `companyId` (session store) and `locale` (i18n) through an injected getter in `providers.tsx` (`session.getState().companyId`), never by importing a global store — this keeps SSR request-safe.

### 3.5 Reusable SVG icons
- Source SVGs in `packages/icons/svg/`, kebab-case (`money-receipt.svg`), 24×24 viewBox, `stroke="currentColor"`/`fill="currentColor"`, no hard-coded colors or sizes; optimized by SVGO.
- `pnpm icons:build` generates typed React components via SVGR into `src/generated/` (tree-shakeable named exports).
- All icons share the `IconProps` API:
```tsx
export type IconProps = React.SVGProps<SVGSVGElement> & {
  size?: 12 | 14 | 16 | 20 | 24 | 32;   // default 20
  title?: string;                        // sets <title> + role="img"; otherwise aria-hidden
  strokeWidth?: number;
};
<BuildingIcon size={16} className="text-muted-foreground" />
```
- Metadata (menus, dashboard widgets, statuses) references icons by **name string** (`"building"`); `packages/icons` exports an `iconRegistry` map + `<DynamicIcon name="building" />` for that use — from the separate entry `@nexus/icons/registry` (it bundles every icon; screens that know their icon import it by name from `@nexus/icons`, which tree-shakes to that one icon, ~650 B). Unknown names render the `help` icon and warn in dev — never throw; `isIconName()` is for metadata validation.
- Decorative vs meaningful: an icon next to text that says the same thing gets no `title` (it is `aria-hidden`); an icon that stands alone gets `title` (→ `role="img"` + accessible name). Icons are hook-free, so they work in Server Components.
- **Pipeline** (`packages/icons`):
  - `icons.manifest.json` is the icon list: our name → starting artwork from **Tabler Icons** (MIT; licence kept in `svg/LICENSE-tabler.txt`).
  - `pnpm --filter @nexus/icons icons:import` copies that artwork into `svg/` — run only when adding/changing icons. `svg/` is the committed source of truth; a designer may redraw any file in place (24×24, `currentColor`).
  - `pnpm --filter @nexus/icons icons:build` validates every SVG (24×24 viewBox, only `currentColor`/`none`, no inline styles), optimizes with SVGO (drops sizes, classes and root stroke settings — `<Icon>` sets them), converts to JSX with SVGR and writes `src/generated/` (components, `index.ts`, `names.ts`, `registry.ts`). Generated files are committed; a test fails if they are stale.
  - **Adding an icon**: add a manifest line (or drop a hand-drawn `svg/<name>.svg` plus a manifest entry), run `icons:import` (if Tabler) and `icons:build`, check it in the Storybook gallery.
- **Enforcement**: ESLint forbids `<svg>` JSX in `apps/**` and `modules/**` (`no-restricted-syntax`); `lucide-react` is banned everywhere.
- Domain icon set to include at minimum: project, building, floor, unit/flat, plot, land, parking, key/handover, booking, contract, installment/calendar-money, money-receipt, cheque, bank, cash, landowner, agent, construction, material, warehouse, employee, payroll, report, dashboard, approval, settings, plus standard UI icons (plus, edit, trash, search, filter, download, upload, print, chevrons, close, check, alert, info).

### 3.6 Reusable components
- **Check `packages/ui` before writing markup.** If a pattern appears twice, extract it to `packages/ui` (composites) with props, variants (`cva`) and a story.
- Components are presentational: no API calls inside `packages/ui` (data comes via props or via hooks in `features/`). Exception: `LookupSelect` accepts a `useOptions` hook prop. **Enforced**: ESLint forbids `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource` and imports of `@tanstack/*`, `@nexus/api-client`, `axios`, `next`/`next/*` in `packages/ui/src`; `test/ui-contract.test.ts` scans the source too.
- **No text inside `packages/ui`** (AGENTS §3 rule 7): every visible or accessible string is a prop, required where accessibility depends on it (`DialogContent closeLabel`, `SheetContent closeLabel`, `Breadcrumbs label`, `Sidebar label`, `AppShell navTitle/closeLabel`, `ErrorState retryLabel` with `onRetry`). Apps pass `t(...)`. So `ui` never needs the i18n provider and works in Server Components.
- **No router inside `packages/ui`**: link-rendering components take `linkComponent` (default `<a>`); apps pass `next/link`.
- File names: primitives keep shadcn's lowercase names (`button.tsx`, several parts per file); composites and layout are `PascalCase.tsx`, one component each. Stories sit next to the component (`X.stories.tsx`); tests in `test/unit/`. `test/ui-contract.test.ts` fails if a component has no story or no `describe('<Name>')`.
- Icon sizes are limited to the scale 12/14/16/20/24/32 (`IconSize`); long labels (especially Bangla) wrap rather than truncate — truncate only with the full text in `title`.
- Each shared component: typed props, `className` passthrough, forwardRef where relevant, accessible (labels, focus, keyboard), EN/BN-safe (no fixed widths that break Bangla text), dark-mode ready via tokens, and a Storybook story + basic test.
- Domain display components standardize formatting: `MoneyText` (BDT, lakh/crore grouping option, BN digits), `DateText`, `StatusBadge` (colors from workflow metadata), `UnitStatusChip`.
- Storybook (`pnpm storybook`, http://localhost:6006) documents all `packages/ui` and `packages/icons` components. It lives in `packages/ui` (`.storybook/`, stories in `packages/ui/src/**/*.stories.tsx`, including the icon gallery `Icons/Gallery`) with the a11y addon (WCAG 2.2 AA). CI builds it and checks the expected stories exist (`scripts/check-storybook.mjs`).

### 3.7 General UI rules
- No hard-coded labels; `t('re.unit.facing')`.
- Every interactive element has an accessible label; keyboard shortcuts: `Ctrl+S` save, `Ctrl+Enter` submit, `/` search.
- Loading = `Skeleton`, empty = `EmptyState`, error = `ErrorState` with retry — consistently on every screen.

### 3.8 Translations (`packages/i18n`)
- Keys are flat and dotted (`shell.language.switchTo`), camelCase segments, in `src/dictionaries/en.json` + `bn.json`. **English is the source of truth**: `MessageKey = keyof en`, so an unknown key is a compile error. Tests fail if `bn` misses a key, has an empty value, drops a `{placeholder}`, or copies English (brand names excepted). Module dictionaries (`modules/*/src/i18n`) follow the same rules.
- `t(key, { name })` interpolates `{name}`. Missing translations fall back bn → en → key (never `undefined`); `onMissing` reports them.
- Language choice: cookie `nexus_locale` → browser `Accept-Language` (`bn*` → bn) → en (`negotiateLocale`). Server components use `getTranslator(await getRequestLocale())`; client components use `useI18n()`.
- Switching is instant: `setLocale()` loads the dictionary, re-renders client components, sets the cookie and `<html lang>`, and returns the new `t` (e.g. for a toast in the new language); then `router.refresh()` re-renders server components — no full reload (14 §7).
- Text in another language than the page (e.g. "বাংলা" on an English page) is wrapped in an element with `lang`, so screen readers and fonts switch (`:lang(bn)` uses the Bengali font, line-height 1.6).
- Brand names and each language's own name (`LOCALE_NAMES`) are not translated.
- **Formatting** (`@nexus/i18n`, framework-free; also for print templates): `formatMoney(amount, { locale })` → `৳1,25,000.00` / `৳১,২৫,০০০.০০` (South-Asian grouping by default, `grouping: 'international'` optional, BN uses Bangla digits by default, other currencies by code, half-up rounding via `@nexus/contracts`, amounts are **strings** — `Intl.NumberFormat` formats the string exactly, never a float); `moneyAccessibleText` (screen readers hear "BDT …"); `formatNumber`; `formatDate` (`dd MMM yyyy`, BN month names; business dates never shift, timestamps shown in Asia/Dhaka); `formatDateTime`; `formatRelative`; `toBanglaDigits`. UI components: `MoneyText`, `DateText`.

### 3.7 Metadata screens (P2-11)
- Entities without a coded screen use the generic pages: `/e/<module>/<entity>` (list: `EntityListPage` = `DataGrid` over `useRecordList` with the user's views and saved views), `/e/<module>/<entity>/new` and `/<id>` (`EntityRecordPage` = `MetadataForm` + History / Attachments / Comments tabs). Menus point there with `path: '/e/<module>/<entity>'`.
- Hooks: `@nexus/api-client` `hooks/meta` (`useMetaBootstrap`, `useMetaEntity`, `useMetaForm`, `useMetaViews`, `useRecordList`, `useRecord`, `useLookupSearch`, `useSaveRecord`, `useDeleteRecord`, `useRecordHistory`, `useRecordComments`, `useSaveView`, `useSettings`, `useUpdateSetting`). The form validates with `validateRecord` (the server's rules) before saving and maps API field errors (`detailsToErrors`) back onto fields.
- Buttons that swap in place (Edit ↔ Save) get distinct `key`s: React would otherwise reuse the element and the click that shows "Save" would submit the form.

## 4. Testing
| Level | Tool | Minimum |
|---|---|---|
| Unit | Vitest | All calculators (schedule, late fee, payroll, tax, allocation) ≥ 95% branches |
| API | Vitest + Supertest + real Postgres (testcontainers) | Every endpoint: happy path, validation, permission denied, license denied |
| E2E | Playwright | Critical flows: login, create booking → sale → collection → print; voucher post; payroll run |
| Frontend unit | Vitest + Testing Library + MSW | Custom hooks (query/mutation + invalidation), Zustand stores, shared components |
| Visual docs | Storybook | Every `packages/ui` component and icon |
| Metadata | Snapshot + validator | Each module's base metadata valid; merge snapshots |
| Perf | k6 | list & collection endpoints with demo dataset |
Test data via factories (`test/fixtures`), never production data.

## 5. Git workflow
- Trunk-based: short-lived branches `feat/<task-id>-short-name`, PR to `main`, squash merge.
- Conventional Commits; PR template includes: task id, docs updated?, migration?, screenshots, test evidence.
- At least 1 human review for: migrations, licensing, accounting posting, security.
- `CODEOWNERS`: `packages/licensing/**` and `apps/control-*` restricted to core maintainers (protects IP even from new developers; consider keeping licensing + control plane in a **separate private repo** once the team grows).

## 6. Definition of Done
Code + tests passing + docs updated + i18n keys in EN & BN + permissions registered + feature ownership declared + audit covered + metadata validated + **UI checklists in 14 §12–13 passed** + reviewed.

## 7. Toolchain versions (pinned)
**Supply chain (P9-08).** `pnpm-workspace.yaml` sets `minimumReleaseAge: 10080` (7 days), `trustPolicy: no-downgrade` and `blockExoticSubdeps: true`. A transitive security fix goes in `overrides` with the advisory id and is removed when the parent ships it; a transitive package we must not run goes to a stub in `tools/stubs` (see its README). `pnpm audit --audit-level high` must pass.

Verified 2026-12-01. Change a version only with approval, and update this table first.

| Tool | Version | Notes |
|---|---|---|
| Node.js | 24.23.x (LTS "Krypton") | `.nvmrc` + `engines`. bytenode bytecode is tied to this version. Node 22 not used (EOL 2027-04-30) |
| pnpm | 12.25.1 | `packageManager` field + corepack |
| Turborepo | 2.11.x | dev dependency |
| TypeScript | 6.0.x | Not 7.x: typescript-eslint supports TypeScript `<6.1` |
| ESLint / typescript-eslint | 10.x / 8.74.x | |
| Prettier | 3.10.x | |
| Next.js | 16.4.x | React 19.3.x; Turbopack build; `next typegen` before `tsc`. Next 16 changed many APIs — check the docs bundled in `node_modules/next/dist/docs/` (per app) rather than older examples. `agentRules: false` stops `next dev` writing its own `AGENTS.md`; the root one is the only rules file. turbo `build` outputs exclude `.next/standalone/**`: on Windows, standalone output contains pnpm symlinks with `/` targets that turbo cannot read (`os error 123`), and nothing needs it cached (E2E uses `next start`; the Docker image builds its own). Open the dev server at `http://localhost:3000`: Next 16 blocks dev resources for other hosts (e.g. `127.0.0.1`) unless listed in `allowedDevOrigins` |
| next-themes | 0.4.x | light/dark/system via `class` on `<html>` |
| Express | 5.3.x | native async error handling |
| Drizzle ORM / drizzle-kit | 0.45.4 / 0.31.11 | stable line; evaluate 1.0 when GA |
| pg / @types/pg | 8.23.x / 8.23.x | |
| uuid | 14.0.x | uuidv7 ids (`newId()` in `@nexus/db`) |
| @testcontainers/postgresql | 12.2.x | real PostgreSQL in API/DB tests (§4) |
| Zod | 4.6.x | `@asteasolutions/zod-to-openapi` 9.x |
| TanStack Query | 5.108.x | |
| Zustand | 5.1.x | only in `packages/stores` (ESLint); vanilla `createStore` + `<StoresProvider>`, `persist`, `devtools` |
| Tailwind CSS | 4.3.x | CSS-first config in `globals.css` (`@source` scans `packages/ui`); `@tailwindcss/postcss`, `tw-animate-css` 1.4.x |
| class-variance-authority / clsx / tailwind-merge | 0.7.x / 2.1.x / 3.7.x | `cn()` + variants in `packages/ui` |
| sonner | 2.0.x | toasts, wrapped as `Toaster` + `toast` + `toastWithUndo` in `@nexus/ui` (apps never import it directly); the toast region is labelled "Messages" (the bell is "Notifications") |
| cmdk | 1.1.x | `Command` / `CommandDialog` primitive in `@nexus/ui` (shadcn Command): filtered combobox + listbox for the command palette |
| exceljs | 4.4.x | erp-api only: role export/import as Excel (P1-04c); MIT. Uploads ≤ 1 MB / 5,000 rows, cells read as text |
| @xyflow/react | 13.0.x | control-web only: Studio workflow diagram (P3-10, wireframe); MIT; the table view is the keyboard path |
| CodeMirror 6 (`@codemirror/view` 6.44.x, `state` 6.7.x, `commands` 6.11.x, `language` 6.13.x, `lang-html` 6.4.x, `autocomplete` 6.20.x, `lint` 6.9.x, `search` 6.7.x) | see left | control-web only: Studio print template editor (P3-11); MIT; replaces Monaco (no workers/CDN) |
| react-hook-form / @hookform/resolvers | 7.92.x / 7.0.x | every hand-written form in erp-web via `useZodForm` (`src/lib/form.tsx`): Zod schema → resolver, errors translated through i18n keys |
| radix-ui | 1.8.x | unified Radix package for all shadcn primitives (replaced `@radix-ui/react-slot`) |
| culori | 4.0.x | token contrast test (dev) |
| @fontsource/inter, @fontsource/noto-sans-bengali | 5.3.x | self-hosted fonts in Storybook (apps use next/font) |
| @tailwindcss/vite | 4.3.x | Tailwind in Storybook |
| shadcn CLI | 4.23.x | components are copied into `packages/ui` |
| Vitest | 5.1.x | |
| Playwright | 1.65.x | E2E + PDF rendering in `erp-worker`; `@axe-core/playwright` 4.14.x for WCAG checks |
| Testing Library (react / user-event) / jsdom | 16.3.x / 14.6.x / 31.0.x | component tests |
| msw | 3.0.x | API mocking in hook tests (`setupServer` from `msw/node`). MSW 3 renamed `onUnhandledRequest` → `onUnhandledFrame`; its default only warns, so tests pass `'error'` |
| eslint-plugin-react-hooks / jsx-a11y / @next/eslint-plugin-next | 7.1.x / 6.10.x / 16.4.x | jsx-a11y declares ESLint ≤ 9 but works with 10 (verified) |
| Storybook | 10.6.x (`@storybook/react-vite`, addon-a11y, addon-docs; Vite 8.4.x) | 11.x released 2026-12-01 — evaluate later |
| svgo / @svgr/core + @svgr/plugin-jsx | 4.1.x / 8.1.x | icon pipeline; SVGR's last release is 2023-08 — build-time only, never shipped |
| @tabler/icons | 3.54.x | dev-only source artwork for `icons:import` (MIT) |
| esbuild | 0.28.x (pinned 0.28.2) | icons tree-shaking test; release bundles in `@nexus/release-tools` (P9-01) |
| javascript-obfuscator | 5.12.x (pinned) | release build only (`@nexus/release-tools`, P9-01): high profile for licensing / merger / package apply, medium for the rest. BSD-2-Clause, never shipped |
| bytenode | 2.2.x (pinned 2.2.0) | V8 bytecode of the release entries (P9-01); MIT. Also the tiny loader shipped next to each `.jsc` |
| cosign (CI only) | v2.4.1 | signs release image digests with the vendor's encrypted key file (P9-04); Apache-2.0, free |
| Distribution registry (vendor) | 3.x (image `registry:3`, pinned by digest) | self-hosted image registry with token auth by control-api (P9-04); Apache-2.0, free |
| distroless Node (runtime images) | `gcr.io/distroless/nodejs24-debian13` (pinned by digest; Node 24.24; Debian 13 since P9-08) | erp-api, agent, erp-web images; bytecode is compiled on its `debug` variant |
| BullMQ | 6.7.x (pinned 6.7.6) | erp-worker (queues, retries, job schedulers) and erp-api ("Run now" only). MIT, self-hosted on our Valkey; **no BullMQ Pro, no Taskforce.sh** (paid). Its optional native `msgpackr-extract` build is not approved — the pure-JS fallback is used |
| Pino / pino-http | 10.4.x / 11.0.x | `quietReqLogger`: app log lines bind only `requestId` |
| supertest | 7.3.x | API tests |
| tsx | 4.23.x | `pnpm dev` watch mode for Node apps |
| decimal.js | 10.6.x | private clone in `@nexus/contracts`, half-up |
| @node-rs/argon2 | 2.2.x | argon2id password hashing in `@nexus/core-auth`; prebuilt napi binaries (no install script, fits pnpm `allowBuilds`) |
| ioredis | 6.0.x | Valkey client in erp-api (login rate limit, failure counters; BullMQ later). Valkey speaks the Redis protocol |
| nodemailer | 10.5.x | SMTP delivery from erp-api (password-reset codes, P1-03); MIT-0, ships its own types. Behind the `Mailer` interface so the worker can take it over |
| uqr | 0.1.x | QR codes for TOTP enrollment in `packages/ui` `QrCode` (MIT, zero dependencies). TOTP itself is implemented on `node:crypto` (no library) |
| date-fns / @date-fns/tz | 4.4.x / 1.5.x | business-date helpers in `@nexus/contracts` |
| @vitest/coverage-v8 | 5.1.x | must match Vitest's version |
| PostgreSQL | 16 (image `postgres:16.16`) | uuidv7 generated in the app |
| Valkey | 8.1 (image `valkey/valkey:8.1`) | Redis-compatible, BSD licence; BullMQ + cache |
| Mailpit (dev only) | v1.34.1 (image `axllent/mailpit:v1.34.1`) | local SMTP catcher |
| RustFS (dev only) | 1.0.7 (image `rustfs/rustfs:1.0.7`) | local S3-compatible storage; replaces MinIO (discontinued 2025) |
| ClamAV (optional) | 1.4.3 (image `clamav/clamav:1.4.3`) | antivirus for uploads (P1-08), compose profile `antivirus`; free, open source (GPL — used over the network only); ~1 GB RAM |
| AWS CLI (dev only) | 2.43.0 (image `amazon/aws-cli:2.43.0`) | creates the local bucket |
| yaml | 2.9.x | parses `compose.yaml` in contract tests |
| Docker Engine / Compose (client VPS) | 24+ / v2+ | |
