# Implementation playbook (vendor team)

How our team takes a new client from signed contract to live use of Nexus ERP. Written for consultants, support engineers and the project lead. The client-facing guides are in the app (**Help**, `apps/erp-web/content/help/{en,bn}`); point client staff there instead of rewriting them.

Typical length for a developer with one or two projects: **4–6 weeks**.

| Week | Phase | Owner | Output |
|---|---|---|---|
| 0 | 1. Scoping | Project lead + sales | Signed scope, feature selection, data list |
| 1 | 2. Instance and licence | Support engineer | Running instance, licence active, backups on |
| 1–2 | 3. Configuration (Studio) | Consultant | Published config package |
| 2–3 | 4. Company setup and data | Consultant + client admin | Setup checklist complete, master data loaded |
| 3–4 | 5. Training | Consultant | Each role trained on its screens |
| 4 | 6. Acceptance test | Client key users | Signed UAT sheet |
| 5 | 7. Go-live | Project lead | Go-live checklist signed |
| 5–7 | 8. Hypercare | Support | Handover to normal support |

---

## 1. Scoping {#scoping}

Run one workshop (half a day) with the owner, the head of sales, the accountant and the person who will administer the ERP.

1. **Pick the preset.** Control plane ▸ client ▸ subscription: start from the edition (Starter / Standard / Enterprise) or a starter template preset — *Apartment Developer*, *Plot Developer*, *Rental Manager*, *Group Housing Developer* — then add or remove features. The selection drives the price and what Studio can configure (docs/04 §3.3).
2. **Record the policies** the starter templates set, and confirm or change each: hold hours, discount needing approval, late fee method/rate/grace/cap, cheque bounce charge, transfer fee, cancellation admin fee, forfeiture %, revenue recognition (handover or registration), reminder days, property VAT. These become settings in the package, not code.
3. **Roles.** Map the client's people to the starter template's role templates (six for apartments, seven for plots: sales executive, collection officer, accountant, management, auditor, …). Note anything a role must not do (separation of duties) and the approval limits.
4. **Prints.** Collect the letterhead, logo and any wording they must keep on the money receipt, allotment letter and agreement.
5. **Data list.** Agree what is migrated (below) and who prepares each file, with dates.
6. **Hosting.** Our cloud, or their VPS (docs/10 §2: Ubuntu LTS, 4 vCPU / 8 GB / 100 GB for about 50 users; x64 or arm64). For a VPS: who has root, the domain, and an offsite bucket for backups.

Anything that is a code change for one client (rule 1 of AGENTS.md) is out of scope: it must be a setting, a feature flag, metadata or a plugin. Raise it with the product lead before promising it.

## 2. Instance and licence {#instance}

1. Control plane: create the **client**, the **subscription** and a **production instance** (type `vps` or `saas`). Add a training instance if the client wants one.
2. Issue the **licence** for the instance.
3. **VPS:** on the server run `nexus install` with the licence key, domain, administrator e-mail, company name and code (`nexus help` lists the options). It installs Docker if needed, checks the host, pins signed images by digest, creates the database, activates the licence and prints the address and the first admin password — hand those over in person, not by e-mail.
4. `nexus status` and `nexus doctor` must be clean.
5. **Backups:** confirm the nightly timer (`nexus backup scheduled`), set up the offsite copy to the client's bucket (`nexus backup offsite setup …`, then `nexus backup offsite test`). The backup key is printed once: the client stores it; we never keep a copy.
6. Control plane ▸ instance: heartbeat arriving, runtime version as expected.

## 3. Configuration in Studio {#studio}

1. Studio ▸ Templates: **apply the built-in starter template** (*Apartment Developer BD* or *Plot Developer BD*). It sets the BD policies, field defaults and the role templates.
2. Change the settings agreed in scoping.
3. Custom fields and forms: only what the client needs on day one. Every field needs EN and BN labels.
4. Print templates: letterhead, logo, wording. Preview with sample data.
5. Role templates: adjust grants; Studio refuses grants of unknown permissions.
6. **Diff & publish.** Read the diff, write release notes, publish. The agent applies the package; check the status turns `applied`.

Studio never sees the client's production data, so check prints and forms again on the instance with real records after the data load.

## 4. Company setup and data {#data}

Sit with the client administrator and work through **Administration ▸ Setup checklist** until every required step is done:

1. Company profile (legal name, address, TIN, BIN, trade licence — they print on receipts).
2. Users and roles; turn on second-admin approval if the client wants it.
3. Accounting ▸ Set up books; check Account mappings has no gaps; bank accounts and cheque books.
4. Number series — at least `re.booking`, `re.sale` and the money receipt series — matching the client's existing numbering if they want continuity (*First number*).
5. Integrations: SMS gateway and SMTP with the client's own accounts, **Send test** on each.

**Data load order** (CSV/XLSX import on each list, up to 50,000 rows a file; import 10 rows first, check, then the rest):

| Order | Data | Notes |
|---|---|---|
| 1 | Parties (customers, landowners, agents, suppliers) | Phone numbers in one column; NID where available |
| 2 | Projects, buildings | Then *Generate units* per building |
| 3 | Unit details | Size, facing, type — update the generated units |
| 4 | Price lists and payment plans | Apply the price list to available units |
| 5 | Chart of accounts additions, opening balances | Opening trial balance must match the old books to the taka |
| 6 | CRM lead sources, open leads | Dedupe on phone happens on import |

Live bookings and sales are **not file-importable** (they run server rules: unit status, schedules, postings). Enter them through the booking wizard, then *Make the sale*, with their received amounts as money receipts dated per the back-dating setting — plan data-entry days with the client's sales team, or raise a migration task with the product lead for large portfolios. Reconcile each project afterwards: units sold, total receivable and advances against the old system.

## 5. Training {#training}

Train by role, on the client's own data in the training instance (or production before go-live), 60–90 minutes each, in Bangla or English as the team prefers. Use the in-app guide sections as the hand-out.

| Role | Guide sections |
|---|---|
| Everyone | Getting started; Lists, records and imports |
| Sales | Units and bookings; CRM |
| Collection | Collections; After the sale (Sale 360°, reschedule) |
| Accounts | Accounting; Collections ▸ cheques |
| Management | Reports and dashboards; approvals |
| Administrator | All admin guide pages, including the server page for VPS clients |

Each trainee does the task themselves; the trainer does not drive.

## 6. Acceptance test {#uat}

Key users run these scenarios and sign each line:

1. Hold a unit; a second user tries the same unit and is refused.
2. Book with a discount above the limit → approval → confirmed; allotment letter prints with the client's letterhead.
3. Receive cash and a cheque; receipts print in EN and BN; the cheque clears, then a second one bounces and the dues reopen.
4. Make the sale; Sale 360° figures match a hand calculation; customer statement prints.
5. Reschedule, transfer and a cancellation with refund, each through approval.
6. Voucher submit → approve → post → reverse; bank reconciliation with a real statement CSV.
7. Reports: collection register and dues aging match the accountant's figures for a sample month.
8. SMS reminder and thank-you SMS arrive on a staff phone.
9. A user without a permission cannot see the menu or do the action.

## 7. Go-live {#go-live}

- [ ] Usability round passed (guides/usability-testing.md): task success ≥ 90 % per persona, receive payment under 30 s, create booking under 4 min.
- [ ] Setup checklist: all required steps done (the home page shows *Finish setting up* to the administrator until then).
- [ ] Opening trial balance agreed by the client's accountant; earlier months locked.
- [ ] Live bookings and sales entered and reconciled per project.
- [ ] Number series start where the old system stopped.
- [ ] SMS and e-mail tested; message log shows *Sent*.
- [ ] Every user signed in once; administrators and approvers have two-step verification on.
- [ ] `nexus doctor` clean; last backup and offsite copy OK; one restore test passed.
- [ ] Support contacts and the support-token procedure given to the client administrator.
- [ ] Training instance (if any) clearly labelled so nobody enters live data there.

## 8. Hypercare and handover {#hypercare}

For two weeks after go-live:

- Daily look at the control plane: heartbeat, update status, alerts; and the client's **Message log** for failed SMS.
- The control plane's **User feedback** inbox: what the client's users sent from *Send feedback*; mark each read or done, and turn repeated problems into `ux` issues.
- One check-in call a week with the client administrator; collect change requests as a list (they become Studio changes and a new package, never manual database edits).
- Problems on a VPS: ask the administrator for `nexus support-token` output first.

Close hypercare with a short handover note to support: instance, versions, policies chosen, open requests, client contacts.
