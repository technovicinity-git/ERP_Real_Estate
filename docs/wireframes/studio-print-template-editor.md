# Studio · Print template editor

**Status:** Approved · **Gates:** P3-11 · **Sources:** docs/04 §3.1 (9), docs/03 §11 (Print templates), docs/09 §2.1 (`print.<template_key>`)

> **Build note (P3-11, 2026-12-05):** built with **CodeMirror 6** instead of Monaco (same keys: Ctrl+F, Ctrl+/, Ctrl+M toggles "Tab moves focus") — no web workers or CDN loader in the Next build. The preview is the runtime's HTML (same pipeline, fonts, CSP) in a sandboxed frame sized to the paper; the PDF is printed by the client's worker. See docs/12 decisions.

## 1. Purpose & context

- **Job to be done:** adapt a document a client prints — money receipt, allotment letter,
  agreement, statement, handover letter, payslip — to their letterhead and wording, in EN and
  BN, with a live PDF preview, starting from a base template.
- **Personas:** vendor consultant (HTML/CSS-literate); vendor admin reviews.
- **Entry points:** Studio ▸ client ▸ Print templates ▸ `money_receipt.default` ▸ Edit; New
  from base template.
- **Permissions:** `studio.print.edit` (Studio keys, docs/04 §1). At the runtime, printing uses
  `print.<template_key>`.

## 2. Layout

### Desktop (≥ 1440 recommended)

```
┌ Studio · Acme Developers (draft d-118) · Print templates / money_receipt.default ──────────────────┐
│ Money receipt · based on base 2.4.0   Paper [ A4 ▾ ] Margins [ 15 mm ]  ● Valid   [ Save ▸ ]       │
├ Variables ────────────┬ Editor (Monaco) ──────────────────────┬ Preview (PDF) ────────────────────┤
│ [ Search ________ ]   │ [ template.hbs ][ styles.css ][ header ][ footer ]│ Record [ MR-sample-01 ▾ ]   │
│ ▾ collection          │  1 <div class="receipt">                          │ Lang (•) EN ( ) BN          │
│    doc_no             │  2   <img src="{{company.logo}}" class="logo"/>  │ Copy [ Customer copy ▾ ]    │
│    receipt_date       │  3   <h1>{{t "money_receipt.title"}}</h1>        │ ┌─────────────────────────┐ │
│    amount  → money    │  4   <p>{{t "received_with_thanks"}}            │ │ [logo] ACME DEVELOPERS  │ │
│    mode               │  5      {{sale.applicants.0.name}}</p>          │ │ MONEY RECEIPT           │ │
│ ▸ sale                │  6   <td>{{money collection.amount}}</td>       │ │ No. MR-2026-01873       │ │
│ ▸ company             │  7   <td>{{amountInWords collection.amount}}</td>│ │ Received with thanks …  │ │
│ ▸ user                │  8   {{#ifEq collection.mode "cheque"}} …       │ │ ৳ 3,99,400.00           │ │
│ Helpers               │  9   {{qr verifyUrl}}                            │ │ Three lakh ninety-nine… │ │
│  money amountInWords  │ «autocomplete for variables and helpers;         │ │ [QR]   Signature ____   │ │
│  date bnDigits qr     │  errors underlined with line numbers»            │ └─────────────────────────┘ │
│  barcode t ifEq each  │                                                   │ Page 1 of 1 · [ Refresh ]   │
├───────────────────────┴───────────────────────────────────────────────────┴─────────────────────────┤
│ Problems (0) · Assets: logo ✓ letterhead ✓ signature ✗ (optional)  · [ Diff vs base ▸ ]             │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Variable explorer**: the template's data context (the entity, related records, company,
  settings, translation keys); click inserts `{{path}}`; shows sample values on hover.
- **Preview**: rendered by the same worker pipeline (Handlebars → HTML → Chromium PDF) against
  **sample records** only; auto-refresh 1 s after typing stops (debounced) + manual Refresh.
- **Diff vs base**: side-by-side diff with the base template so package updates can be merged
  consciously ("Base changed in 2.5.0 — review").

### Smaller screens

Desktop tool; below 1280 px preview only.

## 3. States

| State | What the user sees |
|---|---|
| Rendering | Preview skeleton page; previous PDF stays dimmed until the new one arrives |
| Template error | Line-level error from the Handlebars parse ("Unclosed {{#ifEq}} at line 8"); preview shows the last good render with a banner |
| Sandbox violation | `<script>`, inline event handlers, external URLs → error "Templates can't run scripts or load external resources" (CSP) |
| Missing asset | Warning in Problems; preview shows a placeholder box |
| Overflow | Preview detects content beyond the page on a single-page template: "Content overflows to page 2" |
| Base updated | Banner with "Review diff" |
| Error / offline | Banner; editor content kept locally |

## 4. Interactions & keyboard

- Monaco standard keys (Ctrl+F, Ctrl+/, multi-cursor); Ctrl+S save; Ctrl+Enter refresh preview.
- Tab traps inside Monaco are escaped with **Ctrl+M** (Monaco's "toggle Tab moves focus") — shown
  in the header help, so keyboard users can leave the editor.
- Panes resizable with keyboard (splitter = focusable, arrow keys).

## 5. Data & rules

- Template = Handlebars HTML + CSS; paper size, margins, header/footer, page numbers (03 §11).
- Helpers: `money`, `amountInWords` (EN + BN "টাকা … মাত্র"), `date`, `bnDigits`, `qr`,
  `barcode`, `t`, `ifEq`, `each` — no others; no JS execution; CSP disallows scripts.
- Rendering cache by (template version, record version) at runtime.
- Output: `putPrintTemplate` overlay; validator parses the template, checks variables exist in
  the entity context and helpers are allowed.

## 6. EN / BN

- One template serves both languages via `t` and per-language blocks; preview language toggle;
  BN font (Noto Sans Bengali) embedded in the PDF; amount in words per language.
- Common BN pitfall surfaced in Problems: hard-coded English text outside `t` (warning).

## 7. Acceptance notes

- Edit the money receipt (change title + add a field), preview EN and BN, publish; runtime prints
  the same PDF for the same fixture record (byte-stable except timestamps).
- Template with `<script>` is rejected by the validator.
- Keyboard: leave Monaco with Ctrl+M and reach Save.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Studio permission keys (same as form designer Q1).
2. Should clients' admins be allowed to edit **text only** (not HTML) of some templates in the runtime (e.g. receipt footer note)? Proposed: via template settings fields, later.
3. Letterhead as a background PDF vs HTML header? Proposed: HTML header/footer (smaller, scalable); background PDF later if clients insist.
