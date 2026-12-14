# Module: Real Estate (`real_estate`)

The flagship module. Depends on: `core_admin`, `accounting`, `crm` (optional), `payments_sslcommerz` (optional), `inventory` (optional). Optional = soft references only, no FKs (06 §1).

## 1. Sub-features (feature flags)
| Flag | Description |
|---|---|
| `real_estate.apartment` | Buildings/floors/flats — **not a feature** (P9-10): flats, plots and shops are the project/unit types, set up by the starter templates (04 §3.4) |
| `real_estate.plot` | Land plots / plot layout — not a feature, as above (Plot Developer BD: units default to `plot`, building = *Block*) |
| `real_estate.commercial` | Shops/offices/parking — not a feature, as above |
| `real_estate.landowner` | Joint-venture landowner agreements and share allocation |
| `real_estate.land_acquisition` | Land parcels (mouza/dag/khatian), deeds, mutation, purchase cost |
| `real_estate.construction` | Construction budget, progress, cost tracking per project |
| `real_estate.agents` | Agents/brokers and commissions |
| `real_estate.rental` | Lease contracts and rent billing |
| `real_estate.online_payment` | SSLCommerz payment links for installments |
| `real_estate.customer_portal` | Customer login to see statement — uses the same member portal area as group housing (group-housing §13): customers are users of kind `member`, data scope `self` |

**P9-10:** the unit's `landowner_agreement_id` is field group `landowner` of `real_estate.landowner`, so it leaves with the feature (before, a selection without landowners failed to merge: its lookup pointed at a disabled entity).

## 1.1 Built (P5-01..P5-04, P5-06)
- **Inventory** (P5-01): entities `real_estate.project` (cost centre created on save; row scope by project via `scopeFields`), `building` (floors created/updated from `floors_count` and `basements`), `floor` (read-only), `unit`. "Generate units" creates a building's units floor by floor (`A-5`, basements `A-B1`). The **unit status service** (`RealEstateService.changeStatus`) is the only way a status changes — the generic API refuses it and a database trigger refuses a raw UPDATE; every change is in the insert-only status history and the audit log. Transitions as in §2.4 plus `blocked ⇄ available` and `not_for_sale ⇄ available`. Block / unblock with a reason (`re.unit.block`). A unit can be deleted only while available or blocked; its price fields and place are fixed once held.
- **Land and landowners** (P5-02, features `real_estate.land_acquisition`, `real_estate.landowner`): land parcels; landowner agreements with landowners (shares add up to 100) and allocated units. A signed agreement's units become `ownership = landowner`, status `not_for_sale` — not offered, can't be held (AC); a held/booked/sold unit can't be allocated; terminating the agreement or dropping a unit puts it back on offer.
- **Price lists** (P5-03): effective-dated per project (the latest active list effective on the date is in force); rate rows by building / floor range / type / facing — the most specific matching row wins; premiums for floor, corner, facing, view or type, per sft, percent of base or fixed. Price = rate × area (sft; katha for plots) + premiums + parking (unless included) + utility + other, each line rounded half-up to paisa (exact decimals; `rules.ts` `computePrice`). "Apply" stores rate, base and total on available developer units; the breakdown is `GET /real-estate/units/:id/price`.
- **Availability grid** (P5-04, `/real-estate/availability`, deep link `/real-estate/projects/:id/availability?building=A`; menu Real estate ▸ Units): per the approved wireframe — project picker, building tabs with available counts, filters (type, size, facing, price) and legend toggles with counts, zoom (remembered on the device), ARIA grid (arrow keys, Home/End, PageUp/PageDown, Enter), cells with code + status text + colour, side panel with the price breakdown and Hold / Release / Block / Unblock (hidden without the permission, disabled offline), 409 race message, refetch every 60 s, phone list by floor starting on Available. 500 units render in under 1 s (measured mark `re.grid.render`, e2e). Book unit / Resume booking came with P5-07. Not yet: XLSX/PDF export (Print uses the browser; "Open as list" goes to the unit list), virtualisation beyond 40 floors, quick-create lead in the hold dialog (P5-05).
- **Holds** (P5-06): `POST /real-estate/holds` locks the unit row; one wins a simultaneous hold, the other gets 409 (race test with real concurrent requests; the partial unique index is the last line of defence). Customer = a party or a typed name + phone. Length from settings `real_estate.hold_hours` (48) up to `real_estate.hold_max_hours` (168). Release (`re.hold.release`); job `real_estate.hold_expiry` every 5 minutes. Holder names only with `re.sale.read`.

## 1.2 Built (P5-07, P5-08)
- **Booking wizard** (`/real-estate/bookings/new?unit=` from the grid's *Book unit*; `/real-estate/bookings/:id`; menu Real estate ▸ Bookings) per the approved wireframe `re-booking-wizard.md`: six steps (Unit, Applicants, Price, Payment plan, Documents, Review) with a summary panel. Starting a booking holds the unit for the draft (`re_holds.kind = draft`, "Held (draft booking)" in the grid; the grid's panel offers *Resume booking*); a second start on the same unit resumes the draft. The draft saves on every step change and every 20 s while there are edits (saves are queued, each with the version the previous one returned); Alt+← / Alt+→ change step and the step heading takes focus. Problems per step (`issues`) block confirming; the review step links to them.
- **Applicants and nominees**: applicants are customer parties (primary + co-applicants). *New applicant* checks the phone (last 10 digits) and NID against existing customers while typing: *Use this applicant*, or *Create anyway* with a reason (audited). The booking profile (father/mother/spouse, DOB, profession, passport, addresses, NRB) is kept per party. Nominees with relation and share — shares must add up to 100.
- **Price and discount**: the unit's price breakdown is frozen when the draft is made ready; if the price list changed since, the review asks to accept the new price. Discount none / amount / percent with a reason; above `real_estate.discount_approval_above` (default ৳1,00,000) confirming goes to approval.
- **Confirm** = the `confirm` transition of workflow `booking`: without approval → `confirmed` at once (number from series `re.booking` — admins create it on the Number series screen, it is not auto-created; unit → `booked`; schedule saved as revision 1; event `real_estate.booking.confirmed`, which marks the CRM lead won). With approval (discount above the limit, or a hand-edited schedule when `real_estate.custom_schedule_needs_approval` is on) → `pending_approval` (workflow `pendingState`, 03 §8) and the request goes to approvers with `re.booking.approve` in the inbox; the unit stays held (the expiry job skips it). Approve → confirmed as above; reject → back to draft. *Cancel booking* (confirmed, reason required): unit back on offer, open dues cancelled, event `real_estate.booking.cancelled`. Booking money receipt and the booking print come with collections (P5-10) and print templates (P5-17).
- **Payment plans** (P5-08, menu Real estate ▸ Payment plans, `re.payment_plan.*`): templates as in §2.6 (`basis percent | fixed | actual`, installments with count and frequency, offsets in days, milestone lines, rounding to 1/10/100/1000, remainder to the first or last percent line). Saving a plan checks it (percent lines add up to 100). **Schedule generator** `generateSchedule` (pure, exact decimals): fixed and actual lines take their amounts, percent lines share the rest, each rounded per the plan, the remainder goes to the first/last percent line so the dues add up to the net price **exactly** (unit-tested over many prices and roundings; Standard 36M on ৳75,00,000 → 39 dues). Installment dates step by month with the day clamped (31 Jan → 28 Feb). Milestone dues have no date until the project milestone is reached (`POST …/milestones/:key/reach`, project child `milestones`), which dates them and writes a revision.
- **Reschedule** (`re.schedule.reschedule`): edit dates and amounts; the dues must add up to the booking amount exactly, none below what was paid, paid dues can't be dropped, a reason is required. Every change writes an insert-only revision (`generated | rescheduled | milestone`) with the old rows; the booking page lists the history.
- Not yet: the salesperson is a party lookup (no user field type yet); agents (P5-13).

## 1.3 Built (P5-09, P5-10)
- **Sale from a booking** (P5-09): the booking workflow's `convert` transition (*Make the sale* on a confirmed booking, `wf.booking.convert`) runs hook `real_estate.booking.convert`: the unit goes booked → `sold` through the status service, the sale is numbered from series `re.sale` (prefix SA; the admin creates the series), agreement date = today, applicants and nominees are **copied** to `re_sale_applicants` / `re_sale_nominees` (transfers will change the sale, not the booking), and the booking's schedule rows and receipts get the `sale_id`. The booking becomes `converted`; event `real_estate.sale.created`. Sales are read through the generic API (`/e/real_estate.sale`, list *Sales*); generic writes are refused; agreement no./date and note are edited on Sale 360° (`re.sale.write`, version-checked). Direct sales without a booking are not offered yet.
- **Sale 360°** (`/real-estate/sales/:id`, wireframe `re-sale-360.md`): header with status, project · unit · size, applicants; cards computed on the server (`saleSummary`, exact decimals): total (without late fees/bounce charges), paid (= cleared + received-not-cleared, with "incl. ৳x pending clearance" and % of total), outstanding, overdue (sum and count of dues already past, penalties included), next due; registration and handover status shown separately; banners for a bounced cheque (dues re-opened), a closed sale, and "All dues paid"; ARIA tabs kept in `?tab=` — Schedule (filter all / due & overdue / paid, schedule version, statuses incl. **partial**), Collections (receipts with status, PDC, allocation dialog), Documents (attachments), Agreement (edit, applicants with masked NID, nominees), Transfers (empty until P5-12), Timeline (audit of the booking, the sale and its receipts). `R` = Receive payment; Reschedule (the P5-08 dialog). Phones: cards with Outstanding and Overdue first, sticky bar *Call* (tel: primary applicant) and *Receive payment*. Not yet: *Send reminder* and *Print statement* (P5-17 with SMS automations and print templates), *Waive late fee* (P5-11), *Transfer / Registration / Handover / Cancel sale* (P5-12), "Log a call" on the timeline.
- **Money receipts** (P5-10, `/real-estate/collections/new`, wireframe `re-receive-payment.md`; list *Collections* with the view *Cheques not cleared*; a receipt at `/real-estate/collections/:id`): search by unit code, sale/booking number, customer name or phone digits (project row scope; cancelled/transferred sales are listed with the reason no payment can be taken); the amount starts at what is **due now** (overdue + due today), selected; amounts accept `3,99,400`, `399400` or Bangla digits and show lakh grouping; amount in words from the server (EN/BN). Modes cash, cheque, pay order, bank transfer, mobile banking (provider, transaction ID, sender), online — only the chosen mode's fields show; `C`/`Q` pick cash/cheque; Ctrl+Enter = Save & print.
  - **Allocation** (`allocate`, server side): dues already due on the receipt date, oldest first (due date, then schedule order); late fees and other penalty dues last by default (setting `real_estate.late_fee_allocation` = first|last). The rest is the customer's **advance**: shown on the receipt, applied to later dues as they fall due — before every new receipt of the booking and by the daily job `real_estate.advance_apply` (Auto). Manual allocation needs `re.collection.allocate` (each line on an open due, not above what is left on it, together not above the amount).
  - **Posting** (under-construction default, §6): cash/bank → receipt voucher Dr the chosen cash/bank account, Cr `re.customer_advance` with the payer (`source_entity = real_estate.collection`, so the GL drills down to the receipt). Cheque / pay order → accounting's **cheque register** (`receive`: Dr `acc.cheques_in_hand`, Cr `re.customer_advance`; PDC when dated after the receipt). Clearing it in the register marks the receipt **cleared**; **bounce** or cancel there reverses the receipt's allocations (dues open again; the reversal voucher nets the advance to zero) and the Sale 360° banner shows it.
  - **Idempotency**: `POST /real-estate/collections` takes `Idempotency-Key` (one per user action, reused on retry; the screen keeps it until the request changes). A retry returns the receipt saved the first time (`200`, header `Idempotent-Replayed: true`); the same key with a different request is refused (409 `DUPLICATE`); concurrent requests with one key are serialised (advisory lock) — exactly one receipt.
  - Receipt date: today; future dates refused; back-dating only when `real_estate.collection_backdate` is on (default off) and within an open period (accounting refuses locked periods).
  - **Cancel** (`re.collection.cancel`, reason): cash/bank → voucher reversed, allocations reversed; a cheque not cleared → cancelled in the cheque register; a cleared cheque → refund through the sale cancellation (P5-12). A booking with live receipts can't be cancelled by the booking workflow (422 `has_collections`).
  - **Money receipt print**: print template `money_receipt` (permission `print.money_receipt`): one A4 with office and customer copy, company, receipt no./date, payer, unit, sale no., amount and amount in words, mode with cheque details ("subject to clearance"), what it paid (allocations; reversed lines left out), advance; EN/BN texts in the module translations; the receipt is printed in the language chosen when it was taken (`locale`). The screen opens the HTML preview at once; the print menu makes the PDF.
  - Not yet: payer other than the primary applicant on the screen (the API accepts `payerPartyId`); cheque bounce charge (with the late-fee engine, P5-11); SMS on receipt (P5-17).

## 1.4 Built (P5-11, P5-12)
- **Late fees** (P5-11; settings group *Late fees*): `real_estate.late_fee_method` none (default) | `percent_per_month` | `fixed_per_day`, `late_fee_rate` (2 % a month), `late_fee_per_day`, `late_fee_grace_days` (7), `late_fee_cap_percent` (10 % of the due; 0 = no cap). The daily job `real_estate.late_fees` charges, for the month(s) not charged yet (through the end of last month), every installment-type due of confirmed bookings and active sales: day by day from the end of the grace period, on what was still unpaid that day (payments count from the day they were applied; `lateFeeForDue`), rounded to paisa, never above the cap; each due remembers `late_fee_through` / `late_fee_total`, so a run is never charged twice. One `late_fee` due per booking, dated the run day. Late fees, cheque bounce charges (`real_estate.cheque_bounce_charge`, added when a receipt's cheque bounces) and transfer fees are **penalty dues**: not part of the price (Total), counted in Overdue, left alone by a reschedule, allocated last (or first) per the setting. Their income is booked **when paid**: the allocation posts Dr the customer's account, Cr `re.late_fee_income` (late fee, bounce) or `re.transfer_fee_income`; reversing the receipt reverses it.
- **Waivers** (workflow `waiver`, permission to ask `re.waiver.create` + `wf.waiver.apply`): a late fee or charge can be waived in part or whole with a reason; above `real_estate.waiver_approval_above` (default 0 = always) the approver holding `re.schedule.waive` decides in the inbox; approval raises the due's waived amount (it may settle). Waivers are listed on Sale 360° (schedule row shows "Waiver waiting").
- **Revenue recognition** (`real_estate.revenue_recognition` = `on_handover` (default) | `on_registration` | `manual`): Dr customer advance (what the customer paid towards the price, up to it) and Dr installments receivable (what is still unpaid), Cr apartment or plot sales (project cost centre). Afterwards new receipts credit the receivable. Receipts always post to the sale's **primary customer** (the payer is recorded on the receipt), so the advance stays on one party account.
- **Cancellation & refund** (workflow `cancellation`, ask `re.cancellation.create` + `wf.cancellation.approve`, approve `re.cancellation.approve`): from Sale 360° (*Cancel sale*) or a confirmed booking (*Cancel with refund*), only before registration/handover start, with no uncleared cheque, no open transfer or cancellation. The preview (server) takes what the customer holds (receipts less penalties paid) less forfeiture (% of that — setting `real_estate.forfeiture_percent`, 10 — or a fixed amount, or none), the admin fee (`real_estate.cancellation_admin_fee`) and other deductions (never more than was paid); the refund plan's instalments must add up to the refundable amount exactly. On approval (the amount held must be unchanged): Dr customer advance; Cr `re.cancellation_income` (forfeiture + fees), Cr `re.refund_payable` (refundable); open dues cancelled; advances zeroed; the sale (or the booking) cancelled; the unit `available` (or blocked); event `real_estate.sale.cancelled`. Refund instalments are paid on the cancellation page (`re.cancellation.refund`): Dr refund payable, Cr the cash/bank account (cheque no. optional). Menu Real estate ▸ Cancellations.
- **Transfer** (workflow `transfer`, ask `re.transfer.create` + `wf.transfer.approve`, approve `re.sale.transfer`): before registration starts and before revenue is recognised; new applicants (existing customers or new ones with the duplicate check), optional new agreement no., the fee (`real_estate.transfer_fee` unless given). On approval: applicants replaced (history on the Transfers tab), the sale's customer changes, the fee becomes a due, and what the old customer held moves: Dr advance (old customer), Cr advance (new customer); event `real_estate.sale.transferred`.
- **Registration** (`re.registration.*`): start, deed type/no./date, sub-registry office, costs (who pays), stamp duty, gain tax, mutation; *Mark registered* needs deed no. and date → unit `registered`, revenue if the policy is on registration.
- **Handover** (workflow `handover`, `re.handover.*`, `wf.handover.complete`): checklist (keys, electricity, gas, water, fittings, documents), date, what is still owed (worked out again on every save); with dues open a reason is required and the `complete` transition needs approval (`re.handover.approve`). Done → unit `handed_over`, revenue (default policy). The sale is **completed** when registration and handover are both done (receipts can still be taken on a completed sale).
- Not yet: handover/allotment letters and the customer statement print (P5-17); "transferred" sale status (a transfer keeps the same sale); partial refunds by cheque book leaf (refund cheques are recorded as numbers).

## 1.5 Built (P5-13, P5-14)
- **Agents & commissions** (feature `real_estate.agents`): an agent is a party; the booking wizard's price step picks it (`agent_id`, copied to the sale). **Commission rules** (menu *Commission rules*): basis % of the net price, Tk per sft or a fixed amount, optionally for one project and/or one agent (the most specific active rule wins: agent + project, agent, project, any), with payout stages — *booking confirmed*, *sale made* or *collections reach X %* — whose shares add up to 100 %. When a booking with an agent is confirmed the commission is made from the rule (none without a rule), each stage earned at once is **accrued** (journal Dr commission expense `re.commission_expense` with the project cost centre / Cr agent commission payable `re.agent_commission_payable` with the agent as party). Collection stages are earned when money held against the price (receipts less penalties) reaches the threshold, checked after every receipt. *Commissions* (menu) lists them; the commission page shows stages with their vouchers, and an earned stage is **paid** from a cash/bank account (payment voucher Dr payable / Cr cash or bank, optional cheque no.). Cancelling the booking or the sale reverses the accruals of stages earned and not paid and cancels them; paid stages are not clawed back (recover through the agent's account by hand). Sale 360° *Agreement* shows the commission.
- **Construction** (feature `real_estate.construction`, menu *Construction*): progress is recorded per building (or for the whole project) and work package (piling … external works) with a date (not in the future) and a note; the latest entry per building counts and the matrix shows the average. A project **milestone** with a work package and a trigger % (optionally one building) is **reached** when that package stands at the trigger in its building, or in every building of the project — that dates every waiting milestone due of the project's live bookings and sales (schedule revision `milestone`), publishes `real_estate.milestone.reached` and the screen says how many instalments got a date (AC "milestone triggers dues"). Milestones without a trigger are still reached by hand. **Budget vs actual**: a lifetime budget per cost head, each mapped to a ledger account; actual = posted debits less credits on that account with the project's cost centre (purchases, bills and journals tagged with the project).
- Not yet: progress photos and per-floor progress, material consumption from inventory (Purchase/Inventory phase), percentage-of-completion revenue, agent statements and commission reports (P5-16).

## 1.6 Built (P5-15, P5-16)
- **Rental** (feature `real_estate.rental`, menu *Leases*): a lease (unit, tenant party, start/end, monthly rent, service charge, security deposit, yearly escalation %, billing day 1–28) is drafted in the generic form and opens on the **lease page**. *Activate* numbers it (`LS`), takes an available unit off sale (`not_for_sale`; a unit already not for sale or blocked stays; one active lease per unit; a unit being sold can't be let), invoices the deposit (Dr rent receivable / Cr tenant security deposits) and bills the months already due. Rent is billed **monthly in advance** on the billing day by the daily job `real_estate.rent_invoices` (or *Bill now*): one invoice per month (`RI`), rent raised by the escalation % on every full lease year (compounded, to the paisa) plus the service charge — Dr rent receivable (tenant) / Cr rental income and service charge income (project cost centre). *Receive rent* (money receipt series; cash, cheque, bank transfer, mobile banking) pays the open invoices oldest due first — Dr cash/bank / Cr rent receivable; more than owed is refused. A receipt can be cancelled with a reason (voucher reversed, invoices re-opened). *End lease* (not in the future) stops billing after that month and cancels unpaid invoices raised for later months; past its end date the job ends a lease itself. Reports *Rent roll* and *Rent arrears*.
- **Reports** (§8) are metadata reports on vendor views (`rpt_re_*`, migration 0005), listed under *Reports ▸ All reports* with CSV/XLSX/PDF export and schedules (P2-15): unit availability summary, booking register, sales register, collection register (date, mode, officer) plus collections by month and by mode, dues aging, expected collections by month, customer statement (by sale or booking no.), project-wise sales vs collection, cancellation register, commission payable (by agent), landowner allocation, construction budget vs actual, registration and handover status, customer cheque register, rent roll, rent arrears. Each applies the user's **project scope** through its view (09 §4.5); the agents, landowner, construction and rental reports belong to their features.
- **Management dashboard** `re.management` (home screen for users holding `dashboard.re.management`; this year by default): sales, collected (vs last year), overdue dues, units available; collections by month and by mode, expected collections, units by project, the most overdue customers and sales vs collection by project. Widgets the user's reports don't allow are left out.
- Not yet: proration of part months, rent advances (over-payment), rent cheques through the cheque register (V1 banks them at once; a bounce = cancel the receipt), rent reminders (P5-17), a running balance column on the customer statement (the print statement is P5-17), percentage-of-completion revenue.

## 1.7 Built (P5-17)
- **Default automations** (§9; metadata, editable in Studio; all at 10:00 Asia/Dhaka): `re.due_reminder_before` (SMS when the next due is `real_estate.reminder_days_before` days away, setting default 3), `re.due_reminder_today` (on the due date), `re.overdue_reminder` (Saturdays, while anything is overdue), `re.collection_thanks` (SMS on every money receipt, in the receipt's language), `re.booking_approval_notice` (in-app to the approvers when a booking waits for approval), `re.hold_expired_notice` (in-app to the salesperson whose customer hold ran out; event `real_estate.hold.expired`), and with rental `re.rent_reminder` (Saturdays, tenants with rent past due). Messages: `re.due_reminder`, `re.overdue_reminder`, `re.rent_reminder` (SMS) and `re.booking_approval_notice`, `re.hold_expired_notice` (in-app), EN and BN. The reminders run per active sale (one SMS per customer, not per installment). Without an SMS provider the messages are logged as failed; nothing else breaks.
- **Send reminder** on Sale 360 (`re.sale.remind`): a dialog shows who gets what (overdue first, else the next due) and the SMS language.
- **Print templates** (EN/BN, editable in Studio): allotment letter (booking; "draft" banner until confirmed), agreement for sale (parties with NID, nominees, property, price in words, schedule, standard clauses, signatures and witnesses), customer statement (ledger of dues and receipts by date with a running balance, cheques not cleared marked, money held in advance as a negative balance, coming installments, totals), handover letter (checklist, dues open if any, signatures). Print buttons on Sale 360 (agreement, statement), the booking page and the handover card.
- Not yet: SMS opt-out per customer, a reminder log on the Sale 360 timeline, rent receipts print.

## 1.8 Built (P8-01: property VAT)
- With BD compliance and its setting at `added`, a confirmed booking fixes its unit's property VAT rate (`vat_pct`, `vat_code`) and each price due gets a `vat` due (`vat_for`) right after it; reschedules move the VAT with its due (paid VAT is never taken back). The wizard, booking page and schedule show the VAT (total, VAT on the price, total with VAT). Allocation to a VAT due posts Dr the customer's account / Cr `re.vat_output`; VAT is not part of the price, the Sale 360° total or revenue, and carries no late fee. See reports-bd-payments.md B "Built".

## 2. Master data
### 2.1 Project (`re_projects`)
`delivery_model[developer|group]` (default `developer`): `group` projects are run by the Group Housing module (`08-MODULES/group-housing.md`); everything below applies to both.
`code, name, name_bn, type[apartment|plot|commercial|mixed], company_id, cost_center_id (auto-created), address/location (division, district, upazila, mouza), land_area_katha, land_area_decimal, approval_no (RAJUK/CDA/etc.), approval_date, storeys, basements, total_units, launch_date, expected_handover_date, status[planning|launched|under_construction|completed|handed_over|closed], project_manager_id, description, images, documents`.

### 2.2 Land (`re_land_parcels`) — flag `land_acquisition`
`project_id, mouza, jl_no, khatian_cs/sa/rs/bs, dag_no, area_decimal, deed_no, deed_date, seller_party_id, purchase_price, registration_cost, mutation_status, mutation_no, porcha_file, status[negotiating|purchased|mutated|disputed]`.

### 2.3 Landowner agreement (`re_landowner_agreements`) — flag `landowner`
`project_id, landowner_party_ids (multi), agreement_date, ratio_developer, ratio_landowner (e.g. 60:40), signing_money, monthly_rent_to_landowner, rent_until, allocated_units (list of unit ids → landowner share), poa_no (power of attorney), documents`.
Units allocated to landowners get `ownership = landowner` and are excluded from sale inventory (or sold on behalf with separate rules).

### 2.4 Building / Floor / Unit
- `re_buildings`: project_id, code, name, floors_count.
- `re_floors`: building_id, level (−2..N), label.
- `re_units` (key entity):
  `project_id, building_id, floor_id, code (e.g. A-5), unit_type[flat|duplex|penthouse|plot|shop|office|parking|storage], size_sft, size_katha (plot), bedrooms, bathrooms, balconies, facing[north|south|east|west|...], view, ownership[developer|landowner], base_rate_per_sft, base_price, parking_included, parking_price, utility_charge, other_charges jsonb, total_price (formula), status, plot_road_width, corner_plot bool, images, floor_plan_file`.
- **Unit status machine**: `available → held → booked → sold`, then `registered` and `handed_over` in **either order** (in BD, handover often comes before registration); the sale tracks `registration_status` and `handover_status` separately and is closed when both are done. Also `blocked` (management), `not_for_sale` (landowner). Transitions only via services (never manual PATCH of status).

### 2.5 Price lists (`re_price_lists` + `re_price_list_rates`, `re_price_rules`)
Effective-dated rate per sft per project/building/floor/facing; premium rules (floor premium, corner premium, south-facing premium) as rule rows. Booking captures price snapshot.

### 2.6 Payment plan templates (`re_payment_plans`)
Reusable: e.g. "Booking 10% + Down 20% + 60% over 36 monthly + 10% on handover".
```json
{ "name": "Standard 36M",
  "items": [
    {"type":"booking_money","basis":"percent","value":10,"dueOffsetDays":0},
    {"type":"down_payment","basis":"percent","value":20,"dueOffsetDays":30},
    {"type":"installment","basis":"percent","value":60,"count":36,"frequency":"monthly","startOffsetDays":60},
    {"type":"milestone","basis":"percent","value":10,"milestone":"handover"},
    {"type":"charge","chargeKey":"utility","basis":"fixed","value":250000,"milestone":"handover"},
    {"type":"charge","chargeKey":"registration","basis":"actual","milestone":"registration"}
  ],
  "rounding":"nearest_100", "remainderTo":"last" }
```

## 3. Sales pipeline
```
Lead (CRM) → Site visit → Hold (time-limited) → Booking → Sale Agreement → Schedule → Collections
   → (Transfer | Cancellation/Refund) → Final payment → Registration ⇄ Handover (either order) → Closed
```

### 3.1 Hold (`re_holds`)
Unit + customer/lead + expires_at (configurable default 48h) + hold money (optional). Auto-release job when expired. A unit can have only one active hold (DB partial unique index).

### 3.2 Booking (`re_bookings`)
`doc_no, booking_date, unit_id, applicants (primary + co-applicants via re_sale_applicants), agent_id, price snapshot (rate, size, base, parking, charges, discount, discount approval), total_price, booking_money, payment_plan_id, status[draft|pending_approval|confirmed|converted|cancelled]`.
- Discount above configured threshold → approval workflow.
- Confirm: unit → `booked`; booking money collection required (configurable).

### 3.3 Sale (`re_sales`)
Created from booking (or directly). Holds agreement data: `agreement_no, agreement_date, applicants, nominees (name, relation, share %), total_price, schedule, status[active|completed|cancelled|transferred]`, `registration status`, `handover status`, `outstanding` (computed).
Applicant data: name EN/BN, father/mother/spouse, NID/passport, TIN, DOB, profession, addresses (present/permanent), phone, email, photo, signature, NRB flag (non-resident Bangladeshi).

### 3.4 Schedule (`re_schedules`)
One row per due: `sale_id, seq, due_type[booking_money|down_payment|installment|milestone|charge|late_fee|transfer_fee], description, due_date (null for milestone until triggered), amount, paid_amount, waived_amount, status[upcoming|due|partial|paid|waived|overdue]`.
- Generate from plan; edit manually with approval ("reschedule" creates new version; old kept in history).
- Milestone dues become due when a project event fires (e.g. `construction.milestone.reached`, `handover.ready`).

### 3.5 Collection (`re_collections`) — money receipt
`doc_no (MR series), receipt_date, sale_id, payer, amount, mode[cash|cheque|pay_order|bank_transfer|mobile_banking|online], bank, cheque_no, cheque_date, deposit_account_id, status[draft|received|cleared|bounced|cancelled], remarks`.
- Allocation (`re_collection_allocations`): auto (oldest due first, late fee first/last per setting) or manual.
- Cheque: received → cleared (posts) or bounced (reverses allocation, adds bounce charge if configured).
- Advance: excess amount held as customer advance, auto-applied to next dues.
- Print money receipt (EN/BN, amount in words).
- Accounting: Dr Cash/Bank (or Cheque-in-hand), Cr Customer A/R (or Customer Advance — choose revenue recognition policy, see §6).

### 3.6 Late fee
Settings: grace days, method (`percent_per_month` on overdue amount | `fixed_per_day` | `none`), cap, waiver approval. Daily job computes accrual; posting either as separate due rows (`late_fee`) monthly or at collection time (setting).

### 3.7 Cancellation & refund (`re_cancellations`)
Request → approval → computation: total paid − deductions (forfeiture % / fixed, admin fee, discounts reversed) = refundable. Refund paid in one or several installments (payable schedule). Unit → `available` (or `blocked`). Accounting reversal entries.

### 3.8 Transfer (`re_transfers`)
Change of applicants/ownership before registration. Transfer fee (due row), new agreement, history kept.

### 3.9 Registration (`re_registrations`)
Deed type (saf kabala), deed no/date, sub-registry office, registration cost (paid by customer or company), stamp duty, gain tax, mutation, documents. Unit → `registered`.

### 3.10 Handover (`re_handovers`)
Pre-condition: dues cleared (or approved exception). Checklist (keys, utilities, fittings), handover date, letter print. Unit → `handed_over`.

## 4. Agents & commission (`re_commission_rules`, `re_commissions`; built P5-13, see §1.5) — flag `agents`
Agent = party with role agent. Commission rules: % of sale price or per-sft, payable on milestones (e.g. 50% on booking confirm, 50% after X% collection). Commission accrual entries; payout via accounting payment voucher.

## 5. Construction (flag `construction`)
- Project budget by cost heads (land, design/approval, civil, electrical, plumbing, lift, generator, finishing, marketing, admin) using `acc_budgets` + project cost center.
- Progress (`re_construction_progress`): % complete per building/floor/work package, photos, date. Triggers milestone dues.
- Material consumption via Inventory issues to project; purchases tagged with project cost center → actual vs budget report.

## 6. Accounting integration (configurable policies)
| Event | Default posting |
|---|---|
| Collection received | Dr Cash/Bank; Cr Customer Advance (liability) — **default for under-construction projects** |
| Sale revenue recognition | Policy setting: `on_handover` (Dr Customer Advance, Cr Sales Revenue) or `percentage_of_completion` or `on_registration`. Cost of sales from project cost allocation by area |
| Cheque received | Dr Cheques in Hand; on clearance Dr Bank, Cr Cheques in Hand |
| Cancellation | Reverse advance; forfeiture → Cr Other Income; Refund payable |
| Late fee | Dr Customer; Cr Delay Charge Income |
| Commission | Dr Commission Expense (project); Cr Agent Payable |
| Landowner signing money/rent | Dr Land Development Cost (project WIP); Cr Cash/Bank |
| VAT on sale | Per BD Compliance rates for apartment sizes (configurable table, rate by size slab) |
Account mappings are stored in `acc_account_mappings` (per company, per module key) and edited from the module's Settings screen, so each client can map to its own COA.

## 7. Screens (coded components inside metadata forms)
- **Availability grid**: building × floor matrix, colored by status; filters; click → unit card → hold/book.
- **Plot layout map**: (later) SVG layout with clickable plots.
- **Sale 360°**: applicants, schedule, collections, documents, statement, timeline, actions.
- **Collection entry**: search sale by unit/customer/phone, shows dues, quick allocation, print.
- **Due & overdue board**: by project/officer; bulk SMS reminders.
- **Customer statement**: printable ledger per sale.

## 8. Reports (standard) — built P5-16, see §1.6
Unit availability summary; sales register; booking register; collection register (by date/mode/officer); dues aging (0–30/31–60/61–90/90+); expected collection forecast (by month); customer statement; project-wise sales vs collection; cancellation register; commission payable; landowner allocation; construction budget vs actual; registration/handover status; cheque register (pending/bounced).

## 9. Automations (default, editable in Studio)
- SMS reminder N days before due date and on due date; overdue reminder weekly.
- SMS on collection (thank-you with MR no and amount).
- Notify sales manager on booking pending approval.
- Hold expiry release + notify salesperson.

## 10. Permissions (keys)
Declared in `modules/real-estate/src/manifest.ts` (P1-04). `re.project.*`, `re.unit.read|write|block|export`, `re.hold.create|release`, `re.booking.read|create|approve|cancel|print`, `re.payment_plan.read|create|update|delete`, `re.waiver.read|create`, `re.cancellation.read|create|approve|refund`, `re.transfer.read|create`, `re.handover.*` incl. `approve` (handover with dues open), `re.sale.read|write|transfer|cancel|export|print`, `re.schedule.edit|reschedule|waive`, `re.collection.read|create|allocate|cancel|clear|bounce|export|print` (`allocate` = manual allocation override, wireframe re-receive-payment), `re.registration.*`, `re.handover.*`, `re.commission.*`, `re.lease.*`, `re.report.*`. Record scope by project (user ↔ project assignment).

## 11. Rental (flag `rental`) — basic V1 (built P5-15, see §1.6)
`re_leases`: unit, tenant party, start/end, rent, advance/security deposit, escalation % yearly, service charge, billing day. Monthly job generates `re_rent_invoices`; collection reuses collection screen (entity `rent_invoice`). Reports: rent roll, arrears.

## 12. Acceptance tests (must exist)
- Generating schedule from "Standard 36M" on 7,500,000 BDT produces amounts summing exactly to total with rounding rule.
- Partial collection allocates oldest-first and updates statuses correctly.
- Bounced cheque reverses allocations and accounting.
- Two users cannot hold/book the same unit concurrently (race test).
- Cancellation computes refund per policy and frees the unit.
- All postings balance; drill-down from GL to collection works.
