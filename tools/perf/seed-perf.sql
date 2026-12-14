-- Performance dataset (P9-09, docs/10 §9.3). Fills a FRESH runtime database (after migrate and
-- seed) with the volumes of the NFRs in docs/01 §7: 100k units, 100k parties, 2.5M posted
-- vouchers with 10M ledger entries (and 10M voucher lines), 200 projects, a chart of accounts,
-- four fiscal years, and 300 users with ready sessions for the k6 run (no login per user).
--
-- NEVER run this on a client's database: it bypasses triggers and writes synthetic books.
-- It refuses to run when perf data is already there.
--
--   docker compose -p <project> exec -T postgres psql -U nexus -d nexus \
--     -v units=100000 -v parties=100000 -v vouchers=2500000 -v users=300 < tools/perf/seed-perf.sql
--
-- Runs as the database owner: `session_replication_role = replica` switches off the ledger
-- triggers (period, balance, immutability) for the bulk load; every voucher is still balanced.
\set ON_ERROR_STOP on
\timing on
\if :{?units} \else \set units 100000 \endif
\if :{?parties} \else \set parties 100000 \endif
\if :{?vouchers} \else \set vouchers 2500000 \endif
\if :{?users} \else \set users 300 \endif

set session_replication_role = replica;
set synchronous_commit = off;
set work_mem = '256MB';
set maintenance_work_mem = '1GB';

begin;

-- Ids are UUIDv7 like the app's (time-ordered, so the indexes fill as in real use).
create function pg_temp.uuid7() returns uuid language sql volatile as $$
  select encode(set_bit(set_bit(overlay(uuid_send(gen_random_uuid()) placing
    substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6),
    52, 1), 53, 1), 'hex')::uuid
$$;

create temp table ctx on commit drop as
select c.tenant_id, c.id as company_id,
       (select u.id from users u where u.tenant_id = c.tenant_id order by u.created_at limit 1) as admin_id
  from companies c
 where c.deleted_at is null
 order by c.created_at
 limit 1;

do $$
begin
  if (select count(*) from ctx) = 0 then raise exception 'no company: run migrate and seed first'; end if;
  if exists (select 1 from parties where code like 'PF-%') then
    raise exception 'perf data already loaded';
  end if;
end $$;

-- ------------------------------------------------------------------ chart of accounts
create temp table perf_acc on commit drop as
select pg_temp.uuid7() as id, t.code, t.name, t.account_type, null::uuid as parent_id, true as is_group
  from (values ('P1', 'Assets', 'asset'), ('P2', 'Liabilities', 'liability'),
               ('P3', 'Equity', 'equity'), ('P4', 'Income', 'income'),
               ('P5', 'Expenses', 'expense')) t(code, name, account_type);
insert into perf_acc
select pg_temp.uuid7(), g.code || lpad(n::text, 3, '0'), g.name || ' ' || n, g.account_type, g.id, false
  from perf_acc g cross join generate_series(1, 12) n;

insert into acc_accounts (id, tenant_id, company_id, created_by, updated_by, code, name,
                          account_type, parent_id, is_group, control, cash_bank)
select a.id, x.tenant_id, x.company_id, x.admin_id, x.admin_id, a.code, a.name, a.account_type,
       a.parent_id, a.is_group,
       case when a.code = 'P1001' then 'receivable' when a.code = 'P2001' then 'payable' else 'none' end,
       case when a.code = 'P1002' then 'cash' when a.code = 'P1003' then 'bank' else 'none' end
  from perf_acc a cross join ctx x;

-- Fiscal years July–June (Bangladesh), 2023-24 to 2026-27, with monthly periods.
create temp table perf_fy on commit drop as
select pg_temp.uuid7() as id, y,
       make_date(y, 7, 1) as start_date, make_date(y + 1, 6, 30) as end_date
  from generate_series(2023, 2026) y;
insert into acc_fiscal_years (id, tenant_id, company_id, created_by, updated_by, name,
                              start_date, end_date, status)
select f.id, x.tenant_id, x.company_id, x.admin_id, x.admin_id,
       'FY ' || f.y || '-' || right((f.y + 1)::text, 2), f.start_date, f.end_date, 'open'
  from perf_fy f cross join ctx x;
insert into acc_periods (id, tenant_id, company_id, created_by, updated_by, fiscal_year_id,
                         period_no, name, start_date, end_date)
select pg_temp.uuid7(), x.tenant_id, x.company_id, x.admin_id, x.admin_id, f.id, m,
       to_char(f.start_date + make_interval(months => m - 1), 'Mon YYYY'),
       (f.start_date + make_interval(months => m - 1))::date,
       (f.start_date + make_interval(months => m) - interval '1 day')::date
  from perf_fy f cross join generate_series(1, 12) m cross join ctx x;

-- ------------------------------------------------------------------ parties
insert into parties (id, tenant_id, created_by, updated_by, code, name, party_type, phone, email, active)
select pg_temp.uuid7(), x.tenant_id, x.admin_id, x.admin_id,
       'PF-' || lpad(g::text, 6, '0'),
       (array['Rahim','Karim','Fatema','Ayesha','Hasan','Nusrat','Tanvir','Sadia','Imran','Farhana',
              'Rakib','Shirin','Mahmud','Jannat','Arif','Sharmin','Sabbir','Ruma','Kamal','Nasrin'])[1 + g % 20]
       || ' ' ||
       (array['Ahmed','Hossain','Rahman','Islam','Chowdhury','Uddin','Akter','Khan','Sarkar','Mia',
              'Begum','Talukder','Sheikh','Bhuiyan','Haque','Molla','Siddique','Biswas','Das','Roy'])[1 + (g / 20) % 20]
       || ' ' || g,
       case when g % 10 < 8 then 'customer' when g % 10 = 8 then 'supplier' else 'agent' end,
       '017' || lpad((g * 7919 % 100000000)::text, 8, '0'),
       'party' || g || '@example.com',
       true
  from generate_series(1, :parties) g cross join ctx x;

create temp table perf_party on commit drop as
select row_number() over (order by code) - 1 as rn, id from parties where code like 'PF-%';
create index on perf_party (rn);

-- ------------------------------------------------------------------ projects and units
create temp table perf_project on commit drop as
select g - 1 as rn, pg_temp.uuid7() as id, g as pno from generate_series(1, 200) g;
create index on perf_project (rn);
insert into re_projects (id, tenant_id, company_id, created_by, updated_by, code, name,
                         delivery_model, project_type, district, storeys, total_units, status)
select p.id, x.tenant_id, x.company_id, x.admin_id, x.admin_id,
       'PRJ-' || lpad(p.pno::text, 4, '0'),
       (array['Lake View','Green Valley','Sky Tower','River Side','Palm Court','Sunrise',
              'Royal Garden','Blue Bay'])[1 + p.pno % 8] || ' ' || p.pno,
       'developer', case when p.pno % 5 = 0 then 'plot' else 'apartment' end,
       (array['Dhaka','Chattogram','Gazipur','Narayanganj','Sylhet'])[1 + p.pno % 5],
       14, :units / 200,
       (array['launched','under_construction','completed','handed_over'])[1 + p.pno % 4]
  from perf_project p cross join ctx x;

insert into re_units (id, tenant_id, company_id, created_by, updated_by, project_id, code, unit_type,
                      size_sft, bedrooms, bathrooms, facing, base_rate_per_sft, base_price,
                      parking_price, utility_charge, other_charges, total_price, status)
select pg_temp.uuid7(), x.tenant_id, x.company_id, x.admin_id, x.admin_id, p.id,
       'U-' || lpad(g::text, 6, '0'),
       (array['flat','flat','flat','duplex','shop','parking'])[1 + g % 6],
       s.sft, 2 + g % 3, 2 + g % 2,
       (array['north','south','east','west'])[1 + g % 4],
       s.rate, s.sft * s.rate, 500000, 150000, 0, s.sft * s.rate + 650000,
       (array['available','available','booked','sold','sold','registered','handed_over','held'])[1 + g % 8]
  from generate_series(1, :units) g
  join perf_project p on p.rn = g % 200
  cross join lateral (select (900 + g % 1600)::numeric as sft, (7000 + (g % 9) * 500)::numeric as rate) s
  cross join ctx x;

-- ------------------------------------------------------------------ vouchers and ledger
-- Four lines each: two debits and two credits of the same amounts (balanced), dated over
-- 2023-07-01 … 2026-12-12 (1,261 days). Receipts carry a customer on the receivable line.
create temp table perf_acc_leaf on commit drop as
select row_number() over (order by code) - 1 as rn, id, account_type
  from perf_acc where not is_group;
create temp table perf_v on commit drop as
select g, pg_temp.uuid7() as id,
       (date '2023-07-01' + (g % 1261))::date as posting_date,
       (array['receipt','payment','journal','receipt'])[1 + g % 4] as voucher_type,
       round((1000 + (g::bigint * 7919 % 500000))::numeric, 2) as a1,
       round((500 + (g::bigint * 104729 % 200000))::numeric, 2) as a2,
       pp.id as party_id,
       (g * 31) % 60 as k1, (g * 37 + 11) % 60 as k2, (g * 41 + 23) % 60 as k3, (g * 43 + 47) % 60 as k4
  from generate_series(1, :vouchers) g
  join perf_party pp on pp.rn = g % :parties;

insert into acc_vouchers (id, tenant_id, company_id, created_by, updated_by, doc_no, voucher_type,
                          posting_date, narration, party_id, currency, exchange_rate, amount,
                          total_debit, total_credit, status, posted_at, posted_by)
select v.id, x.tenant_id, x.company_id, x.admin_id, x.admin_id,
       'PV-' || lpad(v.g::text, 8, '0'), v.voucher_type, v.posting_date,
       'Perf voucher ' || v.g, case when v.voucher_type = 'receipt' then v.party_id end,
       'BDT', 1, v.a1 + v.a2, v.a1 + v.a2, v.a1 + v.a2, 'posted', now(), x.admin_id
  from perf_v v cross join ctx x;

create temp table perf_line on commit drop as
select v.id as voucher_id, v.g, v.posting_date, v.voucher_type, l.line_no,
       a.id as account_id,
       case when l.line_no = 1 and v.voucher_type = 'receipt' then v.party_id end as party_id,
       l.debit, l.credit
  from perf_v v
  cross join lateral (values (1, v.k1, v.a1, 0::numeric), (2, v.k2, v.a2, 0::numeric),
                             (3, v.k3, 0::numeric, v.a1), (4, v.k4, 0::numeric, v.a2))
       l(line_no, k, debit, credit)
  join perf_acc_leaf a on a.rn = l.k;

insert into acc_voucher_lines (id, tenant_id, company_id, created_by, updated_by, voucher_id, line_no,
                               account_id, party_id, debit, credit)
select pg_temp.uuid7(), x.tenant_id, x.company_id, x.admin_id, x.admin_id, l.voucher_id, l.line_no, l.account_id,
       l.party_id, l.debit, l.credit
  from perf_line l cross join ctx x;

insert into acc_ledger_entries (id, tenant_id, company_id, created_by, voucher_id, line_no, doc_no,
                                voucher_type, posting_date, account_id, party_id, currency, debit,
                                credit, base_debit, base_credit, narration)
select pg_temp.uuid7(), x.tenant_id, x.company_id, x.admin_id, l.voucher_id, l.line_no,
       'PV-' || lpad(l.g::text, 8, '0'), l.voucher_type, l.posting_date, l.account_id, l.party_id,
       'BDT', l.debit, l.credit, l.debit, l.credit, 'Perf voucher ' || l.g
  from perf_line l cross join ctx x;

-- The trigger that keeps the daily totals (accounting migration 0004) is off for this load.
insert into acc_ledger_daily (tenant_id, company_id, account_id, cost_center_id, posting_date,
                              year_end, base_debit, base_credit, entries)
select x.tenant_id, x.company_id, l.account_id, null, l.posting_date, false,
       sum(l.debit), sum(l.credit), count(*)
  from perf_line l cross join ctx x
 group by 1, 2, 3, 5;

-- ------------------------------------------------------------------ users and sessions
-- perf001 … perfNNN with the administrator's roles and companies, and a session each whose
-- tokens are known to the k6 script: nexus_session=perf-session-<n>, nexus_csrf=perf-csrf-<n>.
create temp table perf_user on commit drop as
select g, pg_temp.uuid7() as id from generate_series(1, :users) g;
insert into users (id, tenant_id, created_by, updated_by, username, full_name, password_hash,
                   must_change_password)
select u.id, x.tenant_id, x.admin_id, x.admin_id, 'perf' || lpad(u.g::text, 3, '0'),
       'Perf User ' || u.g, '!perf-no-login', false
  from perf_user u cross join ctx x;
insert into user_roles (id, tenant_id, created_by, updated_by, user_id, role_id, company_id)
select pg_temp.uuid7(), r.tenant_id, x.admin_id, x.admin_id, u.id, r.role_id, r.company_id
  from perf_user u cross join ctx x join user_roles r on r.user_id = x.admin_id;
insert into user_company_access (id, tenant_id, created_by, updated_by, user_id, company_id,
                                 branch_ids, is_default)
select pg_temp.uuid7(), a.tenant_id, x.admin_id, x.admin_id, u.id, a.company_id, a.branch_ids, a.is_default
  from perf_user u cross join ctx x join user_company_access a on a.user_id = x.admin_id;
insert into sessions (id, tenant_id, user_id, token_hash, csrf_token_hash, ip, user_agent,
                      last_seen_at, expires_at, stage)
select pg_temp.uuid7(), x.tenant_id, u.id,
       encode(sha256(convert_to('perf-session-' || u.g, 'UTF8')), 'hex'),
       encode(sha256(convert_to('perf-csrf-' || u.g, 'UTF8')), 'hex'),
       '127.0.0.1', 'k6', now(), now() + interval '7 days', 'full'
  from perf_user u cross join ctx x;

commit;
reset session_replication_role;

vacuum analyze acc_ledger_entries;
vacuum analyze acc_ledger_daily;
vacuum analyze acc_voucher_lines;
vacuum analyze acc_vouchers;
vacuum analyze parties;
vacuum analyze re_units;
vacuum analyze re_projects;
vacuum analyze acc_accounts;

select 'vouchers' as k, count(*)::text as v from acc_vouchers
union all select 'ledger_rows', count(*)::text from acc_ledger_entries
union all select 'units', count(*)::text from re_units
union all select 'parties', count(*)::text from parties;
