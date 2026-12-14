# Units and bookings

From a project and its units to a confirmed booking: prices, the availability grid, holds, the booking wizard and payment plans.

## Projects and units {#projects-units}

- **Projects** (Real estate ▸ Projects): name, location, type. Saving a project creates its cost centre in accounting.
- **Buildings**: the number of floors and basements creates the floors. **Generate units** creates the units floor by floor (`A-5`, basements `A-B1`).
- **Units**: type, size (sft; katha for plots), facing, parking. A unit's status only changes through its actions (hold, book, sell, block…), never by editing the field, and every change is kept in its history.
- **Block** takes a unit off sale for a reason (for example the owner's own use); **Unblock** puts it back.
- Units given to a landowner under a signed agreement are **not for sale**.

## Price lists {#price-lists}

A price list belongs to a project and starts on a date; the latest active list in force on a date is used.

- **Rates** by building, floor range, unit type or facing — the most specific row wins.
- **Premiums** for floor, corner, facing, view or type: per sft, a percent of the base, or a fixed amount.
- Price = rate × size + premiums + parking + utility + other charges.
- **Apply** writes the prices on the available units. Units already held or sold keep their price.

## Availability grid {#availability}

Real estate ▸ **Units** shows a project floor by floor, one cell per unit, with its code, status and colour.

- Pick the project, then the building tab. Filter by type, size, facing or price; the legend switches statuses on and off and shows the counts.
- Arrow keys move between cells; Enter opens the side panel with the price breakdown and actions.
- The grid refreshes every minute, so you see other people's holds and bookings.
- On a phone the grid becomes a list by floor, starting with available units.

## Holds {#holds}

A hold keeps a unit for a customer for a short time (48 hours by default; the administrator sets the limit).

1. Select an available unit and press **Hold**.
2. Choose the customer, or type a name and phone number.
3. The unit shows as **Held** until it is booked, released or the hold runs out.

If two people hold the same unit at the same moment, only one succeeds; the other is told the unit was just taken. **Release** ends a hold early.

## The booking wizard {#booking}

Select a unit and press **Book unit**. The unit is held while the booking is a draft ("Held (draft booking)"); **Resume booking** opens the same draft later. The draft saves itself as you go.

1. **Unit**: check the unit and its price.
2. **Applicants**: the primary applicant and any co-applicants. While you type the phone or NID, the ERP looks for existing customers: **Use this applicant**, or **Create anyway** with a reason. Add nominees with their relation and share (shares must add up to 100 %).
3. **Price**: the price breakdown, a discount (amount or percent, with a reason) and the sales agent if any.
4. **Payment plan**: pick a plan; the schedule of dues is worked out so that it adds up to the price exactly. You may change dates and amounts if allowed.
5. **Documents**: attach the application form, NID copies, photos.
6. **Review**: anything still missing is listed with a link to its step.

Press **Confirm booking**. The booking gets its number, the unit becomes **Booked**, and the schedule is saved. If the discount is above the company limit (or the schedule was changed by hand and the company asks for approval), the button is **Send for approval**: the unit stays held until an approver decides.

Use `Alt ←` and `Alt →` to move between steps.

> Print the **allotment letter** from the booking page. It shows "draft" until the booking is confirmed.

## Payment plans {#payment-plans}

Real estate ▸ **Payment plans** holds the plan templates (for example "Standard 36 months").

- Lines: booking money, down payment, installments (count and how often), milestone payments (for example "on roof casting").
- Each line is a percent of the price, a fixed amount, or the actual amount entered at booking. Percent lines must add up to 100 %.
- Rounding (to 1, 10, 100 or 1,000 taka) and which line takes the remainder.

Milestone dues have no date until the project reaches the milestone (see *Construction* in the after-sale guide).

## Making the sale {#make-sale}

On a confirmed booking press **Make the sale**. The unit becomes **Sold**, the sale gets its number, and applicants, nominees, the schedule and the receipts move to the sale. From then on you work on the sale page (*Sale 360°*).
