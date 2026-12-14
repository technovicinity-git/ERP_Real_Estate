-- core-admin 0001 (P9-09): list search (`?q=`) matches `%text%` in an entity's search fields,
-- which no btree serves: on 100k parties every search read the whole table. Trigram indexes
-- (pg_trgm, part of PostgreSQL) answer the same ILIKE in a few milliseconds.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "parties_code_trgm" ON "parties" USING gin ("code" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "parties_name_trgm" ON "parties" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "parties_name_bn_trgm" ON "parties" USING gin ("name_bn" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "parties_phone_trgm" ON "parties" USING gin ("phone" gin_trgm_ops);
