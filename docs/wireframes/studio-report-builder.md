# Studio · Report builder

**Status:** Approved · **Gates:** P3-11 · **Sources:** docs/04 §3.1 (10), docs/03 §12 (ReportDefinition), docs/09 §2.1 (`report.<key>`)

> **Build note (P3-11, 2026-12-05):** built as specified except conditional sums and calculated columns (Q2), deferred until the runtime report engine evaluates them. Preview runs in memory on sample records with the SQL compiler's semantics (parity-tested). See docs/12 decisions.

## 1. Purpose & context

- **Job to be done:** build a client-specific report from metadata — source entity, joins via
  relationships, columns with formats and aggregates, filters and parameters, grouping, an
  optional chart — and preview it against **sample data**, without writing SQL.
- **Personas:** vendor consultant; vendor admin reviews.
- **Entry points:** Studio ▸ client ▸ Reports ▸ New report / edit; "Duplicate" from a base
  report.
- **Permissions:** `studio.report.edit` (Studio keys, docs/04 §1). At the runtime, access to
  the report is `report.<key>`.

## 2. Layout

### Desktop (≥ 1440 recommended)

```
┌ Studio · Acme Developers (draft d-118) · Reports / collection.by_officer ─────────────────────────┐
│ Collections by officer   Category [ Collections ▾ ]  Key collection.by_officer  ● Valid  [ Save ▸ ]│
├ Source & fields ──────────┬ Definition ────────────────────────────────────────────────────────────┤
│ Source: Collection ▾      │ Columns                                                    [ + Column ]│
│ ▾ Collection              │  ⠿ Officer (created_by.name)        text                group ▸ ⋯   │
│    ⠿ receipt_date  date   │  ⠿ Receipts (id)                    count                         ⋯   │
│    ⠿ amount        money  │  ⠿ Amount (amount)                  money  sum                    ⋯   │
│    ⠿ mode          select │  ⠿ Cheques pending (amount)         money  sum if status=received ⋯   │
│ ▸ Sale (sale_id)          │ Filters                                                    [ + Filter ]│
│   ▸ Unit                  │  receipt_date  between  param: Period*                               │
│     ▸ Project             │  status        not in   cancelled                                    │
│ ▸ Created by (user)       │ Parameters                                                 [ + Param ] │
│ «relationship tree:       │  Period*  date range  default: This month                            │
│  joins only via declared  │  Project  lookup Project  optional                                   │
│  relations»               │ Group by Officer · Order by Amount desc · Chart (•) Bar x=Officer y=Amount│
├───────────────────────────┴─── Preview (sample data) · Period [ Nov 2026 ] Project [ All ] [ Run ]─┤
│ Officer            Receipts   Amount           Cheques pending                                   │
│ Shamim Ahmed          42      ৳ 1,24,35,000.00 ৳ 8,00,000.00                                     │
│ Rupa Akter            37      ৳ 98,12,500.00   ৳ 0.00                                            │
│ Total                 79      ৳ 2,22,47,500.00 ৳ 8,00,000.00   [ Bar chart ▸ ]                   │
│ «sample data badge: "Sample data — not the client's records"»   SQL ▸ (read-only, admins)         │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- Column ⋯ menu: label EN/BN, format (money, date, percent, number), aggregate (sum, count,
  avg, min, max), "conditional sum" (filter on the aggregate), width, hide on phone.
- Adding a column: drag a field from the tree, or select it and press Enter.
- **SQL ▸** shows the compiled parameterized SQL (read-only, admins) to diagnose performance.

### Smaller screens

Desktop tool; below 1280 px preview only.

## 3. States

| State | What the user sees |
|---|---|
| New | Pick a source entity (searchable list with descriptions) → empty definition with guidance |
| Preview running | Table skeleton; Cancel |
| Preview slow / large | "Preview limited to 200 rows" note; "Query took 3.4 s on sample data — consider a filter on receipt_date" warning |
| Invalid | Problems: unknown field path, aggregate on a text column, required param without default used in a scheduled run, column label missing EN — Publish blocked |
| Error / offline | ErrorState in preview; definition stays editable |

## 4. Interactions & keyboard

- Relationship tree: arrow keys expand/collapse (tree pattern); Enter adds the field as a column.
- Columns list: reorder with keyboard (same pick-up/drop pattern as the form designer).
- Ctrl+Enter runs the preview; Ctrl+S saves.

## 5. Data & rules

- Output: `ReportDefinition` (03 §12) as `putReport`. Source = entity + joins through declared
  relationships only (whitelisted query builder; **no free SQL** from Studio). `sqlView`
  reports are vendor-coded and only selectable, not built here.
- RBAC row filters and field access are always applied at runtime (the preview runs as a
  sample "all access" user and says so).
- Money aggregates in SQL numeric; formatted by the runtime formatter (lakh grouping, ৳).
- Exports (XLSX/CSV/PDF) and scheduling are runtime features — the builder only sets defaults
  (default export format, schedulable yes/no).

## 6. EN / BN

- Column labels EN + BN; preview language toggle; numbers in BN preview use Bangla digits.

## 7. Acceptance notes

- Build "Collections by officer" from the tree, run preview on sample data, publish; at the
  runtime the report appears under `report.collection.by_officer` permission with the same totals
  on the same fixture data.
- Keyboard-only: add a joined field (Sale ▸ Unit ▸ Project ▸ name) as a column.
- Validator rejects an unknown field path and an aggregate on a text column.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Studio permission keys (same as form designer Q1).
2. Calculated columns (expressions over columns, e.g. "Collected %") in V1? Proposed: yes, using the same `Expr` evaluator, money-safe.
3. Should consultants be able to set the chart per report or let users switch? Proposed: default chart in the definition; runtime users can toggle chart/table.
