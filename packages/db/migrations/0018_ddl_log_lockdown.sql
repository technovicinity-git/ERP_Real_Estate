ALTER TABLE "meta_ddl_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Instance-wide DDL log: only the owner (package install) reads or writes it.
REVOKE ALL ON "meta_ddl_log" FROM nexus_app;
