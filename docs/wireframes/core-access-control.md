# Access Control · Users, roles, permission matrix, separation of duties

**Status:** Draft · **Gates:** P1-04b · **Sources:** docs/09 §2.6–2.7, docs/14 §4.1–4.6, docs/08-MODULES/core-admin.md

> Built together with P1-04b (decision of 2026-12-03: wireframe and code reviewed together). Approve
> or request changes in the P1-04b review; P1-04c (view-as, compare, import/export, delegation and
> data-assignment screens, time-window/condition editors, second-admin approval) extends these screens.

## 1. Purpose & context

- **Job to be done:** the client's administrator decides who can do what — without the vendor: creates
  users, bundles permissions into roles, gives roles per company, adds exceptions, and checks the
  result.
- **Personas:** client Super Admin / IT administrator; an HR or branch manager trusted to give roles.
- **Entry points:** sidebar Administration → Users · Roles & permissions · Separation of duties;
  command palette; links between a role and its holders.
- **Permissions:** `menu.admin.users|roles|sod` (menu), `core.user.read|create|update`,
  `core.role.read|create|update|delete|assign`, `core.rbac.override`, `core.rbac.sod`. Missing
  permission → the action is hidden; opening a screen directly → access-denied state.

## 2. Layout

### Desktop (≥ 1280)

```
┌ shell ──────────────────────────────────────────────────────────────────────────────┐
│ Users                                                            [ New user ]        │
│ People who can sign in, their companies and roles.                                   │
│ Search [ name, username or e-mail      ]   Status [ All ▾ ]                          │
│ ┌──────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Name ▲          Username   E-mail             Phone        Status   Roles   Last │ │
│ │ Salma Begum     salma      ***********test    0171…5678    ●Active  Sales…  2h   │ │
│ │ …                                                                                 │ │
│ ├──────────────────────────────────────────────────────────────────────────────────┤ │
│ │ Page 1 of 3 · 61 users                                   [ Previous ] [ Next ]   │ │
│ └──────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────┘

User: Salma Begum  ●Active   salma · This is you
[ Profile | Companies | Roles | Overrides | Effective permissions | History ]
 Roles:  Role              Where                       [Remove]
         Sales viewer      All companies
         Collector         Demo Developers Ltd.
 Give a role:  Role [ choose ▾ ]  Where [ All companies ▾ ]  [ Give role ]
 ⚠ Saved, but these separation-of-duties rules now apply: …   (warn mode)

Role: Sales viewer  ●Active   sales_viewer · 3 users
[ Permissions | Menus & reports | Field access | Users | History ]
 Find a permission [            ]
 Real estate                                              [ Select all in Real estate ]
 ┌Record type──┬View┬Create┬Edit┬Delete┬Approve┬Post┬Cancel┬Export┬Print┬Other──────┬Scope──────┐
 │ units       │ ☑  │      │    │      │       │    │      │  ☐   │     │☐ write ☐block│This company▾│
 │ bookings    │ ☑  │  ☐   │    │      │  ☑    │    │  ☐!  │      │ ☐   │           │My projects▾│
 │   Amount limits: Approve bookings — up to [ 200000.00 ]                                    │
 └─────────────┴────┴──────┴────┴──────┴───────┴────┴──────┴──────┴─────┴───────────┴────────────┘
 ┌ 3 unsaved changes ─────────────────────────────────────────── [ Discard ] [ Save ] ┐  (sticky)

Field access (User):  Field         Hidden  Masked  Read  Edit
                      E-mail ⚠PII     ○       ●       ○     ○
```

### Tablet (768–1023)

Same screens; the sidebar is a rail; the matrix and lists scroll horizontally inside their cards with
the first column sticky.

### Phone (< 768)

Lists keep name, status and roles; other columns scroll inside the card. Tabs scroll sideways. The
matrix scrolls inside its card (record-type column sticky); the page itself never scrolls sideways.
The save bar spans the screen width at the bottom.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Skeleton rows / skeleton header; `aria-busy` |
| Empty | Users: "No users yet" + create; filtered: "No users match" + clear filters. Roles: "No roles yet". SoD: "No rules yet" + why they matter |
| Error | Error state with retry and request id (14 §6) |
| No permission | Actions hidden; screen opened directly → access-denied state |
| Offline | Shell offline banner; saves fail with the network message, nothing is lost |
| Locked / read-only | Super Admin role: info alert "system role", all inputs disabled. No `core.role.update`: "You can view this, but not change it" |
| Conflict | SoD block: danger alert listing each conflicting pair; nothing is saved, the save bar stays. Last Super Admin / self-protection: plain-words alert |

## 4. Interactions & keyboard

- Tab order follows reading order: search → filters → table links → pagination; matrix: module
  "select all" → each row's checkboxes left to right → scope select → limit inputs.
- Space toggles a checkbox; Enter on Save in the save bar saves; Esc closes dialogs (focus returns).
- Unsaved changes: the save bar appears with the count; reloading or closing the tab asks first.
- Disabled actions keep a reason: Delete on a role in use / Super Admin is `aria-disabled` with a
  tooltip ("People hold this role…").
- After creating a user or role, the new record opens; toasts confirm saves.

## 5. Data & rules

- Users list: row scope from the admin's own `core.user.read` scope; columns from their field access
  (hidden → column gone; masked → `*****1234`); writes refuse fields they can't edit (`FIELD_FORBIDDEN`).
- New user: username (3–64, lower case), name, e-mail, phone, temporary password (policy ≥ 10), companies
  (≥ 1) and default; the user must change the password at first sign-in.
- Roles: key `^[a-z][a-z0-9_]{1,63}$` (fixed after creation), EN/BN names. Clone copies permissions and
  field access. Delete only when nobody holds it. Super Admin can't be edited, cloned or deleted.
- Matrix: one scope per row (portal rows fixed to `self`, scope-less keys `all`); limits only on
  limit-capable keys, money with 2 decimals; conditions/time windows kept as-is (edited in P1-04c).
- Separation of duties: on save of a role, on giving a role, on an allow override — block → refused
  (422 `sod_conflict`), warn → saved with warnings.
- Guards: the last active Super Admin can't lose the role or be deactivated; nobody removes their own
  roles, denies themselves or deactivates themselves.
- Every change is audited (`rbac_change`, user `create`/`update`) and shown in History.

## 6. EN / BN

- Long Bangla labels wrap in tabs and buttons; matrix headers stay one line (scroll inside the card).
- Counts and page numbers in Bangla digits; amounts with `MoneyText` (lakh/crore grouping).
- Role names have EN and optional BN; BN falls back to EN.

## 7. Acceptance notes

- E2E: admin creates "Sales viewer" (view users, Users menu, e-mail masked), gives it to Salma; Salma
  then sees only the Users menu, masked e-mails and no "New user".
- E2E: removing Super Admin from the only Super Admin shows the guard message.
- E2E: an SoD block rule stops saving a role that holds both permissions; nothing is saved.
- axe clean on lists, role editor and effective permissions; EN + BN screenshots; phone has no page-level
  horizontal scroll.

## 8. Open questions

1. Should "Give a role" also offer a branch limit per company now, or wait for branch access in P1-04c?
2. Should high-risk ticks ask for a confirmation in the matrix before the second-admin approval of P1-04c exists?
