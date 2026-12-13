# Studio · Form designer

**Status:** Approved · **Gates:** P3-09 · **Sources:** docs/04 §3.1 (4), §3.2, docs/03 §4.1 (Expr), §6 (FormDefinition)

> **Build note (P3-09, 2026-12-05):** built as specified; drag and drop is native HTML5 (mouse) plus the keyboard pick-up pattern — no drag library. The phone preview shows the width; columns collapse by viewport in the runtime renderer. See docs/12 decisions.

## 1. Purpose & context

- **Job to be done:** a vendor consultant lays out a client's form — tabs, sections, columns,
  fields, child tables, registered components, visibility rules — and sees exactly what the
  runtime will render, before publishing in a config package. Output = a valid
  `FormDefinition` overlay (never client production data).
- **Personas:** vendor consultant (daily), vendor admin (reviews before publish).
- **Entry points:** Studio ▸ client ▸ Entities ▸ `real_estate.unit` ▸ Forms ▸ `unit.default`
  (edit) or New form; from Diff & Publish "changed forms".
- **Permissions:** Studio is control-plane (vendor staff only, MFA). `studio.form.edit`;
  publishing needs `studio.package.publish` (Studio keys, docs/04 §1, decided with this
  wireframe's approval).

## 2. Layout

### Desktop (≥ 1440 recommended; ≥ 1280 supported)

```
┌ Studio · Acme Developers (draft d-118) · Entities / Unit / Forms / unit.default ──────────────────────┐
│ unit.default · Edit form   Modes: [x] Create [x] Edit [x] View   ● Valid   Saved 11:02  [ Validate ] [ Save ▸ ]│
├ Palette ──────────────┬ Canvas ────────────────────────────────────────────┬ Properties ─────────────────┤
│ [ Search fields ____ ]│ [ Details ][ Pricing ][ Documents ] [ + Tab ]       │ Field · facing              │
│ Fields (unit)         │ ┌ Section: Location · 2 columns ──────── ⋯ ┐      │ Label  EN [ Facing       ]  │
│  ⠿ code        text   │ │ ⠿ Project*        │ ⠿ Building*          │      │        BN [ মুখ          ]  │
│  ⠿ unit_type   select │ │ ⠿ Floor*          │ ⠿ Code*              │      │ Required ( ) No (•) Rule ▸  │
│  ⠿ size_sft    decimal│ └──────────────────────────────────────────┘      │ Read-only [ ]               │
│  ⠿ facing      select │ ┌ Section: Features · 3 columns ─────── ⋯ ┐      │ Col span [ 1 ▾ ]            │
│  ⠿ view        text   │ │ ⠿ Type*  │ ⠿ Size (sft)* │ ⠿ Bedrooms    │      │ Visible if  (•) Always       │
│  …  «used fields     │ │ ⠿ Facing◂│ ⠿ View        │ + drop here   │      │   ( ) Rule ▸                │
│      greyed + ✓»      │ └──────────────────────────────────────────┘      │ Help text EN/BN [ … ]       │
│ Layout                │ ┌ Child table: images ─────────────────── ⋯ ┐     │ ─────────────────────────── │
│  ⠿ Section            │ │ columns: file, caption · editable          │     │ Source: base field          │
│  ⠿ Child table        │ └──────────────────────────────────────────┘      │ (overrides only label,      │
│  ⠿ Static note        │ [ + Section ]                                      │  required, visibility…)     │
│ Components            │                                                    │                             │
│  ⠿ re.UnitPicker      │                                                    │                             │
│  ⠿ re.Installment…    │                                                    │                             │
├───────────────────────┴───────────────────── Preview: [ Edit ] Desktop ▾ Sample record ▾ ─ [ Open preview ]┤
│ Problems (1): ⚠ Field "parking_price" is required in the entity but not on any tab of this form  [ Show ]│
└───────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Rule builder** (Visible if / Required / Read-only "Rule ▸") opens a dialog: visual JSONLogic
  — rows of `[ field ▾ ] [ operator ▾ ] [ value ]`, All/Any groups, nested once; live "Matches the
  sample record: Yes"; "View JSON" toggle (read-only for consultants, editable for admins).
- **Preview**: renders the real runtime form renderer (`packages/ui` form renderer, same code as
  erp-web) with a sample record; Desktop / Tablet / Phone width; Create / Edit / View mode;
  language EN/BN.

### Smaller screens

Studio is a desktop tool: below 1280 px a notice "The form designer needs a wider screen"; the
form can still be previewed and validated read-only.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Three-pane skeleton |
| Invalid draft | Problems bar lists validation errors (from the control-api validator, 04 §3.2); Save allowed, **Publish blocked**; each problem links to the element |
| Base form locked parts | Base fields can't be removed, only hidden; tooltip explains "Comes from the base package" |
| Unsaved changes | "Unsaved" dot; leaving prompts "Discard changes to unit.default?" |
| Conflict | Another consultant saved this draft: "Changes by Farhan at 11:05 — Reload / Compare" |
| Package published since | Banner "You are editing draft d-118 based on release 2.4.0" |
| Error / offline | ErrorState / banner; local edits kept until reconnect |

## 4. Interactions & keyboard

- Drag-and-drop **and** a keyboard alternative (required, 14 §8): select an item → Space to
  "pick up" → arrow keys move between slots/sections/tabs → Space to drop → Esc to cancel; screen
  reader announcements ("Facing, moved to Features, column 1, position 2").
- Every canvas item has a ⋯ menu: Move to…, Duplicate (layout items), Remove from form, Rules.
- Ctrl+Z / Ctrl+Shift+Z undo/redo (history per session); Ctrl+S save draft.
- Adding a field: drag from palette, or select a slot and press Enter → field picker.

## 5. Data & rules

- Output is a `FormDefinition` (03 §6) stored as a `putForm` overlay operation in the client
  draft; selection by permission (`permission: form.unit.sales`) or record condition.
- Validation (control-api, against the release base snapshot): every referenced field exists;
  required entity fields appear in create mode (or have defaults); expressions parse and stay
  within depth/size limits; component names are registered; no role names anywhere.
- Preview uses sample data only (04: Studio never reads client production data).
- Base fields: overrides limited to label, help, required (stricter only), visibility, read-only,
  default, col span.

## 6. EN / BN

- Every label has EN + BN inputs side by side; the missing-BN count appears in Problems as a
  warning (not an error).
- Preview language toggle shows overflow problems early (long BN labels in 4-column sections).

## 7. Acceptance notes

- P3-09 AC: designer output validates, and renders identically in the runtime (snapshot test
  of the same definition rendered in Studio preview and erp-web).
- Keyboard-only: move a field to another section and add a visibility rule.
- Invalid draft blocks publish with a linked problem list.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Control-plane permission keys for Studio (e.g. `studio.form.edit`, `studio.package.publish`) are not defined (04 lists vendor roles only). Proposed: add a `studio.*` key set in 04/09 before P3-08, so Studio checks permissions, not roles (AGENTS rule 12).
2. Should consultants edit raw JSON? Proposed: admins only, behind "Advanced".
3. Multiple forms per entity: show a "Which users get this form" summary (permission + condition) in the header? Proposed: yes.
