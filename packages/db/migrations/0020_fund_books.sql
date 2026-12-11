ALTER TABLE "companies" ADD COLUMN "kind" text DEFAULT 'company' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "parent_company_id" uuid;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_parent_company_id_companies_id_fk" FOREIGN KEY ("parent_company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "companies_fund_project_uq" ON "companies" USING btree ("project_id") WHERE "companies"."project_id" is not null and "companies"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_kind_check" CHECK ("companies"."kind" in ('company', 'fund'));--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_fund_parent_check" CHECK (("companies"."kind" = 'fund') = ("companies"."parent_company_id" is not null));