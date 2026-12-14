// k6 load test of the runtime (P9-09, docs/10 §9.3) against the NFRs of docs/01 §7:
//   list pages < 1 s p95 with 100k rows · form save < 500 ms p95 · 300 concurrent users ·
//   synchronous reports within 5 s (slower ones belong to the async report jobs).
// Uses the users and sessions made by tools/perf/seed-perf.sql (perf001…, no login per user).
//
//   docker run --rm -i --network <project>_default -e BASE=http://proxy -e VUS=300 \
//     -v "$PWD/tools/perf/k6:/k6:ro" grafana/k6:<pinned> run /k6/load.js
import { check, fail, sleep } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://localhost:8080';
const VUS = Number(__ENV.VUS || 300);
const DURATION = __ENV.DURATION || '5m';
const API = `${BASE}/api/v1`;

export const options = {
  scenarios: {
    users: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: VUS },
        { duration: DURATION, target: VUS },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    'http_req_duration{kind:list}': ['p(95)<1000'],
    'http_req_duration{kind:get}': ['p(95)<1000'],
    'http_req_duration{kind:save}': ['p(95)<500'],
    'http_req_duration{kind:report}': ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

const userNo = (vu) => ((vu - 1) % 300) + 1;
const headers = (vu, write) => {
  const n = userNo(vu);
  const h = { Cookie: `nexus_session=perf-session-${n}; nexus_csrf=perf-csrf-${n}` };
  if (write) {
    h['X-CSRF-Token'] = `perf-csrf-${n}`;
    h['Content-Type'] = 'application/json';
  }
  return h;
};
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const q = (o) =>
  Object.entries(o)
    .map(([k, v]) => `${k}=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}`)
    .join('&');

export function setup() {
  const h = { headers: headers(1, false) };
  const get = (path) => {
    const r = http.get(`${API}${path}`, h);
    if (r.status !== 200) fail(`setup ${path}: ${r.status} ${r.body}`);
    return r.json();
  };
  const projects = get('/e/real_estate.project?pageSize=100').data.map((p) => p.id);
  const parties = get(
    `/e/core_admin.party?pageSize=100&page=${1 + Math.floor(Math.random() * 900)}`,
  ).data;
  const accounts = get('/accounting/accounts')
    .items.filter((a) => !a.isGroup)
    .map((a) => a.id);
  const units = get('/e/real_estate.unit?pageSize=100&page=37').data.map((u) => u.id);
  const vouchers = get('/e/accounting.voucher?pageSize=100&page=11').data.map((v) => v.id);
  if (!projects.length || !parties.length || !accounts.length) fail('perf data missing');
  return { projects, parties: parties.map((p) => p.id), accounts, units, vouchers };
}

const step = new Trend('step_ms', true);
function call(kind, name, res, ok = 200) {
  check(res, { [`${name} ${ok}`]: (r) => r.status === ok });
  step.add(res.timings.duration, { kind, name });
  return res;
}
const list = (vu, name, path) =>
  call(
    'list',
    name,
    http.get(`${API}${path}`, { headers: headers(vu, false), tags: { kind: 'list', name } }),
  );
const getOne = (vu, name, path) =>
  call(
    'get',
    name,
    http.get(`${API}${path}`, { headers: headers(vu, false), tags: { kind: 'get', name } }),
  );
const report = (vu, name, path) =>
  call(
    'report',
    name,
    http.get(`${API}${path}`, { headers: headers(vu, false), tags: { kind: 'report', name } }),
  );

// One user's mix: mostly lists and opening records, some saves, few reports (weights sum 100).
const actions = [
  [14, (vu) => list(vu, 'units', `/e/real_estate.unit?${q({ page: 1, pageSize: 50 })}`)],
  [
    8,
    (vu, d) =>
      list(
        vu,
        'units_by_project',
        `/e/real_estate.unit?${q({ pageSize: 50, filter: { field: 'project_id', op: 'eq', value: pick(d.projects) }, sort: 'code' })}`,
      ),
  ],
  [
    6,
    (vu) =>
      list(
        vu,
        'units_available',
        `/e/real_estate.unit?${q({ pageSize: 50, filter: { field: 'status', op: 'eq', value: 'available' }, sort: '-total_price' })}`,
      ),
  ],
  [
    4,
    (vu) =>
      list(
        vu,
        'units_deep_page',
        `/e/real_estate.unit?${q({ page: 1 + Math.floor(Math.random() * 1999), pageSize: 50 })}`,
      ),
  ],
  [
    10,
    (vu) =>
      list(vu, 'parties', `/e/core_admin.party?${q({ page: 1, pageSize: 50, sort: 'name' })}`),
  ],
  [
    8,
    (vu) =>
      list(
        vu,
        'parties_search',
        `/e/core_admin.party?${q({ pageSize: 50, q: pick(['rahim', 'hossain', 'fatema 12', '01700', 'PF-0042', 'karim islam']) })}`,
      ),
  ],
  [
    8,
    (vu) =>
      list(
        vu,
        'vouchers',
        `/e/accounting.voucher?${q({ page: 1, pageSize: 50, sort: '-posting_date' })}`,
      ),
  ],
  [
    4,
    (vu) =>
      list(
        vu,
        'vouchers_by_type',
        `/e/accounting.voucher?${q({ pageSize: 50, filter: { field: 'voucher_type', op: 'eq', value: 'payment' }, sort: '-posting_date' })}`,
      ),
  ],
  [
    2,
    (vu) =>
      list(
        vu,
        'vouchers_search',
        `/e/accounting.voucher?${q({ pageSize: 50, q: pick(['PV-0012', 'PV-02000', 'Perf voucher 777']) })}`,
      ),
  ],
  [
    4,
    (vu) =>
      list(
        vu,
        'lookup_party',
        `/e/core_admin.party/lookup?${q({ q: pick(['nus', 'sadia', 'PF-01', 'roy']) })}`,
      ),
  ],
  [8, (vu, d) => getOne(vu, 'unit', `/e/real_estate.unit/${pick(d.units)}`)],
  [5, (vu, d) => getOne(vu, 'voucher', `/e/accounting.voucher/${pick(d.vouchers)}`)],
  [5, (vu, d) => getOne(vu, 'party', `/e/core_admin.party/${pick(d.parties)}`)],
  [
    5,
    (vu) => {
      const code = `PK-${vu}-${__ITER}-${Math.floor(Math.random() * 1e6)}`;
      const body = JSON.stringify({
        code,
        name: `Load Test ${code}`,
        party_type: 'customer',
        phone: '01800000000',
      });
      call(
        'save',
        'party_create',
        http.post(`${API}/e/core_admin.party`, body, {
          headers: headers(vu, true),
          tags: { kind: 'save', name: 'party_create' },
        }),
        201,
      );
    },
  ],
  [
    4,
    (vu, d) => {
      const id = pick(d.parties);
      const cur = http.get(`${API}/e/core_admin.party/${id}`, {
        headers: headers(vu, false),
        tags: { kind: 'get', name: 'party' },
      });
      if (cur.status !== 200) return;
      const body = JSON.stringify({
        version: cur.json().data.version,
        phone: `0190${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`,
      });
      const r = http.patch(`${API}/e/core_admin.party/${id}`, body, {
        headers: headers(vu, true),
        tags: { kind: 'save', name: 'party_update' },
      });
      // Two users saving the same record: the second gets 409 (optimistic lock) — expected.
      check(r, { 'party_update 200/409': (x) => x.status === 200 || x.status === 409 });
      step.add(r.timings.duration, { kind: 'save', name: 'party_update' });
    },
  ],
  [
    1,
    (vu) =>
      report(
        vu,
        'trial_balance',
        `/accounting/reports/trial_balance?${q({ from: '2026-07-01', to: '2026-12-12' })}`,
      ),
  ],
  [
    2,
    (vu, d) =>
      report(
        vu,
        'general_ledger',
        `/accounting/reports/general_ledger?${q({ from: '2026-11-01', to: '2026-11-30', accountId: pick(d.accounts) })}`,
      ),
  ],
  [
    2,
    (vu, d) =>
      report(
        vu,
        'party_ledger',
        `/accounting/reports/party_ledger?${q({ from: '2023-07-01', to: '2026-12-12', partyId: pick(d.parties) })}`,
      ),
  ],
];
const total = actions.reduce((s, [w]) => s + w, 0);

// Per-step lines in the summary (k6 prints a sub-metric only when a threshold names it).
for (const name of [
  'units',
  'units_by_project',
  'units_available',
  'units_deep_page',
  'parties',
  'parties_search',
  'vouchers',
  'vouchers_by_type',
  'vouchers_search',
  'lookup_party',
  'unit',
  'voucher',
  'party',
  'party_create',
  'party_update',
  'trial_balance',
  'general_ledger',
  'party_ledger',
]) {
  options.thresholds[`step_ms{name:${name}}`] = ['max>=0'];
}

export default function (data) {
  let r = Math.random() * total;
  for (const [w, fn] of actions) {
    if ((r -= w) < 0) {
      fn(__VU, data);
      break;
    }
  }
  sleep(1 + Math.random() * 3); // think time: 300 users ≈ 120 requests/s
}
