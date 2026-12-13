-- Integrity alert (P9-02, docs/05 §6): `integrity_failed` joins the rule-type alerts that keep at
-- most one open alert per instance (opened by a failed heartbeat report, resolved by a clean one).
DROP INDEX "license_alerts_open_rule_key";--> statement-breakpoint
CREATE UNIQUE INDEX "license_alerts_open_rule_key" ON "license_alerts" USING btree ("instance_id","kind") WHERE "license_alerts"."resolved_at" is null and "license_alerts"."kind" in ('heartbeat_missing','heartbeat_missing_long','version_drift','disk_low','backup_failed','over_user_limit','integrity_failed');
