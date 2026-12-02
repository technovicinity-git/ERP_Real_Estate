-- Auth support that drizzle-kit can't express (docs/06 §1.1, P1-02).

-- 1. Tenant lookup before anyone is signed in. V1 runs one tenant per instance (02 §5); the
--    API knows its tenant's code (ERP_TENANT_CODE) but the app role can't read `tenants`
--    without a tenant set (RLS fails closed). This SECURITY DEFINER function, owned by the
--    migrator, returns only the id of an ACTIVE tenant with that exact code — nothing else.
CREATE OR REPLACE FUNCTION public.instance_tenant_id(p_code text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT id FROM public.tenants WHERE code = p_code AND status = 'active'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.instance_tenant_id(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.instance_tenant_id(text) TO nexus_app;
--> statement-breakpoint

-- 2. audit_log is append-only (06 §2, 09 §6). The app role keeps SELECT/INSERT only…
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM nexus_app;
--> statement-breakpoint
-- …and a trigger rejects changes from anyone, owners included (they bypass grants and RLS).
CREATE OR REPLACE FUNCTION public.audit_log_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only (% is not allowed)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_append_only();
--> statement-breakpoint
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_append_only();
