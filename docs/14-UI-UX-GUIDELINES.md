# 14 — UI/UX Guidelines & Production Feature Standard

Goal: an ERP that a collection officer with basic computer skills can use on day one, and a power-user accountant can use all day without touching the mouse. Every screen must be **complete** — no "happy path only" screens reach production.

This document is binding. A task that adds or changes a screen is not done until it passes the checklists in §12 and §13.

---

## 1. UX principles
1. **Clarity over density, then density on demand.** Default comfortable layout; "compact" density toggle for power users.
2. **One primary action per screen**, visually obvious. Secondary actions grouped in a menu.
3. **Speak the user's language.** Real estate terms (Booking, Installment, Money Receipt, Handover), not database terms. EN and BN equally polished.
4. **Never lose user work.** Autosave drafts, warn on unsaved changes, recover after session expiry.
5. **Prevent errors before reporting them.** Smart defaults, constrained inputs, inline validation, confirmations only for destructive or money actions.
6. **Show status everywhere.** Every document shows its state (Draft, Pending approval, Posted…) with color + text, and what happens next.
7. **Fast.** Perceived response < 100 ms (optimistic UI / skeletons), real response targets in 01 §7.
8. **Consistent.** Same patterns for every module — learn once, use everywhere. That consistency comes free from the metadata renderer + `packages/ui`.
9. **Accessible.** WCAG 2.2 AA.
10. **Forgiving.** Undo for non-financial actions (toast with "Undo"), soft delete + restore, reversals for financial ones.

## 2. Design system (lives in `packages/ui`)

### 2.1 Tokens (CSS variables, light + dark)
Implemented in `packages/ui/src/styles/tokens.css` (values) and `theme.css` (Tailwind utilities), shipped as `@nexus/ui/styles.css`. Each semantic and status colour has four tokens: `--x` (solid fill/graphic), `--x-foreground` (text on solid), `--x-subtle` (badge background), `--x-subtle-foreground` (text on subtle) → utilities `bg-status-sold-subtle text-status-sold-subtle-foreground`, etc. Radii are utilities `rounded-control` (6) / `rounded-card` (10) / `rounded-dialog` (14); elevation `shadow-1..3`; density-aware sizes `h-row`, `h-control`, `h-control-sm`; type size 13 = `text-label`. **Every text/background pair is tested for WCAG AA in light and dark** (`packages/ui/test/unit/tokens.test.ts`) — change a colour, run the tests. Review them in Storybook → Foundations/Tokens. The solid semantic colours also read as text on their own tints up to 15 % (`bg-warning/10 text-warning`), so they are darker than the usual Tailwind shades (P9-12).
| Group | Tokens |
|---|---|
| Color – brand | `--primary`, `--primary-foreground`, `--accent` (configurable per client via settings: logo color) |
| Color – neutral | `--background`, `--surface`, `--surface-muted`, `--border`, `--foreground`, `--muted-foreground` |
| Color – semantic | `--success`, `--warning`, `--danger`, `--info` (+ `-subtle` backgrounds) |
| Status colors | `--status-available` (green), `--status-held` (amber), `--status-booked` (blue), `--status-sold` (violet), `--status-registered` (teal), `--status-handed-over` (slate), `--status-blocked` (red/grey), `--status-not-for-sale` (neutral grey, landowner units) — used consistently in grids, badges, charts |
| Typography | Font: **Inter** (Latin) + **Hind Siliguri** or **Noto Sans Bengali** (Bangla), self-hosted. Sizes: 12/13/14 (body default)/16/18/20/24/30. Line-height 1.5 body (Bangla needs ≥ 1.6) |
| Spacing | 4-px scale: 4, 8, 12, 16, 20, 24, 32, 40, 48 |
| Radius | 6 (inputs/buttons), 10 (cards), 14 (dialogs) |
| Elevation | 3 shadow levels only |
| Motion | 150 ms (micro), 200 ms (panels); respect `prefers-reduced-motion` |
| Breakpoints | sm 640, md 768, lg 1024, xl 1280, 2xl 1536 |

Numbers: tabular figures (`font-variant-numeric: tabular-nums`) in tables and money columns; right-aligned.

### 2.2 Theming
- Light (default) and dark mode; per-user setting + system default.
- Client branding from settings: logo, primary color (auto-checked for AA contrast; adjusted if failing), login page image.
  - Implemented in `@nexus/ui` `brandTokens(hex)` / `brandCss()`. The brand colour becomes `--primary`, `--primary-foreground`, `--ring`, `--accent` and `--accent-foreground` for light **and** dark. Lightness is moved in OKLCH (the hue stays the client's) until every pair passes AA: primary on background and surface ≥ 4.5, button text on primary ≥ 4.5, accent text on accent ≥ 4.5. Other tokens are never overridden.
  - The root layout inlines the CSS in `<head>` (server-rendered, no flash).
  - The logo sits in the topbar next to the client name (decorative, `alt=""`; the name stays the link's accessible name on phones).
  - Source: tenant settings (P1-01); until then a demo brand in `features/shell/fixtures.ts`.
- Density: comfortable / compact (row height 44 → 34 px). Set `data-density="compact"` on `<html>`; tokens `--row-height` / `--control-height` switch, so every `h-row` / `h-control` follows. The value is the user's preference (`preferences` store, docs/11 §3.4): the root layout renders it from the `nexus_prefs` cookie, so there is no flash on load; `setDensity()` updates the attribute and cookie at once.

## 3. Layout & navigation

### 3.1 App shell
```
┌───────────────────────────────────────────────────────────────────────┐
│ ☰ Logo  [Company ▾] [Branch ▾]    🔍 Search (Ctrl+K)    + New ▾  🔔 ✓ 👤 │  Topbar
├──────────┬────────────────────────────────────────────────────────────┤
│ Sidebar  │ Breadcrumbs: Real Estate / Sales / SL-2026-0042              │
│ ★ Favs   │ ┌ Page header: title, status badge, primary action, ⋯ ┐     │
│ Modules  │ │                                                       │     │
│  ▸ RE    │ │  Content                                              │     │
│  ▸ Acc   │ │                                                       │     │
│ Recent   │ └───────────────────────────────────────────────────────┘     │
└──────────┴────────────────────────────────────────────────────────────┘
```
- **Sidebar**: module groups (from metadata menus, filtered by RBAC + features), collapsible to icons, favorites (pin any menu/report/record), recent items. Remembers state (Zustand `ui.store`).
- **Topbar**: company/branch switcher, **command palette** (Ctrl+K: navigate, search records, run actions like "New collection"), quick-create menu, notifications, approval inbox count, user menu (profile, language EN/BN, theme, density, shortcuts, logout).
- **Built so far (P0-11/P0-12)**:
  - **Sidebar:** Favorites and Recent (5) groups above the modules. Each group's list is labelled by its heading. Only the module group marks `aria-current`.
  - **Collapsible groups:** every labelled group (Favorites, Recent, Home, each module) opens and closes from its heading — a disclosure button with `aria-expanded`, keyboard operable, at least 32px tall. The closed groups are remembered per device (`nav` store, `closedGroups`). The icon-only rail always lists every icon (there is no heading there to reopen a group).
  - **Back link:** every detail page opened from a list (records, Sale 360°, booking, receipt, cancellation, commission, Receive payment) shows `BackLink` (`packages/ui`) in the page header's breadcrumb slot — "← Sales", a real link to the parent list (works from a shared URL or a new tab; not `history.back()`). Top-level pages reached from the menu have none.
  - **Fixed frame:** the shell fills the viewport and only `<main>` scrolls, vertically and sideways; the rail and the topbar never move, collapsed or not. Screen-level sticky elements (phone action bars, side panels) stick inside `<main>`. Print returns to normal flow without the rail and topbar. E2E width checks use `pageOverflowX` (document and `<main>`).
  - **Topbar:** brand, company switcher, "Search…" (opens the palette), notifications bell, theme, language.
  - **Command palette:** favorites, recent, every visible page (matches EN **and** BN labels), and actions: pin/unpin this page, language, dark mode, switch company, density, sidebar, clear recent, shortcuts.
  - **Favorites/recent:** per device (localStorage, `nav` store) until a user-preferences API exists. Recent records menu pages; records join with P2-11.
  - **Not yet:** record search, quick-create, user menu and the approval count come with their APIs (P2-07, P1-02, P2 workflow).
- **Breadcrumbs** always; page title = document number or record title.
- **Tabs for multiple open records?** No browser-in-browser tabs; instead open in new browser tab (middle-click supported everywhere — all navigation uses real links).
- Role-based **home dashboard** as landing page.

### 3.2 Responsive behaviour
| Width | Behaviour |
|---|---|
| ≥ 1280 | Full layout; forms up to 3–4 columns; side panels |
| 1024–1279 | Sidebar collapsed to icons; forms 2–3 columns |
| 768–1023 (tablet) | Sidebar as drawer; forms 2 columns; tables horizontally scrollable with sticky first column |
| < 768 (phone) | Usable for key field tasks: availability lookup, hold unit, record collection, approvals, dashboards. Forms 1 column; tables become card lists; sticky bottom action bar |
No native mobile app, but these mobile flows must be tested (Playwright mobile viewport).

## 4. Screen patterns
Every screen is one of these patterns. Do not invent new layouts without updating this doc.

### 4.1 List page
- Header: title, record count, primary "New", ⋯ (Import, Export, Print list).
- **Saved views** as tabs (e.g. "All", "Overdue", "My sales"); personal views + shared defaults.
- **Search** (debounced 300 ms, searches title/search fields, highlights matches).
- **Filter bar**: quick filter chips + "More filters" panel; active filters shown as removable chips; "Clear all".
- **Table**: sortable columns, resizable/reorderable/hideable columns (persisted per user), sticky header and first column, row hover actions (View, Edit, ⋯), checkbox selection with bulk action bar, column totals for money, status badges, relative dates with exact on hover.
- Pagination with page size (25/50/100) and "x–y of N"; or infinite scroll for logs. When the API stops counting (`meta.totalCapped`, P9-09) the grid shows "N+ records" and "Page 3 of 200+", and Next stays enabled.
- Alternate views where useful: kanban (CRM leads), calendar (dues, site visits), grid (unit availability).
- States: skeleton rows while loading, empty state with illustration + explanation + primary action ("No bookings yet — Create booking"), "No results for filters" with clear-filters button, error state with retry.
- Row click → detail page; Ctrl/Cmd-click → new tab.

### 4.2 Detail / document page
- Header: number/title, status badge, key facts (customer, unit, amount, due), primary action for current state (e.g. "Submit for approval", "Receive payment"), ⋯ (Print, Duplicate, Cancel, History…).
- **Status stepper** for workflow documents (Draft → Pending → Approved → Posted) showing who/when.
- Tabs: Details | Lines/Schedule | Payments | Documents | Activity (comments + history + audit) — tabs hidden when empty and not applicable.
- Right side panel (≥ xl): summary card (totals, outstanding, next due), related records, quick actions.
- Read mode by default for posted/approved docs; Edit button only when editable by state + permission (otherwise show *why* it's locked: "Posted vouchers can't be edited — create a reversal").

### 4.3 Form (create/edit)
- Layout from metadata: tabs → sections → columns; labels above fields; required marked with `*` and announced to screen readers.
- Logical tab order; first field autofocus; Enter moves to next field in data-entry grids; **Ctrl+S save, Ctrl+Enter save & submit, Esc cancel** (with unsaved-changes confirm).
- **Inline validation** on blur, plus summary at top on submit with links that jump to the field (and switch tab). Server errors mapped to fields.
- Smart inputs:
  - Money: formatted while typing (1,25,000.00 lakh-style grouping option), amount in words preview under large amounts.
  - Dates: typeable (`dd/mm/yyyy`) + picker; shortcuts (Today, +30 days).
  - Lookups: searchable async select showing title + subtitle (e.g. "Rahim Uddin — 017xxxxxxxx — A-5"), "+ Create new" inline when permitted.
  - Phone (BD format validation), NID (10/13/17 digits), email.
  - Select with ≤ 5 options → radio/segmented; more → dropdown with search.
  - File upload: drag & drop, preview, progress, size/type validation.
- Child tables (lines): add row with keyboard, duplicate row, delete row, totals footer, paste from Excel.
- Conditional fields appear/disappear smoothly without layout jump.
- **Autosave draft** locally every 10 s for long forms; restore prompt after crash/expiry.
- Concurrency: on 409 VERSION_CONFLICT show "Someone else changed this record" with diff + options (reload / overwrite if allowed).
- Long processes (e.g. booking) use a **wizard/stepper** with progress, back/next, review step before final submit.

### 4.4 Dashboard
KPI cards (value, comparison vs previous period, sparkline), charts (consistent status colors, tooltips, click-through to filtered list), "Needs attention" lists (overdue dues, pending approvals, expiring holds). Date range selector and company filter at top. Widgets load independently with skeletons.

### 4.5 Report page
Parameter panel (remember last used) → Run → result table with group subtotals, grand totals, drill-down links, chart toggle, export (XLSX/PDF/CSV), print with letterhead, schedule. Long reports run async with progress and notification when ready.

### 4.6 Settings page
Grouped sections with left nav, explanation text for each setting, "changed" indicators, save bar sticky at bottom, reset to default.

### 4.7 One-project pages (availability, construction, group housing projects)
A page that works on one project at a time picks it with the shared `ProjectPicker` (`packages/ui`), never a plain drop-down:
- **Search** by code or name, in English and Bangla (the other language's name also finds it); the id is never searched.
- **Groups:** ongoing (launched, under construction), planning, completed (completed, handed over); closed projects are not offered. With 6 or more projects, the user's 3 most recent come first under *Recent*.
- **Which project opens:** the one in the address (`?project=` or the route) → the user's last project in this company on this device (`@nexus/stores` projects store, localStorage, per user and company) → the first ongoing → the first. The page shows its skeleton until the last project is known, so it never loads the wrong project first.
- **Picking** puts the project in the address (`router.replace`, so reload, Back and shared links keep it) and drops parameters that belonged to the old project (e.g. `building`).
- **One project only:** its code and name as text, no picker.

- **Group housing** (planning, joint account, task board, replacement, allocation): the section page opens the user's last group project (or the only one) directly; otherwise it shows the projects as cards with the search above them. On a project's pages the picker sits next to the tabs and switching keeps the tab (a new history entry, so Back returns to the previous project). Group housing keeps its own recent list.

In erp-web: `useProjectChoice` + `<ProjectChoicePicker>` (`features/projects/project-choice.tsx`).

## 5. Key real-estate screens (UX specifics)

| Screen | Must have |
|---|---|
| **Unit availability grid** | Building tabs; floors as rows, units as cells colored by status with legend & counts; filters (type, size, facing, price range, status); hover card (size, price, facing, status, holder); click → side panel with actions (Hold, Book, Block, View sale) per permission; print/export; zoom for large projects; mobile: list by floor |
| **Booking wizard** | Steps: Unit → Customer(s) (search or create, NID/phone duplicate check) → Price & discount (live total, discount approval warning) → Payment plan (choose template, preview schedule, edit) → Documents → Review & confirm. Draft can be resumed |
| **Sale 360°** | Header with unit, customers, total, paid, outstanding, overdue (red), next due; tabs: Schedule (paid/partial/overdue colors, progress bar), Collections, Documents, Agreement, Transfers, Timeline; actions: Receive payment, Send reminder, Print statement, Reschedule, Cancel |
| **Receive payment** | Search by unit code / customer name / phone / sale no; shows dues with suggested allocation; amount field defaults to total due; mode-specific fields (cheque no/bank/date only when cheque); live allocation preview; after save: success panel with MR number, Print, Send SMS, New collection — optimized for < 30 s per receipt |
| **Due & overdue board** | Aging buckets as tabs with totals, officer filter, call log quick entry, bulk SMS with preview & count, export |
| **Voucher entry** | Spreadsheet-like lines, account search by code or name, auto-balance hint ("Difference: 5,000 Dr"), keyboard-only entry, templates for recurring vouchers |
| **Lease (P5-15)** | `/real-estate/leases/<id>`: BackLink to Leases; header shows status and actions per permission (Edit only while draft, Activate, Receive rent, Bill now, End lease); summary cards (monthly rent now, deposit, billed, received, outstanding, overdue in red); terms; invoices as cards on phones and a table from `md` (status as a text badge, not colour alone); receipts with Cancel (reason required). Receive rent shows what the tenant owes, defaults to it, pays the oldest invoice first and refuses more than is owed (cheque number required for cheques). End lease asks for the end date and explains that later unpaid months are cancelled |
| **Send reminder (P5-17)** | Sale 360 action (permission `re.sale.remind`, only when something is due): a dialog names the customer and number, says what the SMS is about (overdue total, else the next due and its date) and asks for the SMS language (default the user's); no phone → a warning and Send is disabled; toast with the number it went to |
| **Management dashboard (P5-16)** | `re.management`: KPI cards and charts read the standard reports, so a widget appears only for users allowed to run its report and project-scoped users see only their projects; each widget links to the report |
| **Inter-book transfers (P5b-01)** | Accounting ▸ Inter-book transfers: list of transfers paid from or received into the current book (status filter, vouchers shown once posted); New transfer dialog lists only related books (a company and its fund books), shows the receiving book's default accounts, and says it posts only after someone else approves; Approve is disabled with the reason for the drafter; approve/cancel dialogs state the consequence (two vouchers / nothing posted), cancel needs a reason. The company switcher labels fund books ("… · fund book") |
| **Land units grid (P5b-02)** | Coded component `gh.LandUnits` on the land form: summary (units, for sale, landowner's, sold, reserved) and a sale-progress bar; units as a grid of cards with code, status text badge and member; landowner units have no checkbox; select several → sticky bar Reserve / Release / Clear; Generate/Regenerate dialog (total, landowner's units for deal land, share basis) validates before the round trip; regenerating is disabled with the reason once a unit is in use |
| **Register member & Group builder (P5b-03)** | Register member is its own page (one record per person): name and phone required; a phone/NID already on file shows a warning with "Register <person> as a member" instead of creating a duplicate. Group builder (`gh.GroupBuilder` on the Group form): members with their units on the land, candidates (unit holders not in a Group) with Add, Remove with a required reason, membership history; locked with an explanation after a decision. Dialogs inside a record form stop their submit from reaching the record form |
| **Approval inbox** | Grouped by type, key facts visible without opening, approve/reject inline with comment, bulk approve (when allowed), mobile-friendly |

### 5.0 Sign-in and account security (09 §1, P1-03)
- **Code step** (`/login/mfa`): one 6-digit field (`inputMode=numeric`, `autocomplete=one-time-code`, focused); "Use a recovery code instead" switches the field; a wrong code is explained inline and the field is cleared and focused; the step times out after 5 minutes → back to sign-in; "Cancel and sign out".
- **Forgot password** (`/forgot-password`, linked from sign-in): step 1 e-mail → a neutral "If an account uses this address, we've sent a code" (never reveals accounts); step 2 code + new password + confirm, "Send a new code" after 60 s, "Use a different e-mail address". Success → sign-in with "Your password was changed and every device was signed out".
- **Security page** (`/account/security`, account menu → Security): two-step verification card with an On/Off badge and the recovery codes left (warning at ≤ 3). Turn on = one dialog: QR code (`QrCode`, always dark on white) + the key grouped in fours with Copy → code → recovery codes shown **once** (copy, download .txt; the dialog only closes after "I have saved these codes" + Done). Create new codes and Turn off (password + code, danger button) are dialogs too. Success toasts appear only after the dialog closes (a toast under a modal overlay is hidden and fails contrast).

### 5.0.1 Access Control (09 §2.6–2.7, P1-04b/c; wireframe `core-access-control.md`)
- **Users** list: search (debounced), status filter, pages; columns follow the admin's field access (hidden → no column, masked → `*****1234`). "New user" dialog: temporary password, companies + default.
- **User** tabs: Profile (fields read-only when not editable; activate/deactivate, unlock, sign out everywhere — destructive ones confirm), Companies, Roles (give per company or all; SoD warnings inline), Overrides (allow/deny, reason, end date), Effective permissions (company picker, each key with *why*), History (who/when, before/after on request).
- **Roles** list and **role editor**: Permissions matrix (module sections, entity rows × action columns, "Other" actions, one scope per row, limits below the row, high risk tinted + named), Menus & reports, Field access (Hidden/Masked/Read/Edit radios, PII marked), Users, History. One sticky **save bar** ("N unsaved changes · Discard · Save", leaving the page asks first). Super Admin is read-only with the reason.
- **P1-04c**: "View as this user" on the user header (confirm dialog explains it is read-only and audited; refusals list the access you lack); while viewing, a sticky warning banner on every page ("Viewing as … · read-only · N min left · Stop viewing"). Role editor: Compare and Export JSON/Excel; roles list: Import role (pick file → preview changes and dropped keys → create new or replace) and Compare (`/admin/roles/compare?a=&b=`, differences only by default). Matrix "Restrictions" column: per ticked action a button opening the time-window / condition editor; restricted actions are marked in words, not only by a dot. User tabs Assignments (per kind; "available when the module is installed") and Delegation (given/received, create, revoke); Companies tab: all branches or chosen ones. **Access approvals** page: the setting, a status filter, one card per change (what changes, high-risk keys named, who asked) with Approve / Reject (reason required) / Withdraw (own). A write that is held says "Sent for approval".
- Pages that read `/auth/me` while rendering show the server's skeleton until hydrated (`useIsClient`), because `/auth/me` can arrive before a streamed page hydrates (otherwise React reports a hydration mismatch).
- Disabled actions keep a reason (`aria-disabled` + tooltip), errors and SoD conflicts are explained in plain words, never only by colour.

### 5.1 Group housing screens (group-housing §15)
| Screen | Must have |
|---|---|
| **BOQ & budget editor** | Category tree with BOQ items, live budget summary, a reconciliation bar that turns red when budget ≠ BOQ + contingency, version diff vs the approved plan, submit for approval |
| **Joint account dashboard** | Balance, committed, available, runway (months), this month expected vs collected, reconciliation status with drill-down to differences |
| **Execution task board** | Kanban planned → funded → in progress → done; every card shows planned vs actual and its funding check; tasks blocked by funds are marked with the shortfall; the "Fund" action shows the check before confirming |
| **Lottery draw** | Steps: verify entitlements = inventory → commit seed (show hash to witnesses) → draw (sequence visible) → reveal seed → result both ways (member → apartment, apartment → member) → verification report; print for the committee |
| **Replacement wizard** | Outgoing → incoming member → settlement preview (paid, deductions, refund, dues transferred) → transfer checklist → approval |
| **Member portal** | Phone-first, four pages (My account, My installments, My apartment, Project progress), big numbers for due/paid, receipts as PDF, no office navigation |
| **Company dashboard** | Lifecycle pipeline across lands and projects, this month's collection, needs-attention queue with one-click actions |

## 6. Feedback & communication
| Situation | Pattern |
|---|---|
| Success | Toast (bottom-right, 4 s) with link to record; undo when possible (`toastWithUndo`, 6 s: a real button, reachable with Alt+T then Tab; the timer pauses on focus) |
| Destructive / money actions | Confirm dialog stating consequence ("This will reverse MR-0042 and its accounting entries"), danger button, type-to-confirm for bulk/irreversible |
| Validation error | Inline + summary; never only a toast |
| Server/network error | Friendly message + retry + request ID ("Error ref: req_01J…") for support |
| Offline/connection lost | Top banner (`OfflineBanner`, `role="status"`) at the top of the content; disable save (`useCanSave()`); auto-retry on reconnect (TanStack `onlineManager` pauses queries and refetches on reconnect) + "Back online" toast |
| License read-only / grace | Persistent banner for admins with days left; users see clear "read-only mode" message on blocked actions |
| Permission denied | Hide unavailable actions; if a link is opened directly, show "You don't have access to this — contact your administrator" page (`AccessDeniedContent`: shown by `(app)/error.tsx` for a `FORBIDDEN` API error, with its request id; `/access-denied` for route guards) |
| Long jobs (import, report, payroll) | Progress indicator + notification on completion + downloadable result/error file |
| Background notifications | Bell with unread count; in-app + optional email; deep links |

Microcopy rules: sentence case, verbs on buttons ("Receive payment", not "Submit"), no technical jargon or error codes as main text, BN translations reviewed by a native speaker.

## 7. Localization UX
- Language switch instant (no reload), persisted per user.
- Bangla: proper font, line-height, no truncation (test longest strings), optional Bangla digits in UI and prints, Bangla amount in words.
- Number format option: international (1,250,000) or South-Asian (12,50,000) — default South-Asian for BDT.
- Dates: `dd MMM yyyy` default (01 Dec 2026); Bangla month names in BN.
- Name fields support both EN and BN where relevant (customer, project, unit).
- One Bangla term per business term: `packages/i18n/glossary.json` (tested against every message). A new term goes into the glossary with its first message.
- Native-speaker review: `pnpm --filter @nexus/i18n review:export [file.csv] [--since <tag>]` → the reviewer fills "Bangla (corrected)" → `review:import file.csv` (refuses the whole file if a row loses a placeholder). Help guides (`apps/erp-web/content/help/bn`) are reviewed as files.

## 8. Accessibility (WCAG 2.2 AA)
- Contrast ≥ 4.5:1 text, 3:1 UI components; status never by color alone (icon/text too).
- Full keyboard operation; visible focus ring; skip-to-content link; focus trapped in dialogs and returned after close.
- Semantic HTML, ARIA only where needed; form errors linked via `aria-describedby`; live regions for toasts.
- Hit targets ≥ 24×24 px (44 px on touch).
- Automated checks with axe in Playwright on every page pattern.
- **UX sweep (P9-12)**: `apps/erp-web/e2e/sweep.spec.ts` visits every page in EN and BN on a laptop and a phone: one h1, `lang`, axe in light and dark, no translation key as text, a translated title, no sideways scroll, no console errors. A new page fails the suite until it is swept or named with a reason.
- A sideways scroller is `relative`, so screen-reader-only text inside it (positioned absolutely) stays inside and does not widen the page.
- A container that scrolls sideways (a wide table on a tablet) is a focusable region (`tabIndex={0}`, `role="region"`, labelled by its heading) so it can be scrolled by keyboard (axe `scrollable-region-focusable`).

## 9. Performance UX
- Route-level code splitting; prefetch on hover for list → detail.
- Skeletons matching final layout (no spinners for page loads); optimistic updates for low-risk actions (comments, favorites, status chips); never optimistic for money postings.
- Virtualized tables > 100 rows; debounced search; cached metadata.
- Budgets: LCP < 2.0 s, INP < 200 ms, CLS < 0.1 on a mid-range laptop over 10 Mbps.
- **Checked by `apps/erp-web/e2e/vitals.spec.ts` (P9-12)**: sign-in, home, unit availability, sale 360°, a record list, receive payment and a report, on the production build with 10 Mbps / 40 ms and a 2× slower CPU, cold cache; also ≤ 600 KB of JavaScript per first load. At P9-12: LCP 0.3–1.3 s, INP ≤ 56 ms, CLS ≤ 0.003, ≈ 450 KB.

## 10. Help & onboarding
- First-login checklist for admins (company setup, users, opening balances, first project, number series check). **Built (P9-10, P9-13):** the setup checklist at `/admin/setup`; the home page shows a *Finish setting up* card (progress, next step, link to the checklist) to users with `menu.admin.setup` until every required step is done.
- Contextual help: field help text (metadata), "?" popovers, link to user guide section per screen. **Built (P9-11):** the user and admin guides are in the app at `/help` (EN/BN, `apps/erp-web/content/help`); the account menu's *Help for this screen* opens the guide section mapped to the current route (`features/help/guides.ts` `SCREEN_HELP`, longest path prefix wins). A new screen adds its route there and a `## Title {#id}` section in both languages.
- Keyboard shortcuts sheet (`?`). One list (`features/shell/shortcuts.ts`) drives both the handler and the sheet:

| Keys | Action |
|---|---|
| Ctrl/⌘ + K | Open or close the command palette (also while typing in a field) |
| `?` | Show the shortcuts sheet |
| `[` | Collapse or expand the sidebar |
| Alt + T | Go to messages (toasts), e.g. to Undo |
| Esc | Close a dialog, menu or drawer |
| Tab (first) | Skip to main content |

Single-key shortcuts never fire while typing (inputs, text areas, selects, comboboxes, rich text) or with a modifier held.
- Empty states teach ("Projects hold your buildings and units. Create your first project.").
- Demo/training instance with sample data (installer option).
- "What's new" panel after updates (from release changelog). **Built (P9-13):** notes per language in `apps/erp-web/content/whats-new/{en,bn}.md`, one `## x.y.z {#vx-y-z}` section per release, newest first (it must equal `RUNTIME_VERSION`, tested). After an upgrade the newest release opens once per device as a dialog (last seen release in the `nexus_prefs` cookie, `seen=`); a device that never saw notes just remembers the current release. All releases at `/whats-new`, linked from the account menu. Each release adds its section in both languages.

## 11. Printing & documents UX
- Print preview before print/download; choose template, language (EN/BN), copies (Customer copy / Office copy).
- PDFs: company letterhead, page numbers, document QR (verification link), watermark "DRAFT"/"CANCELLED" when applicable.
- Email/SMS document directly from the document page with editable message preview.

## 12. Production feature checklist — every entity screen
A module screen is **complete** only when all applicable items are done:

**List**
- [ ] Search, filters (quick + advanced), sorting, saved views, column chooser
- [ ] Pagination/virtualization, totals for money columns
- [ ] Bulk select + bulk actions (permission-aware)
- [ ] Export (XLSX/CSV/PDF) respecting filters & field permissions
- [ ] Import (if master data or bulk entry makes sense)
- [ ] Empty, no-results, loading, error states

**Create / edit**
- [ ] Metadata-driven form with custom fields working
- [ ] Client + server validation, error summary, field mapping
- [ ] Defaults, lookups with inline create, keyboard shortcuts
- [ ] Unsaved-changes guard, draft autosave (long forms)
- [ ] Optimistic-lock conflict handling
- [ ] Duplicate detection where relevant (customer phone/NID, lead phone)

**Detail**
- [ ] Status badge + workflow stepper + next-action button
- [ ] Attachments, comments with @mentions, activity/audit history
- [ ] Print templates (EN/BN) + email/SMS share
- [ ] Related records links, drill-down to accounting entries
- [ ] Duplicate/clone (where sensible), soft delete + restore / reversal for financial docs
- [ ] Locked-state explanation

**Cross-cutting**
- [ ] RBAC: actions, record scope, field access, approval rights all enforced and reflected in UI
- [ ] Feature ownership declared (disappears when feature deselected)
- [ ] Audit log entries for all mutations/prints/exports
- [ ] EN + BN translations complete, no overflow
- [ ] Responsive (tablet) + mobile flow if listed in §3.2
- [ ] Accessibility (axe clean, keyboard path)
- [ ] Notifications/automations hooks where relevant
- [ ] Reports covering the entity exist
- [ ] Help text for non-obvious fields
- [ ] Unit + API + E2E tests including permission-denied and read-only-license cases

## 13. UX acceptance checklist — every PR touching UI
- [ ] Uses `packages/ui` components and `packages/icons`; no one-off styles/icons
- [ ] Matches a pattern in §4; spacing/typography from tokens
- [ ] Loading / empty / error states present
- [ ] Keyboard-only walkthrough works
- [ ] Tested in EN and BN, light and dark, 1366×768 and tablet width
- [ ] Screenshots (EN + BN) attached to PR
- [ ] No console errors/warnings; axe and Web Vitals not regressed (`e2e/sweep.spec.ts`, `e2e/vitals.spec.ts` pass)

## 14. Process
- **Design first for complex screens**: low-fidelity wireframe reviewed before coding: availability grid, booking wizard, sale 360°, receive payment, voucher entry, payroll run, Studio designers (form, workflow, report, print template), and the group-housing screens (BOQ & budget editor, joint account dashboard, execution task board, replacement wizard, lottery draw, member portal).
  - Format: **Markdown + ASCII in `docs/wireframes/`** (source of truth, diffable in PRs; Figma/Excalidraw optional as extra material). Every wireframe has the same 8 sections (purpose & permissions, layout per breakpoint, states, interactions & keyboard, data & rules, EN/BN, acceptance notes, open questions) — see `docs/wireframes/README.md` and its review checklist.
  - Status Draft → Changes requested → Approved, recorded in the README approval log. **A screen's build task starts only when its wireframe is Approved** (stated in each task's AC in 12); a later flow change updates the wireframe first. `test/wireframes.test.ts` keeps the set complete and the statuses consistent.
- **Usability testing**: before pilot go-live, 5 real users per persona (collection officer, sales exec, accountant) perform scripted tasks; target task success ≥ 90%, "receive payment" < 30 s, "create booking" < 4 min. Fix issues before release. **Kit (P9-13):** `docs/guides/usability-testing.md` (task cards, scoring, results sheet); `apps/erp-web/e2e/task-time.spec.ts` keeps receive payment under budget by the Keystroke-Level Model (6.6 s by keyboard today).
- **Feedback in product**: "Send feedback" in user menu (screenshot + text → vendor support via control plane). **Built (P9-13):** type (problem / idea / question), message, the current path, an optional screenshot (screen sharing or an attached image, scaled to JPEG ≤ 700 KB); hidden when the client turns off `core_admin.feedback`. Stored on the client's server, listed for admins at *Administration ▸ Feedback sent*, forwarded by the agent to the control plane's *User feedback* inbox.
- **UX debt** tracked as issues with label `ux` and fixed each sprint.
