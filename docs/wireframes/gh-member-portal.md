# Member portal

**Status:** Approved · **Gates:** P5b-12 · **Sources:** docs/14 §3.2, §4, §14, docs/08-MODULES/group-housing.md §13, §15, §17, docs/09 §1.1, §2.3

## 1. Purpose & context

- **Job to be done:** a member (buyer in a group project) checks, on their phone, what they owe
  and paid, downloads receipts, pays online, sees their apartment once allocated and how the
  project is progressing — without calling the office. They only ever see their own data.
- **Personas:** members (mostly phone, many first-time users, often reading Bangla), members
  abroad (e-mail invitation, online payment); office staff who invite members.
- **Entry points:** invitation SMS/e-mail link → set password (first login); `/portal` login;
  installment reminder SMS link ("Pay your December instalment"); lottery result notification.
- **Permissions:** `gh.portal.account.read`, `gh.portal.account.update` (contact fields only),
  `gh.portal.installments.read`, `gh.portal.apartment.read`, `gh.portal.progress.read`,
  `gh.portal.pay` — all with data scope `self` (09 §2.3) for users of kind `member`. Office
  side: `gh.member.update` to invite / resend / disable a portal account. Pages without
  permission are not in the navigation.

## 2. Layout

### Phone (< 768) — the primary layout

```
┌ Nexus · Lake View Tower ───────── [ বাংলা ] [ ☰ ] ┐
│ Hello, Rahim Uddin                                 │
│ ┌ Next instalment ──────────────────────────────┐ │
│ │ ৳ 35,000.00 due 15 Dec 2026                    │ │
│ │ Overdue ৳ 0.00 · Paid so far ৳ 8,40,000.00     │ │
│ │ [ Pay now ▸ ]                                  │ │
│ └───────────────────────────────────────────────┘ │
│ ┌ My apartment ─────────────────────────────────┐ │
│ │ Not allocated yet · lottery planned Mar 2027   │ │
│ └───────────────────────────────────────────────┘ │
│ ┌ Project progress ─────────────────────────────┐ │
│ │ ▓▓▓▓▓▓▓░░░ 7 of 12 milestones                  │ │
│ │ Now: 4th floor slab · Next: lift installation  │ │
│ └───────────────────────────────────────────────┘ │
│ ┌ Recent payments ──────────────────────────────┐ │
│ │ 14 Nov  ৳ 35,000.00  DP-…-0312  [ Receipt ⤓ ] │ │
│ │ 15 Oct  ৳ 35,000.00  DP-…-0277  [ Receipt ⤓ ] │ │
│ │ [ All installments ]                           │ │
│ └───────────────────────────────────────────────┘ │
├───────────────────────────────────────────────────┤
│ [ Home ] [ Installments ] [ Apartment ] [ Account ]│ «bottom tab bar»
└───────────────────────────────────────────────────┘
```

**Installments:** full-tenure schedule grouped by year (month · due · paid · status ● Paid /
● Due / ● Overdue), filter by year, member ledger (running balance) toggle, receipts download,
"Pay now" for due/overdue months (oldest first; amount editable down to the next due).

**Apartment:** after allocation — apartment, floor, type/size, building; handover steps
(checklist, dates) and the allotment letter PDF; before allocation — entitlement (type/size) and
the lottery date; after the draw — link to the verification page.

**Account:** name, member no, units and Group, the original land purchase they bought into;
editable phone/e-mail/address (others: "Ask the office to change this" → creates a request);
language; change password; sign out.

**Progress:** milestones reached with dates, tasks by state (counts), "what is happening now and
next" text; costs only if the project setting allows.

### Tablet (768–1023) and desktop (≥ 1280)

Same pages, centred 2-column layout (cards side by side), top navigation instead of the bottom
tab bar. No office shell, no sidebar, no company switcher.

## 3. States

| State | What the user sees |
|---|---|
| First login | Invitation link → set password (rules shown) → language choice → Home |
| Expired / used invitation | "This invitation has expired. Ask the office to send a new one." with office phone |
| Loading | Card skeletons (▓▓▓) |
| Empty | No installment plan yet: "Your instalment schedule will appear once the project's plan is approved." |
| Overdue | Next-instalment card in danger: "৳ 70,000.00 overdue (2 months)" + Pay now |
| Payment pending / failed | Return from the gateway: "Payment received — receipt will be ready in a minute." / "Payment failed or cancelled. Nothing was charged." with Retry |
| Error | Card-level error with Retry; other cards still show |
| Not found / other member's id | Same "Not found" page for a record that doesn't exist or isn't theirs (no difference leaks) |
| Account disabled | Login shows "Your portal access is turned off. Contact the office." |
| Offline | Offline banner; last loaded figures with time; Pay disabled with reason |

## 4. Interactions & keyboard

- Large touch targets (≥ 44 px), bottom tab bar with labels, back always to the previous tab.
- Pay now → amount (pre-filled with the next due; editable) → online gateway (SSLCommerz, if
  licensed) → return page; the receipt is issued only from the gateway's confirmed callback.
- Language toggle on every page (EN ⇄ BN), remembered on the account.
- Keyboard on desktop: tab order follows the cards; Enter on a card opens its page.

## 5. Data & rules

- Users of kind `member` linked from `gh_members.portal_user_id`; invitations from the member
  record (office), first-login password change.
- Every portal endpoint filters by the signed-in member (scope `self`) in the repository layer;
  direct ids of other members' records return 404 (same as not found).
- Data shown: roster rows of the member, `gh_member_installments` + deposits, receipts (print
  templates), allocation and handover, project milestones/tasks summary.
- Contact edits write to the party with audit (actor = the member user); other changes create a
  request for the office.
- Online payment creates a pending payment; the deposit and voucher (fund book) are created only
  on the gateway's verified callback (idempotent).

## 6. EN / BN

- BN is first-class: many members read Bangla; amounts with lakh grouping and Bangla digits in
  BN; dates "১৫ ডিসেম্বর ২০২৬".
- Receipt and allotment-letter PDFs in the member's language.
- Short labels on the bottom tab bar in BN ("হোম", "কিস্তি", "ফ্ল্যাট", "অ্যাকাউন্ট") — checked
  for fit at 320 px width.

## 7. Acceptance notes

- A member can't reach any other member's data, incl. by direct ids (API and UI).
- Phone-first: every page passes at 320 px width with no horizontal scroll; axe clean.
- Paying online creates exactly one deposit on a repeated callback.
- Invitation → set password → Home works end to end.

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Login by phone number + OTP instead of username/password? *Proposed:* phone + password now
   (SMS cost per login avoided), OTP later as an option.
2. Should members see other roster members' names (e.g. lottery results list)? *Proposed:* no —
   only their own result and the verification page without names.
3. Show project costs (budget vs actual) to members? *Proposed:* off by default; a project
   setting turns it on.
