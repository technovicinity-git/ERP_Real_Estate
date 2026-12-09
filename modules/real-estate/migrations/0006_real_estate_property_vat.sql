-- Property VAT on sales (P8-01; 08-MODULES/reports-bd-payments.md B, decided 2026-12-09: VAT is
-- added on top of the price, on price dues only). A confirmed booking keeps the rate it was
-- confirmed at (BD compliance's property VAT by kind, size and district); each price due — booking
-- money, down payment, installment, milestone — gets a `vat` due right after it (`vat_for`), kept
-- in step when the schedule is rescheduled. VAT paid is moved to output VAT when it is allocated.
ALTER TABLE "re_schedules" DROP CONSTRAINT "re_schedules_type_check";--> statement-breakpoint
ALTER TABLE "re_schedules" ADD CONSTRAINT "re_schedules_type_check" CHECK ("due_type" in ('booking_money','down_payment','installment','milestone','charge','vat'));--> statement-breakpoint
ALTER TABLE "re_schedules" DROP CONSTRAINT "re_schedules_date_check";--> statement-breakpoint
ALTER TABLE "re_schedules" ADD CONSTRAINT "re_schedules_date_check" CHECK ("due_date" is not null or "due_type" = 'milestone' or ("due_type" = 'vat' and "milestone_key" is not null));--> statement-breakpoint
ALTER TABLE "re_schedules" ADD COLUMN "vat_for" uuid REFERENCES "re_schedules"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "re_schedules" ADD CONSTRAINT "re_schedules_vat_for_check" CHECK (("due_type" = 'vat') = ("vat_for" IS NOT NULL));--> statement-breakpoint
CREATE INDEX "re_schedules_vat_for_idx" ON "re_schedules" USING btree ("vat_for") WHERE "vat_for" is not null;--> statement-breakpoint
ALTER TABLE "re_bookings" ADD COLUMN "vat_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "re_bookings" ADD COLUMN "vat_code" text;--> statement-breakpoint
ALTER TABLE "re_bookings" ADD CONSTRAINT "re_bookings_vat_check" CHECK ("vat_pct" IS NULL OR "vat_pct" BETWEEN 0 AND 100);
