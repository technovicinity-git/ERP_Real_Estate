CREATE TABLE "license_clock" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"db_identity" text NOT NULL,
	"max_seen" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "license_clock" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "license_clock" ADD CONSTRAINT "license_clock_single_row" CHECK ("id" = 1);
--> statement-breakpoint
REVOKE ALL ON "license_clock" FROM nexus_app;
--> statement-breakpoint
INSERT INTO "license_clock" ("id", "db_identity") VALUES (1, gen_random_uuid()::text) ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- The database's identity (fingerprint factor, docs/05 §3.2): the cluster's system identifier
-- when readable, else this database's stored random identity. Plus the trusted max-seen time.
CREATE OR REPLACE FUNCTION public.nexus_license_state()
RETURNS TABLE (db_identity text, max_seen timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  sys text;
BEGIN
  BEGIN
    SELECT system_identifier::text INTO sys FROM pg_control_system();
  EXCEPTION WHEN OTHERS THEN
    sys := NULL;
  END;
  RETURN QUERY SELECT coalesce(sys, c.db_identity), c.max_seen FROM license_clock c WHERE c.id = 1;
END;
$$;
--> statement-breakpoint
-- Records a time seen by the runtime; the stored value only moves forward (clock rollback guard).
CREATE OR REPLACE FUNCTION public.nexus_license_seen(at timestamptz)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE license_clock SET max_seen = greatest(coalesce(max_seen, at), at) WHERE id = 1;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.nexus_license_state() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.nexus_license_seen(timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.nexus_license_state() TO nexus_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.nexus_license_seen(timestamptz) TO nexus_app;
