CREATE TABLE "integrity_state" (
	"component" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"first_failed_at" timestamp with time zone,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "integrity_state_status_check" CHECK ("integrity_state"."status" in ('ok', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "integrity_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meta_packages" ADD COLUMN "signed" text;--> statement-breakpoint
REVOKE ALL ON "integrity_state" FROM nexus_app;
--> statement-breakpoint
-- Integrity self-checks (docs/05 §6, P9-02). A failure keeps its first time until the check passes
-- again (the delay to read-only runs from it); the app role only reports and reads.
CREATE OR REPLACE FUNCTION public.nexus_integrity_report(component text, ok boolean, problems jsonb)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO integrity_state AS s (component, status, problems, first_failed_at, checked_at)
  VALUES (
    left(component, 40),
    CASE WHEN ok THEN 'ok' ELSE 'failed' END,
    CASE WHEN jsonb_typeof(problems) = 'array' THEN problems ELSE '[]'::jsonb END,
    CASE WHEN ok THEN NULL ELSE now() END,
    now()
  )
  ON CONFLICT (component) DO UPDATE SET
    status = excluded.status,
    problems = excluded.problems,
    first_failed_at = CASE WHEN excluded.status = 'ok' THEN NULL
                           ELSE coalesce(s.first_failed_at, excluded.first_failed_at) END,
    checked_at = excluded.checked_at;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.nexus_integrity_state()
RETURNS TABLE (component text, status text, problems jsonb, first_failed_at timestamptz, checked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT component, status, problems, first_failed_at, checked_at FROM integrity_state ORDER BY component;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.nexus_integrity_report(text, boolean, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.nexus_integrity_state() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.nexus_integrity_report(text, boolean, jsonb) TO nexus_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.nexus_integrity_state() TO nexus_app;
