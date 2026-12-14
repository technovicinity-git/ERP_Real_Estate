# Usability testing (vendor team)

How we test Nexus ERP with real users before a client's pilot goes live (docs/14 §14, build task P9-13). Written for the consultant who runs the sessions and the project lead who signs off. Five people per persona do scripted tasks on a training instance while we watch, time and take notes. We fix what blocks them before release.

**Targets (go-live gate):**

| Measure | Target |
|---|---|
| Task success, per persona | ≥ 90 % of tasks finished without help |
| Receive payment (collection officer) | < 30 s from "the customer names the unit" to the printed receipt |
| Create booking (sales executive) | < 4 min from an available unit to the saved booking |

---

## 1. Who takes part {#participants}

| Persona | People | Recruit |
|---|---|---|
| Collection officer | 5 | Cashiers and collection staff who take payments at the counter |
| Sales executive | 5 | Sales staff who hold units and make bookings |
| Accountant | 5 | Accounts staff who post vouchers and run reports |

- Real staff of the pilot client (or of a client with the same preset), not our own team and not the client's ERP admin.
- At least two of the five in each persona use the app in **Bangla**; run their sessions in Bangla.
- One person at a time, 45 minutes each. Fifteen sessions take about three working days.
- Before the session each person gets the same 20-minute introduction the training gives (sign-in, menu, search, the screens of their role). They have **not** used the system for real yet.

## 2. Set-up {#setup}

1. A **training instance** with the client's preset, its master data loaded with the imports and a few sample sales and receipts entered (implementation playbook, phase 4), on the same kind of server the client will use. Never the live instance.
2. One user per persona with the starter role template (collection officer, sales executive, accountant). Reset the data between sessions: take a backup after set-up (`nexus backup`) and restore it before each session (`nexus restore`).
3. A laptop of the kind the staff use, a mouse, a printer or the print preview, and a phone for the collection officer's phone task.
4. Screen and voice recording **only with written consent** (form in the client's language). Keep recordings on the vendor's drive for 90 days, then delete them.
5. Print the task cards (§3) — one card per task, in the participant's language. The card says *what* to do, never *where* to click.

## 3. Tasks {#tasks}

A task **succeeds** when the end state on the card is reached without help from the facilitator. Asking a question the facilitator answers counts as *help* (a failure); finding the answer in Help (account menu ▸ Help) is fine.

### 3.1 Collection officer {#tasks-collection}

| # | Card (what the participant reads) | Success when | Time target |
|---|---|---|---|
| C1 | The customer of flat **A-5** is at the counter and pays everything that is due, in cash. Take the payment and give a receipt. | A money receipt for the due amount is saved and its print opens | **< 30 s**, timed from reading the unit to the receipt preview |
| C2 | The customer of **B-2** pays ৳ 50,000 by a cheque dated next month. Record it. | Receipt saved as a cheque with that date (post-dated) | — |
| C3 | Which customers have a payment overdue this month? Tell us how many. | The participant names the number shown by the overdue list | — |
| C4 | Send the customer of **A-5** an SMS reminder in Bangla. | Reminder sent in Bangla | — |
| C5 | On the phone: record a cash payment of ৳ 10,000 for **A-5**. | Receipt saved | — |

### 3.2 Sales executive {#tasks-sales}

| # | Card | Success when | Time target |
|---|---|---|---|
| S1 | Find an available 3-bedroom flat on a floor above 5 in the demo project. | The participant opens such a unit | — |
| S2 | Hold that flat for a walk-in customer for a day. | Unit shows as held | — |
| S3 | Book flat **A-7** for a new customer (name, phone, NID on the card) with the standard payment plan and the booking money on the card. | Booking saved with the schedule | **< 4 min** |
| S4 | A lead called back: note the call and set a follow-up for Thursday. | Follow-up saved on the lead | — |

### 3.3 Accountant {#tasks-accounts}

| # | Card | Success when | Time target |
|---|---|---|---|
| A1 | Pay the electricity bill (amount on the card) from the bank account by cheque. | Payment voucher posted | — |
| A2 | Match the five bank statement lines on the card in bank reconciliation. | Five lines matched | — |
| A3 | Run the trial balance for last month and export it to Excel. | File downloaded | — |
| A4 | Find the money receipt of **A-5** from task C1 and see which accounts it posted to. | The participant names the two accounts | — |

## 4. Running a session {#session}

1. Read the welcome script: *"We are testing the software, not you. Please think aloud. We can't help during a task, but we will afterwards."*
2. Hand over one card at a time. Start the timer when the participant has read the card; stop it at the end state (or at 5 minutes — then it is a failure, move on).
3. Note on the score sheet: success / help / failure, time, every hesitation, wrong turn and error message seen, and the participant's words.
4. After each task ask: *"How easy was that, from 1 (very hard) to 7 (very easy)?"* (Single Ease Question).
5. At the end: *"What was the hardest part? What would you change?"* Show them **Send feedback** in the account menu — during the pilot that is how they reach us.

## 5. Scoring and findings {#findings}

- **Task success** per persona = tasks succeeded ÷ tasks attempted (5 people × the persona's tasks). Below 90 % blocks go-live.
- **Times**: report the median and the slowest of the five. C1 must have a median under 30 s and no one over 45 s; S3 a median under 4 min.
- **Findings**: one line per problem, with how many participants hit it and a severity:

| Severity | Meaning | Before go-live |
|---|---|---|
| Critical | Task failed or data wrong | Must be fixed |
| Serious | Task finished but slowly or after a wrong turn by 2+ people | Must be fixed or have a written work-around in Help |
| Minor | Hesitation, wording, look | Into the `ux` backlog |

File each Critical and Serious finding as an issue with the label `ux`, linking the session notes. Re-test the fixed tasks with two new participants of that persona.

## 6. Results sheet {#results}

Copy this table into the client's project folder for each round.

| Persona | Participant (code) | Language | Task | Result (S / H / F) | Time | SEQ (1–7) | Notes |
|---|---|---|---|---|---|---|---|
| Collection officer | CO-1 | bn | C1 | S | 0:21 | 6 | Looked for the print button before Ctrl+Enter |
| … | | | | | | | |

Summary per round: success % per persona, C1 and S3 median and slowest, the list of findings with severity and issue links, and the sign-off of the project lead.

## 7. What the tests already guard {#automated}

The automated suite cannot stand in for people, but it stops a release from quietly making the scripted tasks longer:

- `apps/erp-web/e2e/task-time.spec.ts` does *receive payment* the way a trained cashier would and adds the human time of each step from the Keystroke-Level Model (think 1.35 s, keystroke 0.28 s, point 1.1 s, …) to the measured system time. Today: **6.6 s** by keyboard, **7.0 s** with the mouse and a typed part payment — budget 30 s.
- `apps/erp-web/e2e/sales.spec.ts` runs the same task keyboard-only end to end under 30 s of wall time.
- The UX sweep (`e2e/sweep.spec.ts`) checks every screen in English and Bangla, on laptop and phone, for accessibility and layout.

## 8. After go-live {#after}

Users send problems and ideas from **account menu ▸ Send feedback** (text, the screen it came from, an optional screenshot). The client's admin sees what was sent under **Administration ▸ Feedback sent**; the agent forwards it to us, and it appears in the control plane under **User feedback** (`cp.support.read`). Support marks each item read or done. Review the inbox weekly during hypercare and turn repeated items into `ux` issues.
