# Setting up your company

The first steps after the ERP is installed: the setup checklist, the company profile, the books and the number series.

## Setup checklist {#checklist}

Administration ▸ **Setup checklist** shows what is still to do, grouped as company, people and access, accounting, sales and messages. Each step links to the screen where it is done and ticks itself when the data is there — no need to mark anything by hand. Work through the required steps first:

| Step | Where |
|---|---|
| Company profile | Administration ▸ Company profile |
| Users and roles | Administration ▸ Users, Roles & permissions |
| Books | Accounting ▸ Fiscal years ▸ Set up books |
| Bank accounts | Accounting ▸ Bank accounts |
| Number series | Administration ▸ Number series |
| Projects, units, price lists, payment plans | Real estate menu |
| Lead sources | CRM ▸ Lead sources |
| SMS and e-mail | Administration ▸ Integrations |

## Company profile {#company}

Administration ▸ **Company profile**: name, legal name, address (two lines, city, post code), phone, e-mail, trade licence, TIN and BIN. The address and contact details print on money receipts, letters and statements, so fill them in before the first receipt.

## Number series {#number-series}

Every numbered document (booking, sale, money receipt, voucher…) takes its number from a **number series**. Some are created by *Set up books*; the others you create here.

1. **New series**: choose the document type, a name and a format, for example `MR-{CO}-{FY}-{#####}`.
2. Tokens: document prefix, company code, branch code, project code, fiscal year, year, month, and the counter (one `#` per digit).
3. **Counter restarts**: never, every year, every fiscal year or every month. **First number** lets you continue from an old system.

Numbers are given when a document is saved, without gaps or repeats. Once a series has issued numbers its format is locked.

> Bookings (`re.booking`) and sales (`re.sale`) need their series before the first booking can be confirmed.

## Bangladesh tax setup {#bd-tax}

If your licence includes BD compliance, **Tax setup** holds the VAT rates, withholding (TDS/VDS) rates and your tax profile. Property VAT on bookings follows the company setting.

## Data from your old system {#opening-data}

Projects, units, customers (parties) and opening balances can be imported from CSV or Excel files — see *Lists, records and imports* in the user guide. Your implementation team usually does this with you.
