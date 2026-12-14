# Collections

Taking payments from customers: money receipts, cheques, late fees, waivers and reminders.

## Receive a payment {#receive-payment}

Real estate ▸ **Collections** ▸ **Receive payment** (or press `R` on a sale page).

1. Search by unit code, sale or booking number, customer name or phone number, and pick the sale.
2. The amount starts at what is **due now** (overdue plus due today). Change it if the customer pays more or less. You can type `3,99,400`, `399400` or Bangla digits; the amount in words is shown.
3. Choose how it was paid: cash (`C`), cheque (`Q`), pay order, bank transfer, mobile banking (provider, transaction ID, sender) or online. Only the fields for that mode show.
4. Press **Save & print** (`Ctrl Enter`). The money receipt opens at once, with an office copy and a customer copy on one page, in the language chosen.

Pressing the button twice, or a dropped connection, never makes two receipts: the ERP recognises the same request.

## What the payment pays {#allocation}

The payment pays the dues already due, **oldest first**. Late fees and other charges are paid last (your company may choose first). Anything left over is the customer's **advance**: it is shown on the receipt and pays the next dues automatically when they fall due.

Users allowed to do so can allocate a payment by hand, due by due.

## Cheques and pay orders {#cheques}

A cheque or pay order is recorded in accounting's **Cheque register** as "pending". A cheque dated later is a post-dated cheque (PDC).

- When the bank clears it, accounting marks it **cleared** in the cheque register; the receipt becomes cleared too.
- If it **bounces**, the receipt is reversed: the dues it paid are open again, a bounce charge may be added, and the sale page shows a banner.

The list **Cheques not cleared** under Collections shows what is still waiting.

## Cancel a receipt {#cancel-receipt}

Open the receipt and press **Cancel receipt**, with a reason. The accounting entry is reversed and the dues open again. A cheque not yet cleared is cancelled in the cheque register. A receipt whose cheque has already cleared can't be cancelled this way; the money is returned through a cancellation and refund.

Receipts are dated today. Back-dating is possible only if your company allows it, and never into a closed accounting month.

## Late fees {#late-fees}

If your company charges late fees, a daily job adds them (once a month, for the month before) for dues paid late, after the grace days, never above the cap. One late-fee due per booking appears in the schedule. Late fees are not part of the price, count as overdue and are paid last.

## Waivers {#waivers}

To forgive a late fee or charge, open the sale's schedule, choose the charge and press **Waive** (all or part, with a reason). Depending on the amount it goes to an approver. While it waits, the schedule row shows "Waiver waiting".

## Reminders {#reminders}

- Customers get SMS reminders before a due date, on the due date and weekly while something is overdue, and a thank-you SMS for every receipt (if your company has set up SMS).
- **Send reminder** on a sale page sends one now; the dialog shows what the customer will receive and in which language.

## Customer statement {#statement}

On the sale page, **Print** ▸ **Customer statement** lists every due and receipt by date with a running balance, cheques not yet cleared and the coming installments.
