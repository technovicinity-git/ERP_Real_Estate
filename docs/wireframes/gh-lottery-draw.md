# Lottery draw (commit, draw, reveal, verify)

**Status:** Approved · **Gates:** P5b-11 · **Sources:** docs/14 §4, §14, docs/08-MODULES/group-housing.md §10, §15, §16, §18

## 1. Purpose & context

- **Job to be done:** allocate the finished apartments to roster members fairly and verifiably,
  in a meeting in front of witnesses (often projected on a screen): check apartments against
  entitlements, commit a secret seed (publish its hash), run the draw, reveal the seed, publish
  the result and let anyone verify it from the seed.
- **Personas:** allocation officer (prepares and runs the draw), committee members (witnesses,
  sign), members (watch; later see their result in the portal), auditors (verify).
- **Entry points:** Group project ▸ Allocation tab ▸ "Lottery draw"; menu Group housing ▸
  Allocation ▸ Lottery draws; needs-attention ("Inventory ready for the draw").
- **Permissions:** `gh.lottery.read` (view, verification report), `gh.lottery.prepare` (pools,
  commit seed, witnesses), `gh.lottery.draw` (run and reveal), `gh.lottery.redraw` (re-draw with
  reason, via approval), `gh.allocation.read` (result register). Buttons without permission
  are hidden; verification is open to every `gh.lottery.read` holder.

## 2. Layout

### Desktop (≥ 1280) — four steps on one page

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Group housing / Lake View Tower / Allocation / Draw LD-2027-0001 ───────────────┤
│         │ Lottery draw LD-2027-0001 · ● Seed committed           [ Presentation mode ⛶ ]   │
│         │ ① Check ✓ ── ② Commit ✓ ── ③ Draw ── ④ Reveal & verify                          │
│         │ ┌ ① Apartments vs entitlements ─────────────────────────────────────────────────┐ │
│         │ │ Type  Size      Apartments  Entitled  Landowner (allocated first)  Pool       │ │
│         │ │ 3A    1,150 sft     40          40        4 (by agreement)          36  ✓     │ │
│         │ │ 3B    1,250 sft     48          48        6                          42  ✓     │ │
│         │ │ 4A    1,600 sft     16          16        —                          16  ✓     │ │
│         │ └──────────────────────────────────────────────────────────────────────────────┘ │
│         │ ┌ ② Commitment ─────────────────────────────────────────────────────────────────┐ │
│         │ │ Seed hash (SHA-256), published 14 Mar 2027 10:02:                              │ │
│         │ │ 9f2c 41ab 77e0 … 03d1   [ Copy ] [ Print for the notice board ]                │ │
│         │ │ Witnesses: Abdul Karim (chairman) · Nasima Akter (secretary) · [ + Witness ]   │ │
│         │ └──────────────────────────────────────────────────────────────────────────────┘ │
│         │ ┌ ③ Draw ───────────────────────────────────────────────────────────────────────┐ │
│         │ │ Pool 3A (36 tickets) → 36 members.  The draw uses the committed seed.           │ │
│         │ │                                                  [ Run the draw ▸ ]            │ │
│         │ └──────────────────────────────────────────────────────────────────────────────┘ │
│         │ ┌ ④ Result (after the draw) ────────────────────────────────────────────────────┐ │
│         │ │ #  Member                    Apartment  Floor  Type                            │ │
│         │ │ 1  M-0042 Rahim Uddin        B-7        7      3B                              │ │
│         │ │ 2  M-0017 Nasima Akter       A-3        3      3A                              │ │
│         │ │ …        [ Reveal seed ▸ ] [ Verification report ] [ Allotment letters ]      │ │
│         │ └──────────────────────────────────────────────────────────────────────────────┘ │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Presentation mode** (projector, full screen, large type): the current pool, a running
reveal of results row by row (member → apartment) at a readable pace with Pause, the seed hash
always visible at the top. No navigation chrome; Esc leaves.

**Verification report** (print/PDF and a page anyone with read access can open): seed, its hash,
the algorithm and version, pools, the full ordered result, and "Re-run the draw from the seed"
→ "✓ The same 104 allocations".

### Tablet (768–1023)

Steps stack; tables scroll horizontally with the member column sticky. Presentation mode works.

### Phone (< 768)

Read only: status, hash, result search ("Find a member or apartment"), verification report.
Running a draw on a phone is not offered.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Step skeletons |
| Entitlement mismatch | ① shows the row in danger: "3B: 48 apartments, 50 entitled — 2 more entitlements than apartments." Commit disabled with that reason (the draw is blocked) |
| Not ready | "Apartments of this project aren't set up yet (real-estate units)." link to inventory |
| Committed | ② read-only, hash shown; ③ enabled for `gh.lottery.draw` |
| Drawing | Button busy ("Drawing…"); the draw is one server transaction; result appears after |
| Drawn, not revealed | Result visible; "Reveal seed" required before letters/portal publishing |
| Revealed & verified | Banner "Verified: the revealed seed matches the published hash and re-runs to the same result." |
| Re-draw requested | Banner "Re-draw requested by … (reason) — waiting for approval"; previous result kept read-only |
| Error | Inline alert with Retry; a failed draw leaves no partial result |
| No permission | Access-denied page |
| Offline | Offline banner; Commit/Draw/Reveal disabled with reason |

## 4. Interactions & keyboard

- Commit: "Commit seed" generates the seed **on the server** (CSPRNG), stores it sealed, shows
  only its hash; confirm dialog "After committing, the pools can't change."
- Run the draw: confirm dialog listing witnesses present (checkboxes) — at least the number set
  in settings; focus moves to the result heading after.
- Reveal: confirm; then the hash check runs and the verified banner appears.
- Presentation mode: Space pause/resume, →/← next/previous result, `F` full screen, Esc exit.
- Result table: `/` focuses the search; Enter on a row opens the allocation.

## 5. Data & rules

- `gh_lottery_draws`: project, pools (type/size, ticket counts), `seed_hash`, `seed` (stored only
  after reveal; sealed before), algorithm id/version, witnesses (committee seats), status
  `prepared|committed|drawn|revealed|superseded`, result; `gh_allocations` (`draw_id`,
  `roster_id`, `unit_id`) recorded both ways.
- Landowner apartments are allocated first by agreement and excluded from pools.
- Deterministic shuffle (seeded CSPRNG, documented algorithm) per pool; members ordered by
  roster number before the shuffle so the input is reproducible.
- Re-draw: reason + approval; previous draw `superseded`, kept with its result.
- Events: result published → notify each member (portal + SMS) — after reveal only.

## 6. EN / BN

- Presentation mode in the meeting's language (switch EN/BN in the toolbar); member names in the
  member's chosen script (`name_bn` when BN and present).
- Hash shown in grouped hex (same in both languages, Latin digits).
- Allotment letters print in each member's preferred language.

## 7. Acceptance notes

- Same seed → same allocation (re-run in the verification report and an API test).
- The committed hash matches the revealed seed; a tampered seed fails verification.
- Entitlement mismatch blocks the commit and the draw (UI and API).
- Result is recorded both ways (member → apartment, apartment → member).

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should members also be able to verify (a portal page with seed, hash and their result)?
   *Proposed:* yes, a read-only verification page in the portal after reveal.
2. Minimum number of witnesses: setting default 2 (proposed) or 3?
3. Draw per pool one by one in the meeting (proposed, better for presentation) or all pools at
   once?
