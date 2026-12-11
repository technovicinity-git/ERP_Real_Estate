-- audit_log partitioned by month (docs/06 §2, 09 §6, P1-06). Hand-written: drizzle-kit can't
-- express partitioning. The schema TS (packages/db/src/schema/core.ts) matches the parent table
-- (id from audit_log_seq, PK (id, at)) so `db:check` stays in sync.
--
-- 1. The old table steps aside; its indexes go (their names are reused below).
ALTER TABLE public.audit_log RENAME TO audit_log_old;
--> statement-breakpoint
DROP INDEX public.audit_log_tenant_at_idx;
--> statement-breakpoint
DROP INDEX public.audit_log_record_idx;
--> statement-breakpoint
DROP INDEX public.audit_log_user_idx;
--> statement-breakpoint

-- 2. Ids continue where the old identity stopped (PostgreSQL 16: no identity on partitioned tables).
CREATE SEQUENCE public.audit_log_seq AS bigint;
--> statement-breakpoint
SELECT setval('public.audit_log_seq', COALESCE((SELECT max(id) FROM public.audit_log_old), 0) + 1, false);
--> statement-breakpoint

-- 3. The partitioned parent: same columns, defaults and CHECK (LIKE keeps the action list current).
CREATE TABLE public.audit_log (
  LIKE public.audit_log_old INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
  CONSTRAINT audit_log_id_at_pk PRIMARY KEY (id, at)
) PARTITION BY RANGE (at);
--> statement-breakpoint
ALTER TABLE public.audit_log ALTER COLUMN id SET DEFAULT nextval('public.audit_log_seq');
--> statement-breakpoint
ALTER SEQUENCE public.audit_log_seq OWNED BY public.audit_log.id;
--> statement-breakpoint
CREATE INDEX audit_log_tenant_at_idx ON public.audit_log USING btree (tenant_id, at);
--> statement-breakpoint
CREATE INDEX audit_log_record_idx ON public.audit_log USING btree (entity, record_id);
--> statement-breakpoint
CREATE INDEX audit_log_user_idx ON public.audit_log USING btree (user_id);
--> statement-breakpoint
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON public.audit_log AS PERMISSIVE FOR ALL TO "nexus_app"
  USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
--> statement-breakpoint
-- Append-only for the app: SELECT/INSERT through the parent only (default privileges gave more).
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM nexus_app;
--> statement-breakpoint

-- 4. Monthly partitions, kept ahead by this function (erp-api calls it at startup and daily;
--    the worker takes it over with P1-07). Runs as the owner (SECURITY DEFINER) so the app role
--    can call it without DDL rights. Each partition is closed to the app role (REVOKE ALL): rows
--    are reached through the parent only, so nobody can UPDATE/DELETE a partition directly.
--    A month whose rows already sit in the default partition can't get a partition (PostgreSQL
--    would refuse); it is reported as 'blocked' for the operator.
CREATE OR REPLACE FUNCTION public.audit_log_ensure_partitions(
  p_ahead integer DEFAULT 3,
  p_from date DEFAULT NULL
)
RETURNS TABLE (partition_name text, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET timezone = 'UTC'
AS $$
DECLARE
  v_month date := date_trunc('month', COALESCE(p_from, now()::date))::date;
  -- Up to `p_ahead` months after this month, or the start month itself if that is later.
  v_last date := GREATEST(
    (date_trunc('month', now()) + make_interval(months => GREATEST(p_ahead, 0)))::date,
    date_trunc('month', COALESCE(p_from, now()::date))::date
  );
  v_name text;
BEGIN
  IF p_ahead < 0 OR p_ahead > 120 THEN
    RAISE EXCEPTION 'p_ahead must be between 0 and 120';
  END IF;
  WHILE v_month <= v_last LOOP
    v_name := format('audit_log_y%sm%s', to_char(v_month, 'YYYY'), to_char(v_month, 'MM'));
    IF to_regclass('public.' || v_name) IS NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.audit_log_default
        WHERE at >= v_month AND at < (v_month + interval '1 month')
      ) THEN
        partition_name := v_name;
        status := 'blocked';
        RETURN NEXT;
      ELSE
        EXECUTE format(
          'CREATE TABLE public.%I PARTITION OF public.audit_log FOR VALUES FROM (%L) TO (%L)',
          v_name, v_month::timestamptz, (v_month + interval '1 month')::timestamptz
        );
        EXECUTE format('REVOKE ALL ON public.%I FROM nexus_app', v_name);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_name);
        partition_name := v_name;
        status := 'created';
        RETURN NEXT;
      END IF;
    END IF;
    v_month := (v_month + interval '1 month')::date;
  END LOOP;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_log_ensure_partitions(integer, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_log_ensure_partitions(integer, date) TO nexus_app;
--> statement-breakpoint

-- 5. Safety net: an audit write for a month without a partition still succeeds.
CREATE TABLE public.audit_log_default PARTITION OF public.audit_log DEFAULT;
--> statement-breakpoint
REVOKE ALL ON public.audit_log_default FROM nexus_app;
--> statement-breakpoint
ALTER TABLE public.audit_log_default ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 6. Partitions from the oldest existing row's month to 12 months ahead, then move the rows.
SELECT count(*) FROM public.audit_log_ensure_partitions(
  12,
  (SELECT min(at)::date FROM public.audit_log_old)
);
--> statement-breakpoint
INSERT INTO public.audit_log
  (id, tenant_id, company_id, user_id, action, entity, record_id, before, after, diff, ip,
   user_agent, request_id, at)
SELECT id, tenant_id, company_id, user_id, action, entity, record_id, before, after, diff, ip,
       user_agent, request_id, at
FROM public.audit_log_old;
--> statement-breakpoint
DROP TABLE public.audit_log_old;
--> statement-breakpoint

-- 7. Append-only for everyone, owners included: the row trigger on the parent is cloned to every
--    partition (present and future); TRUNCATE is refused at the parent.
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_append_only();
