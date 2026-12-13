-- group_housing 0004 (P5b-13): the standard group-housing report views (`rpt_gh_*`, read by the
-- report engine with the caller's tenant, company and project scope — rows without a project, such
-- as lands still on sale, are seen only by company-wide grants). "Today" is the Dhaka business
-- date; an installment of a month is due on the last day of that month and overdue after it (the
-- defaulter rule of 08 §9 counts months before the current one).

-- Collections over time: company land unit receipts and joint-account deposits.
CREATE VIEW "rpt_gh_collections" WITH (security_invoker = true) AS
SELECT pay.id, pay.tenant_id, pay.company_id, l.project_id, coalesce(p.name, l.name) AS project_name,
       l.name AS land_name, 'company'::text AS stream, pay.doc_no, pay.payment_date AS entry_date,
       to_char(pay.payment_date, 'YYYY-MM') AS entry_month, m.member_no, pa.name AS member_name,
       pay.mode, pay.amount, pay.amount AS company_amount, 0::numeric(18, 2) AS joint_amount
  FROM gh_unit_sale_payments pay
  JOIN gh_lands l ON l.id = pay.land_id
  LEFT JOIN re_projects p ON p.id = l.project_id
  JOIN gh_members m ON m.id = pay.member_id
  JOIN parties pa ON pa.id = pay.party_id
 WHERE pay.deleted_at IS NULL AND pay.status = 'received'
UNION ALL
SELECT d.id, d.tenant_id, d.company_id, d.project_id, p.name, NULL, 'joint_account', d.doc_no,
       d.deposit_date, to_char(d.deposit_date, 'YYYY-MM'), m.member_no, pa.name, d.mode, d.amount,
       0::numeric(18, 2), d.amount
  FROM gh_member_deposits d
  JOIN re_projects p ON p.id = d.project_id
  JOIN gh_members m ON m.id = d.member_id
  JOIN parties pa ON pa.id = d.party_id
 WHERE d.deleted_at IS NULL AND d.status = 'received';
--> statement-breakpoint

-- Land unit sales and earnings (company books, earnings on sale = price − allocated land cost).
CREATE VIEW "rpt_gh_land_sales" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, l.project_id, l.doc_no AS land_code, l.name AS land_name,
       s.doc_no, s.sale_date, to_char(s.sale_date, 'YYYY-MM') AS sale_month, m.member_no,
       pa.name AS member_name, s.units_count AS units, s.price, s.land_cost,
       s.price - s.land_cost AS earnings, s.collected, s.price - s.collected AS due
  FROM gh_unit_sales s
  JOIN gh_lands l ON l.id = s.land_id
  JOIN gh_members m ON m.id = s.member_id
  JOIN parties pa ON pa.id = s.party_id
 WHERE s.deleted_at IS NULL AND s.status = 'confirmed';
--> statement-breakpoint

-- Budget vs actual per category of the approved plan: BOQ, contingency (rounded per category),
-- planned tasks, approved overrun cover, actual task expenses and contingency used / left.
CREATE VIEW "rpt_gh_budget" WITH (security_invoker = true) AS
WITH v AS (
  SELECT * FROM gh_plan_versions WHERE deleted_at IS NULL AND status = 'approved'
), boq AS (
  SELECT b.plan_version_id, b.category, sum(b.amount) AS boq
    FROM gh_boq_items b WHERE b.deleted_at IS NULL GROUP BY 1, 2
), cat AS (
  SELECT v.id AS plan_version_id, v.tenant_id, v.company_id, v.project_id, c.category,
         coalesce(boq.boq, 0) AS boq, coalesce(bl.contingency_pct, 0) AS contingency_pct
    FROM v
    JOIN (SELECT plan_version_id, category FROM boq
          UNION SELECT plan_version_id, category FROM gh_budget_lines WHERE deleted_at IS NULL) c
      ON c.plan_version_id = v.id
    LEFT JOIN boq ON boq.plan_version_id = v.id AND boq.category = c.category
    LEFT JOIN gh_budget_lines bl
      ON bl.plan_version_id = v.id AND bl.category = c.category AND bl.deleted_at IS NULL
)
SELECT md5(cat.plan_version_id::text || cat.category)::uuid AS id, cat.tenant_id, cat.company_id,
       cat.project_id, p.name AS project_name, cat.category, cat.boq,
       round(cat.boq * cat.contingency_pct / 100, 2) AS contingency,
       cat.boq + round(cat.boq * cat.contingency_pct / 100, 2) AS budget,
       coalesce(tk.planned, 0) AS planned_tasks, coalesce(cv.cover, 0) AS approved_cover,
       coalesce(ex.actual, 0) AS actual, coalesce(cv.contingency_used, 0) AS contingency_used,
       round(cat.boq * cat.contingency_pct / 100, 2) - coalesce(cv.contingency_used, 0) AS contingency_left,
       cat.boq + round(cat.boq * cat.contingency_pct / 100, 2) - coalesce(ex.actual, 0) AS variance
  FROM cat
  JOIN re_projects p ON p.id = cat.project_id
  LEFT JOIN LATERAL (
    SELECT sum(t.planned_cost) AS planned FROM gh_tasks t
     WHERE t.project_id = cat.project_id AND t.category = cat.category
       AND t.deleted_at IS NULL AND t.status <> 'cancelled'
  ) tk ON true
  LEFT JOIN LATERAL (
    SELECT sum(o.amount) AS cover,
           sum(o.amount) FILTER (WHERE o.policy = 'contingency_first') AS contingency_used
      FROM gh_overrun_covers o
     WHERE o.project_id = cat.project_id AND o.category = cat.category
       AND o.deleted_at IS NULL AND o.status = 'approved'
  ) cv ON true
  LEFT JOIN LATERAL (
    SELECT sum(e.amount) AS actual FROM gh_task_expenses e
     WHERE e.project_id = cat.project_id AND e.category = cat.category
       AND e.deleted_at IS NULL AND e.status = 'posted'
  ) ex ON true;
--> statement-breakpoint

-- Task and milestone progress against the timeline.
CREATE VIEW "rpt_gh_progress" WITH (security_invoker = true) AS
WITH d AS (SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date AS today)
SELECT t.id, t.tenant_id, t.company_id, t.project_id, p.name AS project_name, 'task'::text AS kind,
       t.name, t.category, ms.name AS milestone, t.planned_start, t.planned_end AS planned_date,
       t.completed_on AS done_on, t.status, t.planned_cost, t.spent,
       CASE WHEN t.status <> 'done' AND t.planned_end < d.today THEN d.today - t.planned_end
            WHEN t.status = 'done' AND t.completed_on > t.planned_end THEN t.completed_on - t.planned_end
            ELSE 0 END AS days_late
  FROM gh_tasks t
  CROSS JOIN d
  JOIN re_projects p ON p.id = t.project_id
  LEFT JOIN gh_milestones ms ON ms.id = t.milestone_id
 WHERE t.deleted_at IS NULL AND t.status <> 'cancelled'
UNION ALL
SELECT m.id, m.tenant_id, m.company_id, m.project_id, p.name, 'milestone', m.name, NULL, NULL, NULL,
       m.planned_date, m.reached_on, CASE WHEN m.reached_on IS NULL THEN 'open' ELSE 'reached' END,
       0::numeric(18, 2), 0::numeric(18, 2),
       CASE WHEN m.reached_on IS NULL AND m.planned_date < d.today THEN d.today - m.planned_date
            WHEN m.reached_on > m.planned_date THEN m.reached_on - m.planned_date
            ELSE 0 END
  FROM gh_milestones m
  CROSS JOIN d
  JOIN re_projects p ON p.id = m.project_id
 WHERE m.deleted_at IS NULL;
--> statement-breakpoint

-- Joint account statement: the cash and bank lines of each project's fund book with the running
-- balance (computed before any filter, so a date range starts from the true balance).
CREATE VIEW "rpt_gh_fund_statement" WITH (security_invoker = true) AS
SELECT le.id, le.tenant_id, fb.parent_company_id AS company_id, fb.project_id, p.code AS project_code,
       p.name AS project_name, fb.name AS book_name, le.posting_date, le.doc_no, le.voucher_type,
       coalesce(le.narration, '') AS narration, a.code AS account_code, a.name AS account_name,
       pa.name AS party_name, le.base_debit AS money_in, le.base_credit AS money_out,
       sum(le.base_debit - le.base_credit) OVER w AS balance, row_number() OVER w AS seq
  FROM acc_ledger_entries le
  JOIN companies fb ON fb.id = le.company_id AND fb.kind = 'fund'
  JOIN re_projects p ON p.id = fb.project_id
  JOIN acc_accounts a ON a.id = le.account_id AND a.cash_bank IN ('cash', 'bank')
  LEFT JOIN parties pa ON pa.id = le.party_id
WINDOW w AS (PARTITION BY le.company_id ORDER BY le.posting_date, le.doc_no, le.line_no, le.id);
--> statement-breakpoint

-- Member statement: installments due (last day of their month) and deposits received.
CREATE VIEW "rpt_gh_member_statement" WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.company_id, i.project_id, p.name AS project_name, m.member_no,
       pa.name AS member_name, (i.month + interval '1 month - 1 day')::date AS entry_date,
       'installment'::text AS entry_kind, i.kind || ' ' || to_char(i.month, 'YYYY-MM') AS particulars,
       i.amount AS debit, 0::numeric(18, 2) AS credit
  FROM gh_member_installments i
  JOIN gh_roster r ON r.id = i.roster_id
  JOIN gh_members m ON m.id = r.member_id
  JOIN parties pa ON pa.id = m.party_id
  JOIN re_projects p ON p.id = i.project_id
 WHERE i.deleted_at IS NULL AND i.amount > 0
UNION ALL
SELECT d.id, d.tenant_id, d.company_id, d.project_id, p.name, m.member_no, pa.name, d.deposit_date,
       'deposit', d.doc_no, 0::numeric(18, 2), d.amount
  FROM gh_member_deposits d
  JOIN gh_members m ON m.id = d.member_id
  JOIN parties pa ON pa.id = d.party_id
  JOIN re_projects p ON p.id = d.project_id
 WHERE d.deleted_at IS NULL AND d.status = 'received';
--> statement-breakpoint

-- Overdue installments with their age (defaulters & aging).
CREATE VIEW "rpt_gh_defaulters" WITH (security_invoker = true) AS
WITH d AS (
  SELECT i.*, i.amount - i.paid AS open_amount,
         (now() AT TIME ZONE 'Asia/Dhaka')::date - (i.month + interval '1 month - 1 day')::date AS days_overdue
    FROM gh_member_installments i
   WHERE i.deleted_at IS NULL AND i.paid < i.amount
     AND i.month < date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka'))::date
)
SELECT d.id, d.tenant_id, d.company_id, d.project_id, p.name AS project_name, m.member_no,
       pa.name AS member_name, pa.phone AS member_phone, r.status AS roster_status,
       r.defaulter_since, d.days_overdue,
       CASE WHEN d.days_overdue <= 30 THEN d.open_amount ELSE 0 END AS d0_30,
       CASE WHEN d.days_overdue BETWEEN 31 AND 60 THEN d.open_amount ELSE 0 END AS d31_60,
       CASE WHEN d.days_overdue BETWEEN 61 AND 90 THEN d.open_amount ELSE 0 END AS d61_90,
       CASE WHEN d.days_overdue > 90 THEN d.open_amount ELSE 0 END AS d90_plus,
       d.open_amount AS overdue
  FROM d
  JOIN gh_roster r ON r.id = d.roster_id
  JOIN gh_members m ON m.id = r.member_id
  JOIN parties pa ON pa.id = m.party_id
  JOIN re_projects p ON p.id = d.project_id
 WHERE r.status IN ('active', 'defaulter');
--> statement-breakpoint

-- Reconciliation runs with the three checks; the latest run per project is marked.
CREATE VIEW "rpt_gh_reconciliation" WITH (security_invoker = true) AS
SELECT r.id, r.tenant_id, r.company_id, r.project_id, p.name AS project_name, r.run_at,
       (r.run_at AT TIME ZONE 'Asia/Dhaka')::date AS run_date, r.trigger, r.status,
       (SELECT (c->>'difference')::numeric(18, 2) FROM jsonb_array_elements(r.checks) c WHERE c->>'key' = 'a') AS cash_difference,
       (SELECT (c->>'difference')::numeric(18, 2) FROM jsonb_array_elements(r.checks) c WHERE c->>'key' = 'b') AS deposits_difference,
       (SELECT coalesce(sum(jsonb_array_length(coalesce(c->'items', '[]'::jsonb))), 0)::int FROM jsonb_array_elements(r.checks) c) AS items,
       row_number() OVER (PARTITION BY r.project_id ORDER BY r.run_at DESC, r.id) = 1 AS is_latest
  FROM gh_reconciliation_runs r
  JOIN re_projects p ON p.id = r.project_id
 WHERE r.deleted_at IS NULL;
--> statement-breakpoint

-- Lands without a project (not closed) and Groups that stayed but are not in a project.
CREATE VIEW "rpt_gh_unassigned" WITH (security_invoker = true) AS
SELECT l.id, l.tenant_id, l.company_id, NULL::uuid AS project_id, 'land'::text AS kind, l.doc_no AS code,
       l.name, l.name AS land_name, l.status, l.company_units AS units,
       (SELECT count(*) FROM gh_groups g WHERE g.land_id = l.id AND g.deleted_at IS NULL)::int AS groups,
       NULL::int AS members, (l.created_at AT TIME ZONE 'Asia/Dhaka')::date AS since
  FROM gh_lands l
 WHERE l.deleted_at IS NULL AND l.project_id IS NULL AND l.status <> 'closed'
UNION ALL
SELECT g.id, g.tenant_id, g.company_id, NULL::uuid, 'group', g.code, g.name, l.name, g.status,
       g.units_count, NULL::int, g.members_count, (g.updated_at AT TIME ZONE 'Asia/Dhaka')::date
  FROM gh_groups g
  JOIN gh_lands l ON l.id = g.land_id
 WHERE g.deleted_at IS NULL AND g.status = 'stayed' AND g.project_id IS NULL;
--> statement-breakpoint

-- Allocation register (apartment ↔ member) with the draw and the handover.
CREATE VIEW "rpt_gh_allocations" WITH (security_invoker = true) AS
SELECT a.id, a.tenant_id, a.company_id, a.project_id, p.name AS project_name, dr.doc_no AS draw_no,
       dr.status AS draw_status, a.pool, a.ticket, m.member_no, pa.name AS member_name, a.unit_code,
       a.floor, a.apt_type, a.size_sft, a.status, a.handed_over_on,
       a.handover_exception IS NOT NULL AS handover_exception
  FROM gh_allocations a
  JOIN re_projects p ON p.id = a.project_id
  JOIN gh_members m ON m.id = a.member_id
  JOIN parties pa ON pa.id = m.party_id
  LEFT JOIN gh_lottery_draws dr ON dr.id = a.draw_id
 WHERE a.deleted_at IS NULL;
--> statement-breakpoint

-- Settlement register (replacements, exits, closure) with refunds owed and paid.
CREATE VIEW "rpt_gh_settlements" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, s.project_id, p.name AS project_name,
       rp.doc_no AS replacement_no, s.kind, m.member_no, pa.name AS member_name,
       im.member_no AS incoming_no, ip.name AS incoming_name, s.units, s.paid_in, s.forfeiture,
       s.admin_fee, s.refund_owed, s.refund_paid, s.refund_owed - s.refund_paid AS refund_due,
       s.status, (s.created_at AT TIME ZONE 'Asia/Dhaka')::date AS approved_on, s.settled_on
  FROM gh_settlements s
  JOIN re_projects p ON p.id = s.project_id
  JOIN gh_members m ON m.id = s.member_id
  JOIN parties pa ON pa.id = s.party_id
  LEFT JOIN gh_replacements rp ON rp.id = s.replacement_id
  LEFT JOIN gh_members im ON im.id = s.incoming_member_id
  LEFT JOIN parties ip ON ip.id = im.party_id
 WHERE s.deleted_at IS NULL;
--> statement-breakpoint

-- Collection status of a period: installments of its months (due, paid, still due) and the
-- deposits received in it.
CREATE VIEW "rpt_gh_collection_status" WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.company_id, i.project_id, p.name AS project_name, i.month AS entry_date,
       i.amount AS due_amount, i.paid AS paid_amount, i.amount - i.paid AS still_due,
       0::numeric(18, 2) AS collected
  FROM gh_member_installments i
  JOIN re_projects p ON p.id = i.project_id
 WHERE i.deleted_at IS NULL
UNION ALL
SELECT d.id, d.tenant_id, d.company_id, d.project_id, p.name, d.deposit_date, 0::numeric(18, 2),
       0::numeric(18, 2), 0::numeric(18, 2), d.amount
  FROM gh_member_deposits d
  JOIN re_projects p ON p.id = d.project_id
 WHERE d.deleted_at IS NULL AND d.status = 'received';
--> statement-breakpoint

-- Lifecycle pipeline: one row per land, Group or group project in its current stage (one 0/1
-- column per stage, so the stages total by summing).
CREATE VIEW "rpt_gh_pipeline" WITH (security_invoker = true) AS
WITH items AS (
  SELECT l.id, l.tenant_id, l.company_id, l.project_id,
         CASE WHEN l.status = 'acquiring' THEN 'acquiring' ELSE 'selling' END AS stage
    FROM gh_lands l
   WHERE l.deleted_at IS NULL AND l.project_id IS NULL AND l.status IN ('acquiring', 'selling', 'sold_out')
  UNION ALL
  SELECT g.id, g.tenant_id, g.company_id, g.project_id,
         CASE WHEN g.status IN ('forming', 'assigned') THEN 'groups' ELSE 'decisions' END
    FROM gh_groups g
   WHERE g.deleted_at IS NULL
     AND (g.status IN ('forming', 'assigned', 'decision_pending')
          OR (g.status = 'stayed' AND g.project_id IS NULL))
  UNION ALL
  SELECT p.id, p.tenant_id, p.company_id, p.id,
         CASE WHEN p.status = 'closed' THEN 'closed'
              WHEN EXISTS (SELECT 1 FROM gh_lottery_draws dr WHERE dr.project_id = p.id
                             AND dr.deleted_at IS NULL AND dr.status <> 'superseded') THEN 'allocation'
              WHEN EXISTS (SELECT 1 FROM gh_plan_versions v WHERE v.project_id = p.id
                             AND v.deleted_at IS NULL AND v.status = 'approved') THEN 'construction'
              ELSE 'projects' END
    FROM re_projects p
   WHERE p.deleted_at IS NULL AND p.delivery_model = 'group'
)
SELECT id, tenant_id, company_id, project_id, stage,
       (stage = 'acquiring')::int AS acquiring, (stage = 'selling')::int AS selling,
       (stage = 'groups')::int AS groups, (stage = 'decisions')::int AS decisions,
       (stage = 'projects')::int AS projects, (stage = 'construction')::int AS construction,
       (stage = 'allocation')::int AS allocation, (stage = 'closed')::int AS closed
  FROM items;
--> statement-breakpoint

-- Needs attention: one row per item waiting on someone (one 0/1 column per kind) — members
-- overdue, planned tasks whose start has come but the joint account can't fund them, plan /
-- replacement / overrun approvals pending, Groups with a decision due and projects whose latest
-- reconciliation shows a difference.
CREATE VIEW "rpt_gh_attention" WITH (security_invoker = true) AS
WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Dhaka')::date AS d),
funds AS (
  SELECT p.id AS project_id,
         coalesce((SELECT sum(le.debit - le.credit) FROM acc_ledger_entries le
                     JOIN acc_accounts a ON a.id = le.account_id AND a.cash_bank IN ('cash', 'bank')
                    WHERE le.company_id = fb.id), 0)
         - coalesce((SELECT sum(greatest(t.planned_cost + t.covered - t.spent, 0)) FROM gh_tasks t
                      WHERE t.project_id = p.id AND t.deleted_at IS NULL
                        AND t.status IN ('funded', 'in_progress')), 0) AS available
    FROM re_projects p
    JOIN companies fb ON fb.project_id = p.id AND fb.kind = 'fund' AND fb.deleted_at IS NULL
   WHERE p.deleted_at IS NULL AND p.delivery_model = 'group'
),
items AS (
  SELECT r.id, r.tenant_id, r.company_id, r.project_id, pa.name AS subject, min(i.month) AS since,
         sum(i.amount - i.paid) AS amount, 'overdue_member'::text AS kind
    FROM gh_member_installments i
    JOIN gh_roster r ON r.id = i.roster_id AND r.status IN ('active', 'defaulter')
    JOIN gh_members m ON m.id = r.member_id
    JOIN parties pa ON pa.id = m.party_id
   WHERE i.deleted_at IS NULL AND i.paid < i.amount
     AND i.month < date_trunc('month', (now() AT TIME ZONE 'Asia/Dhaka'))::date
   GROUP BY r.id, r.tenant_id, r.company_id, r.project_id, pa.name
  UNION ALL
  SELECT t.id, t.tenant_id, t.company_id, t.project_id, t.name, t.planned_start,
         t.planned_cost - greatest(coalesce(f.available, 0), 0), 'task_blocked'
    FROM gh_tasks t
    CROSS JOIN today
    LEFT JOIN funds f ON f.project_id = t.project_id
   WHERE t.deleted_at IS NULL AND t.status = 'planned' AND t.planned_start <= today.d
     AND t.planned_cost > coalesce(f.available, 0)
  UNION ALL
  SELECT v.id, v.tenant_id, v.company_id, v.project_id, 'v' || v.version_no,
         (v.submitted_at AT TIME ZONE 'Asia/Dhaka')::date, v.budget_total, 'plan_approval'
    FROM gh_plan_versions v
   WHERE v.deleted_at IS NULL AND v.status = 'submitted'
  UNION ALL
  SELECT x.id, x.tenant_id, x.company_id, x.project_id, x.doc_no,
         (x.submitted_at AT TIME ZONE 'Asia/Dhaka')::date, NULL, 'replacement_approval'
    FROM gh_replacements x
   WHERE x.deleted_at IS NULL AND x.status = 'submitted'
  UNION ALL
  SELECT o.id, o.tenant_id, o.company_id, o.project_id, t.name,
         (o.created_at AT TIME ZONE 'Asia/Dhaka')::date, o.amount, 'overrun_approval'
    FROM gh_overrun_covers o
    JOIN gh_tasks t ON t.id = o.task_id
   WHERE o.deleted_at IS NULL AND o.status = 'pending'
  UNION ALL
  SELECT g.id, g.tenant_id, g.company_id, g.project_id, g.name,
         (g.updated_at AT TIME ZONE 'Asia/Dhaka')::date, NULL, 'decision_due'
    FROM gh_groups g
   WHERE g.deleted_at IS NULL AND g.status = 'decision_pending'
  UNION ALL
  SELECT r.id, r.tenant_id, r.company_id, r.project_id, r.status,
         (r.run_at AT TIME ZONE 'Asia/Dhaka')::date, NULL, 'reconciliation_difference'
    FROM (SELECT rr.*, row_number() OVER (PARTITION BY rr.project_id ORDER BY rr.run_at DESC, rr.id) AS n
            FROM gh_reconciliation_runs rr WHERE rr.deleted_at IS NULL) r
   WHERE r.n = 1 AND r.status = 'difference'
)
SELECT it.id, it.tenant_id, it.company_id, it.project_id, coalesce(p.name, '') AS project_name,
       it.kind, it.subject, it.since, it.amount,
       (it.kind = 'overdue_member')::int AS overdue_members,
       (it.kind = 'task_blocked')::int AS tasks_blocked,
       (it.kind = 'plan_approval')::int AS plan_approvals,
       (it.kind = 'replacement_approval')::int AS replacement_approvals,
       (it.kind = 'overrun_approval')::int AS overrun_approvals,
       (it.kind = 'decision_due')::int AS decisions_due,
       (it.kind = 'reconciliation_difference')::int AS reconciliation_differences
  FROM items it
  LEFT JOIN re_projects p ON p.id = it.project_id;
--> statement-breakpoint
GRANT SELECT ON "rpt_gh_collections", "rpt_gh_land_sales", "rpt_gh_budget", "rpt_gh_progress", "rpt_gh_fund_statement", "rpt_gh_member_statement", "rpt_gh_defaulters", "rpt_gh_reconciliation", "rpt_gh_unassigned", "rpt_gh_allocations", "rpt_gh_settlements", "rpt_gh_collection_status", "rpt_gh_pipeline", "rpt_gh_attention" TO "nexus_app";
