-- real-estate 0007 (P9-09): trigram indexes for list search on units (`code`, `view_note`), as
-- core-admin 0001 does for parties.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "re_units_code_trgm" ON "re_units" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "re_units_view_note_trgm" ON "re_units" USING gin ("view_note" gin_trgm_ops);
