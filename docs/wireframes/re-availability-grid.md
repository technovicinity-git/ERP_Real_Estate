# Unit availability grid

**Status:** Approved · **Gates:** P5-04 · **Sources:** docs/14 §5, docs/08-MODULES/real-estate.md §2.4, §3.1–3.2, §7

## 1. Purpose & context

- **Job to be done:** "Which units in this building can I offer right now, at what price — and
  hold or book one for this customer." Also the management view of a project's sales status.
- **Personas:** sales executive (on a call or at the site office), sales manager, management.
- **Entry points:** menu Real estate ▸ Units (default view = grid), project page "Availability",
  command palette "Units", deep link `/real-estate/projects/:id/availability?building=B&floor=7`.
- **Permissions:** `re.unit.read` (screen), `re.hold.create`, `re.hold.release`,
  `re.booking.create`, `re.unit.block`, `re.sale.read` (View sale). Actions the user lacks are
  **hidden** in the side panel (14 §6). Record scope by project (user ↔ project assignment):
  the project picker lists only assigned projects.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ─────────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Real estate / Projects / Lake View Residence / Availability ───────────────────────┤
│         │ Availability — Lake View Residence            [ Lake View Residence ▾ ]  [ ⋯ ]     │
│         │ ┌ Building A ┬ Building B ┬ Building C ┐  «tabs; count per tab: A · 12 available»   │
│         │ └────────────┴────────────┴────────────┘                                          │
│         │ Filters: [ Type ▾ ] [ Size sft 1000–1600 ] [ Facing ▾ ] [ Price ৳ ▾ ] [ Status ▾ ]  │
│         │          [ Clear all ]                                  Zoom [ − ] 100% [ + ]      │
│         │ Legend: ● Available 12 ● Held 3 ● Booked 9 ● Sold 30 ● Registered 4               │
│         │         ● Handed over 2 ● Blocked 1 ● Not for sale 3      «counts follow filters»   │
│         │ ┌──────┬────────┬────────┬────────┬────────┐ ┌ Unit A-5 ────────────── [ ✕ ] ┐   │
│         │ │Floor │ A      │ B      │ C      │ D      │ │ ● Available   Flat · 3 bed   │   │
│         │ ├──────┼────────┼────────┼────────┼────────┤ │ 1,450 sft · South · Lake view │   │
│         │ │ 10   │●Sold   │●Sold   │●Booked │●Avail  │ │ Rate  ৳ 5,500 / sft           │   │
│         │ │  9   │●Avail  │●Held   │●Sold   │●Avail  │ │ Base+premium ৳ 83,73,750.00   │   │
│         │ │  8   │●Sold   │●Avail  │●Avail  │●Blocked│ │ Parking ৳ 3,00,000.00         │   │
│         │ │ ...  │        │        │        │        │ │ Charges ৳ 2,50,000.00         │   │
│         │ │  5   │●Avail ◂│●Sold   │●Booked │●Sold   │ │ Total ৳ 89,23,750.00          │   │
│         │ │ ...  │        │        │        │        │ │ ───────────────────────────── │   │
│         │ │ G    │●NFS    │●NFS    │ Shop 1 │ Shop 2 │ │ [ Book unit ▸ ] [ Hold 48 h ] │   │
│         │ │ B1   │ Parking P-01 … P-24  «row collapsed»│ │ [ Block ] ⋯                   │   │
│         │ └──────┴────────┴────────┴────────┴────────┘ │ Floor plan ▸  Price history ▸ │   │
│         │  «cells: code + status text + colour; hover   └───────────────────────────────┘   │
│         │   card after 300 ms; selected cell ◂»          «side panel; grid narrows»          │
└─────────┴─────────────────────────────────────────────────────────────────────────────────────┘
```

Cell (normal zoom): `A-5` on line 1, status word on line 2, size on line 3 at ≥ 125% zoom.
Hover card (and focus card for keyboard): code, type, size, facing, total price, status,
**holder / buyer name and hold expiry** (only with `re.sale.read`).

Held unit in the side panel shows: "Held for Rahim Uddin until 4 Dec, 6:30 PM (in 22 h)",
actions `[ Book unit ▸ ]` (pre-fills the customer) and `[ Release hold ]`.
Booked / sold unit shows customer, sale no and `[ View sale ▸ ]`.

### Tablet (768–1023)

Same grid; the side panel opens as a right **sheet** over the grid (not beside it); filters
collapse into `[ Filters (2) ]` button opening a sheet. Grid scrolls horizontally with the
**floor column sticky**.

### Phone (< 768) — "list by floor" (14 §5)

```
┌───────────────────────────────┐
│ Lake View Residence ▾         │
│ [ A ] [ B ] [ C ]  «building» │
│ [ Filters (2) ]  12 available │
│ ▸ Floor 10  · 1 available     │
│ ▾ Floor 9   · 2 available     │
│ ┌───────────────────────────┐ │
│ │ A-9  ● Available          │ │
│ │ 1,450 sft · South         │ │
│ │ ৳ 89,23,750.00         ›  │ │
│ └───────────────────────────┘ │
│ ┌───────────────────────────┐ │
│ │ B-9  ● Held · 22 h left   │ │
│ └───────────────────────────┘ │
├───────────────────────────────┤
│ «tap card → full-screen unit  │
│  sheet with sticky actions»   │
│ [ Book unit ▸ ] [ Hold ]      │
└───────────────────────────────┘
```

Default filter on phone: **Available** (the field task is "find one to offer"); one tap clears it.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Tabs + filter bar render at once; grid as a `▓` skeleton matrix with the building's real floor/column count when known (else 10 × 4) |
| Empty project | No buildings yet: EmptyState "This project has no buildings yet — Add building" (action only with `re.project.update`) |
| No match | Filters exclude everything: grid stays (shape), all cells dimmed, banner "No units match these filters — Clear filters" |
| Error | ErrorState in the grid area with Retry and request reference; tabs and filters stay usable |
| No permission | Screen: access-denied page. Per action: hidden. Holder names hidden without `re.sale.read` ("Held") |
| Offline | Offline banner; grid shows last loaded data with "Updated 10:42" and actions disabled ("Can't hold or book while offline") |
| Stale / race | Someone else held/booked the unit first: the action fails with 409; panel refreshes in place: "A-5 was just booked by another user" — never a silent overwrite |
| Live update | Grid refetches every 60 s while visible + on focus; changed cells pulse once (respects reduced motion) |

## 4. Interactions & keyboard

- Grid is an ARIA **grid**: one tab stop; arrow keys move between cells; Home/End row ends;
  PageUp/PageDown 5 floors; Enter or Space opens the side panel; Esc closes it and returns focus
  to the same cell.
- Each cell's accessible name: "A-5, floor 5, available, 1,450 square feet, 85 lakh 25 thousand taka".
- Tab order: project picker → building tabs → filters → zoom → legend (legend items are
  toggle filters: click "● Held" = show only held) → grid → side panel actions.
- **Hold**: opens a small dialog — customer (search or quick-create lead), duration (default
  48 h from settings, max from settings), optional hold money. Confirm text: "Hold A-5 for Rahim
  Uddin until Thu 4 Dec, 6:30 PM? Other users can't hold or book it until then." Success toast with
  "Book now" link; cell turns Held.
- **Book unit** → booking wizard with unit pre-selected (and customer if held).
- **Block**: reason required; confirm "Block A-5? It will not be offered for sale until unblocked."
- Zoom: Ctrl + / Ctrl − when grid focused; remembered per user.
- Print / export (⋯ menu): PDF of the current building with legend and counts; XLSX of the
  filtered units.

## 5. Data & rules

- Unit fields from `re_units`: code, unit_type, size_sft, bedrooms, facing, view, total_price
  (formula), status, ownership (landowner units show "Landowner share" badge, status
  `not_for_sale`).
- Status colours = the status tokens (14 §2, `StatusBadge`): available, held, booked, sold,
  registered, handed_over, blocked, not_for_sale. Colour is never the only signal (text in cell).
- Price shown = current price list (effective-dated) incl. premiums (floor, corner, south); the
  side panel shows the breakdown. Amounts are server-computed Decimal strings.
- Hold: one active hold per unit (DB partial unique index) → concurrent holds: one wins, the
  other sees the 409 message. Auto-release job at expiry; the cell updates on next refetch.
- Status changes only via services (hold, booking confirm, block) — never by editing the cell.
- Performance: 500 units render < 1 s (P5-04 AC): one request returns the building's units in a
  compact shape; cells are plain elements, virtualised beyond 40 floors.

## 6. EN / BN

- Status words in BN are longer (e.g. "হস্তান্তরিত", "বিক্রয়ের জন্য নয়"): cells use the short
  status label from the status metadata (`label.short`) when width < 96 px; full label in hover card.
- Unit codes stay Latin (A-5). Prices in BN use Bangla digits and lakh grouping (`৳ ৮৫,২৫,০০০.০০`).
- Relative hold time: "২২ ঘণ্টা বাকি".

## 7. Acceptance notes

- E2E: filter to Available + South → only those cells highlighted, counts updated; keyboard-only:
  arrow to a cell, Enter, Hold with customer, success toast, cell shows Held.
- Race: two sessions hold the same unit → exactly one succeeds; the other sees the conflict text.
- 500-unit fixture renders < 1 s (Performance mark) on the desktop project.
- axe clean with panel open (EN/BN, light/dark); phone list by floor works.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should Booked/Sold cells show the buyer's name on the cell itself for managers, or only in the hover card? (Proposed: hover card only — privacy on shared screens.)
2. Plot projects (`unit_type = plot`) use the future SVG layout map (real-estate §7); until then, show plots as a block × road list? (Proposed: yes, same grid with "Block" instead of "Floor".)
3. Is a "Compare 2–3 units" tray needed for sales calls? (Proposed: later.)
