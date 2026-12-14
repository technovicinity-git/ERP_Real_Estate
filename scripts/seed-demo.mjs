// Demo data for a LOCAL development instance (never production): roles and users per persona,
// HR (departments, designations, employees), parties, accounting setup and bank accounts, three
// real-estate projects with priced units, payment plans, bookings, sales, money receipts (cash,
// transfer, cheques — one pending, one bounced), a transfer, a handover and a cancellation
// waiting for approval, CRM leads, an agent commission rule with two agent bookings, and
// construction progress (milestone triggers), a project budget and a contractor bill. Everything
// goes through the running erp-api, so the same validation, numbering, accounting and audit rules
// apply as for real users.
//
//   SEED_DEMO_ADMIN_PASSWORD='…' SEED_DEMO_PASSWORD='…' pnpm seed:demo
//
// Env: SEED_DEMO_API (default http://localhost:4000/api/v1), SEED_DEMO_ADMIN (default
// admin@demo.local), SEED_DEMO_ADMIN_PASSWORD (required), SEED_DEMO_PASSWORD (required: the
// password every demo user gets). Safe to re-run: records that exist (same code/username) are
// kept; bookings are only made for units still available.
/* eslint-disable no-console */

const API = process.env.SEED_DEMO_API ?? 'http://localhost:4000/api/v1';
const ADMIN = process.env.SEED_DEMO_ADMIN ?? 'admin@demo.local';
const ADMIN_PASSWORD = process.env.SEED_DEMO_ADMIN_PASSWORD;
const PASSWORD = process.env.SEED_DEMO_PASSWORD;
if (!ADMIN_PASSWORD || !PASSWORD) {
  console.error('Set SEED_DEMO_ADMIN_PASSWORD and SEED_DEMO_PASSWORD (see the script header).');
  process.exit(1);
}
const TEMP_PASSWORD = 'Seed-Temp-Pass-01!';

// ---------------------------------------------------------------- HTTP client (cookie + CSRF)

class Client {
  constructor(name) {
    this.name = name;
    this.cookies = new Map();
  }
  remember(res) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
  }
  async call(method, path, body, headers = {}) {
    if (method !== 'GET' && !this.cookies.has('nexus_csrf')) await this.call('GET', '/auth/csrf');
    const res = await fetch(API + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        ...(this.cookies.has('nexus_csrf')
          ? { 'X-CSRF-Token': this.cookies.get('nexus_csrf') }
          : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.remember(res);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data };
  }
  /** Fails loudly unless the status is one of `ok`. */
  async must(method, path, body, ok = [200, 201], headers) {
    const r = await this.call(method, path, body, headers);
    if (!ok.includes(r.status))
      throw new Error(`${this.name}: ${method} ${path} → ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }
  get(p) {
    return this.must('GET', p);
  }
  post(p, b = {}, ok, h) {
    return this.must('POST', p, b, ok, h);
  }
  patch(p, b = {}) {
    return this.must('PATCH', p, b);
  }
  put(p, b = {}) {
    return this.must('PUT', p, b);
  }
  async login(username, password) {
    for (;;) {
      const r = await this.call('POST', '/auth/login', { username, password });
      if (r.status === 429) {
        console.log('  (login rate limit — waiting 30 s)');
        await new Promise((s) => setTimeout(s, 30_000));
        continue;
      }
      return r;
    }
  }
}

const step = (title) => console.log(`\n▸ ${title}`);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
const TODAY = today();
const day = (n, from = TODAY) => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const addMonths = (date, months) => {
  const [y, m, d] = date.split('-').map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = idx - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};
/** Money as paisa (BigInt) — never floats. */
const paisa = (v) => {
  const [i, f = ''] = String(v).split('.');
  return BigInt(i) * 100n + BigInt((f + '00').slice(0, 2));
};
const taka = (p) => `${p / 100n}.${String(p % 100n).padStart(2, '0')}`;

// ---------------------------------------------------------------- the data

const ROLES = [
  {
    key: 'management',
    name: { en: 'Management', bn: 'ব্যবস্থাপনা' },
    description:
      'Sees everything; approves discounts, waivers, cancellations, transfers and handovers.',
    grants: [
      'menu.home.dashboard',
      'menu.home.approvals',
      ...'projects,units,price_lists,holds,land,landowners,bookings,payment_plans,sales,collections,cancellations,commission_rules,commissions,construction,leases'
        .split(',')
        .map((m) => `menu.re.${m}`),
      'menu.crm.leads',
      'menu.acc.reports',
      'menu.acc.ledger',
      'menu.acc.vouchers',
      'menu.hr.employees',
      're.project.read',
      're.unit.read',
      're.land.read',
      're.landowner.read',
      're.price_list.read',
      're.payment_plan.read',
      're.booking.read',
      're.booking.approve',
      're.sale.read',
      're.sale.transfer',
      're.collection.read',
      're.schedule.waive',
      're.cancellation.read',
      're.cancellation.approve',
      're.handover.read',
      're.handover.approve',
      're.registration.read',
      're.report.read',
      're.report.export',
      're.commission.read',
      're.construction.read',
      're.lease.read',
      'dashboard.re.management',
      ...'unit_availability,booking_register,sales_register,collection_register,collection_by_month,collection_by_mode,dues_aging,collection_forecast,customer_statement,project_sales_collection,cancellation_register,commission_payable,landowner_allocation,budget_vs_actual,registration_handover,cheque_register,rent_roll,rent_arrears'
        .split(',')
        .map((r) => `report.re.${r}`),
      'crm.lead.read',
      'acc.report.read',
      'acc.voucher.read',
      'acc.voucher.approve',
      'acc.account.read',
      'hr.employee.read',
      'core.party.read',
      'rpt.report.read',
    ],
  },
  {
    key: 'sales_manager',
    name: { en: 'Sales manager', bn: 'বিক্রয় ব্যবস্থাপক' },
    description: 'Runs the sales team: bookings, sales, reschedules, transfers and cancellations.',
    grants: [
      'menu.home.dashboard',
      'menu.home.approvals',
      ...'projects,units,price_lists,holds,bookings,payment_plans,sales,collections,cancellations,commission_rules,commissions'
        .split(',')
        .map((m) => `menu.re.${m}`),
      'menu.crm.leads',
      'menu.crm.sources',
      're.project.read',
      're.unit.read',
      're.unit.block',
      're.price_list.read',
      're.payment_plan.read',
      're.hold.create',
      're.hold.release',
      're.booking.read',
      're.booking.create',
      're.booking.approve',
      're.booking.cancel',
      're.sale.read',
      're.sale.write',
      're.schedule.reschedule',
      're.collection.read',
      're.waiver.read',
      're.waiver.create',
      're.transfer.read',
      're.transfer.create',
      're.cancellation.read',
      're.cancellation.create',
      'wf.booking.confirm',
      'wf.booking.convert',
      'wf.booking.cancel',
      'wf.waiver.apply',
      'wf.transfer.approve',
      'wf.cancellation.approve',
      'crm.lead.read',
      'crm.lead.create',
      'crm.lead.update',
      'crm.lead.convert',
      'crm.source.read',
      'core.party.read',
      'core.party.create',
      're.report.read',
      're.sale.remind',
      'print.allotment_letter',
      'print.sale_agreement',
      'print.customer_statement',
      'print.handover_letter',
    ],
  },
  {
    key: 'sales_executive',
    name: { en: 'Sales executive', bn: 'বিক্রয় নির্বাহী' },
    description: 'Holds units, makes bookings and follows up leads.',
    grants: [
      'menu.home.dashboard',
      'menu.re.units',
      'menu.re.bookings',
      'menu.re.sales',
      'menu.crm.leads',
      're.project.read',
      're.unit.read',
      're.hold.create',
      're.hold.release',
      're.booking.read',
      're.booking.create',
      're.sale.read',
      're.payment_plan.read',
      'wf.booking.confirm',
      'crm.lead.read',
      'crm.lead.create',
      'crm.lead.update',
      'crm.lead.convert',
      'core.party.read',
      'core.party.create',
    ],
  },
  {
    key: 'collection_officer',
    name: { en: 'Collection officer', bn: 'আদায় কর্মকর্তা' },
    description: 'Takes payments at the counter and prints money receipts.',
    grants: [
      'menu.home.dashboard',
      'menu.re.sales',
      'menu.re.collections',
      're.project.read',
      're.unit.read',
      're.booking.read',
      're.sale.read',
      're.collection.read',
      're.collection.create',
      're.collection.print',
      'print.money_receipt',
      're.sale.remind',
      'print.customer_statement',
      'core.party.read',
    ],
  },
  {
    key: 'accountant',
    name: { en: 'Accountant', bn: 'হিসাবরক্ষক' },
    description: 'Books, cheques, bank reconciliation, receipts and refunds.',
    grants: [
      'menu.home.dashboard',
      'menu.home.approvals',
      ...'reports,vouchers,ledger,accounts,periods,mappings,banks,cheque_books,cheques,reconciliation'
        .split(',')
        .map((m) => `menu.acc.${m}`),
      'menu.re.collections',
      'menu.re.cancellations',
      'menu.re.commissions',
      'menu.re.construction',
      'menu.re.leases',
      're.lease.read',
      're.lease.create',
      're.lease.update',
      're.lease.collect',
      're.lease.cancel',
      're.report.read',
      'report.re.rent_roll',
      'report.re.rent_arrears',
      'report.re.collection_register',
      'report.re.cheque_register',
      're.commission.read',
      're.commission.approve',
      're.construction.read',
      're.construction.update',
      'acc.account.read',
      'acc.voucher.read',
      'acc.voucher.create',
      'acc.voucher.update',
      'acc.voucher.post',
      'acc.voucher.print',
      'acc.bank.read',
      'acc.bank.reconcile',
      'acc.cheque.read',
      'acc.cheque.clear',
      'acc.cheque.bounce',
      'acc.cheque.cancel',
      'acc.report.read',
      'acc.report.export',
      'acc.period.read',
      'wf.voucher.submit',
      'wf.voucher.post',
      're.sale.read',
      're.booking.read',
      're.project.read',
      're.collection.read',
      're.collection.cancel',
      're.cancellation.read',
      're.cancellation.refund',
      'core.party.read',
      'core.cost_center.read',
    ],
  },
  {
    key: 'crm_executive',
    name: { en: 'CRM executive', bn: 'সিআরএম নির্বাহী' },
    description: 'Handles enquiries: leads, sources, follow-ups and site visits.',
    grants: [
      'menu.home.dashboard',
      'menu.crm.leads',
      'menu.crm.sources',
      'menu.crm.lost_reasons',
      'crm.lead.read',
      'crm.lead.create',
      'crm.lead.update',
      'crm.lead.export',
      'crm.source.read',
      'crm.source.create',
      'crm.source.update',
      're.project.read',
      'core.party.read',
    ],
  },
  {
    key: 'hr_manager',
    name: { en: 'HR manager', bn: 'মানবসম্পদ ব্যবস্থাপক' },
    description: 'Employees, departments, designations and attendance.',
    grants: [
      'menu.home.dashboard',
      'menu.hr.employees',
      'menu.hr.departments',
      'menu.hr.attendance',
      ...['department', 'designation', 'employee', 'attendance'].flatMap((e) =>
        ['read', 'create', 'update', 'export'].map((a) => `hr.${e}.${a}`),
      ),
    ],
  },
  {
    key: 'project_engineer',
    name: { en: 'Project engineer', bn: 'প্রকল্প প্রকৌশলী' },
    description: 'Projects, buildings, registration and handover of units.',
    grants: [
      'menu.home.dashboard',
      'menu.re.projects',
      'menu.re.units',
      'menu.re.sales',
      'menu.re.land',
      'menu.re.construction',
      're.construction.read',
      're.construction.create',
      're.project.read',
      're.project.update',
      're.unit.read',
      're.land.read',
      're.sale.read',
      're.registration.read',
      're.registration.create',
      're.registration.update',
      're.handover.read',
      're.handover.create',
      're.handover.update',
      'wf.handover.complete',
      're.schedule.edit',
    ],
  },
];

const USERS = [
  ['director', 'Mahmudul Hasan', 'management', '01711-100001'],
  ['sales.manager', 'Farhana Rahman', 'sales_manager', '01711-100002'],
  ['rahim.sales', 'Rahim Uddin', 'sales_executive', '01711-100003'],
  ['nusrat.sales', 'Nusrat Jahan', 'sales_executive', '01711-100004'],
  ['cashier', 'Kamal Hossain', 'collection_officer', '01711-100005'],
  ['accountant', 'Shirin Akter', 'accountant', '01711-100006'],
  ['crm', 'Tanvir Ahmed', 'crm_executive', '01711-100007'],
  ['hr.manager', 'Sabina Yasmin', 'hr_manager', '01711-100008'],
  ['engineer', 'Arif Chowdhury', 'project_engineer', '01711-100009'],
];

const DEPARTMENTS = [
  ['MGT', 'Management'],
  ['SAL', 'Sales & Marketing'],
  ['ACC', 'Accounts & Finance'],
  ['ENG', 'Engineering & Construction'],
  ['CRM', 'Customer Relations'],
  ['ADM', 'Administration & HR'],
];
const DESIGNATIONS = [
  ['MD', 'Managing Director'],
  ['GM', 'General Manager'],
  ['SM', 'Sales Manager'],
  ['SE', 'Sales Executive'],
  ['ACCT', 'Accountant'],
  ['CASH', 'Cashier'],
  ['PM', 'Project Manager'],
  ['SITE', 'Site Engineer'],
  ['CRME', 'CRM Executive'],
  ['HRO', 'HR Officer'],
  ['SUP', 'Site Supervisor'],
  ['OA', 'Office Assistant'],
  ['DRV', 'Driver'],
];
// code, name, name_bn, dept, designation, type, joined, phone, gross
const EMPLOYEES = [
  [
    'EMP-001',
    'Mahmudul Hasan',
    'মাহমুদুল হাসান',
    'MGT',
    'MD',
    'permanent',
    '2015-01-01',
    '01711-100001',
    '450000',
  ],
  [
    'EMP-002',
    'Golam Mostafa',
    'গোলাম মোস্তফা',
    'MGT',
    'GM',
    'permanent',
    '2016-03-15',
    '01711-100010',
    '250000',
  ],
  [
    'EMP-003',
    'Farhana Rahman',
    'ফারহানা রহমান',
    'SAL',
    'SM',
    'permanent',
    '2018-07-01',
    '01711-100002',
    '150000',
  ],
  [
    'EMP-004',
    'Rahim Uddin',
    'রহিম উদ্দিন',
    'SAL',
    'SE',
    'permanent',
    '2020-02-01',
    '01711-100003',
    '60000',
  ],
  [
    'EMP-005',
    'Nusrat Jahan',
    'নুসরাত জাহান',
    'SAL',
    'SE',
    'permanent',
    '2021-05-10',
    '01711-100004',
    '55000',
  ],
  [
    'EMP-006',
    'Sohel Rana',
    'সোহেল রানা',
    'SAL',
    'SE',
    'probation',
    '2026-09-01',
    '01711-100011',
    '40000',
  ],
  [
    'EMP-007',
    'Kamal Hossain',
    'কামাল হোসেন',
    'ACC',
    'CASH',
    'permanent',
    '2019-01-15',
    '01711-100005',
    '45000',
  ],
  [
    'EMP-008',
    'Shirin Akter',
    'শিরিন আক্তার',
    'ACC',
    'ACCT',
    'permanent',
    '2017-08-01',
    '01711-100006',
    '90000',
  ],
  [
    'EMP-009',
    'Arif Chowdhury',
    'আরিফ চৌধুরী',
    'ENG',
    'PM',
    'permanent',
    '2016-11-01',
    '01711-100009',
    '160000',
  ],
  [
    'EMP-010',
    'Imran Kabir',
    'ইমরান কবির',
    'ENG',
    'SITE',
    'permanent',
    '2022-01-10',
    '01711-100012',
    '70000',
  ],
  [
    'EMP-011',
    'Jamal Mia',
    'জামাল মিয়া',
    'ENG',
    'SUP',
    'contract',
    '2024-04-01',
    '01711-100013',
    '35000',
  ],
  [
    'EMP-012',
    'Tanvir Ahmed',
    'তানভীর আহমেদ',
    'CRM',
    'CRME',
    'permanent',
    '2023-03-01',
    '01711-100007',
    '45000',
  ],
  [
    'EMP-013',
    'Sabina Yasmin',
    'সাবিনা ইয়াসমিন',
    'ADM',
    'HRO',
    'permanent',
    '2018-10-01',
    '01711-100008',
    '75000',
  ],
  [
    'EMP-014',
    'Abul Kalam',
    'আবুল কালাম',
    'ADM',
    'OA',
    'permanent',
    '2015-06-01',
    '01711-100014',
    '22000',
  ],
  [
    'EMP-015',
    'Shafiqul Islam',
    'শফিকুল ইসলাম',
    'ADM',
    'DRV',
    'permanent',
    '2019-09-01',
    '01711-100015',
    '25000',
  ],
  [
    'EMP-016',
    'Moriom Begum',
    'মরিয়ম বেগম',
    'CRM',
    'CRME',
    'daily',
    '2026-11-01',
    '01711-100016',
    '18000',
  ],
];
// code, name, type, phone
const PARTIES = [
  ['SUP-001', 'Rupali Steel Mills Ltd.', 'supplier', '01811-200001'],
  ['SUP-002', 'Bashundhara Cement Co.', 'supplier', '01811-200002'],
  ['SUP-003', 'Meghna Bricks & Sand', 'supplier', '01811-200003'],
  ['CON-001', 'Karim Construction', 'contractor', '01811-200004'],
  ['CON-002', 'Dhaka Electrical Works', 'contractor', '01811-200005'],
  ['LO-001', 'Alhaj Nurul Amin (landowner)', 'landowner', '01811-200006'],
  ['LO-002', 'Begum Rokeya Bari (landowner)', 'landowner', '01811-200007'],
  ['AG-001', 'Prime Property Agents', 'agent', '01811-200008'],
  ['STF-003', 'Farhana Rahman', 'employee', '01711-100002'],
  ['STF-004', 'Rahim Uddin', 'employee', '01711-100003'],
  ['STF-005', 'Nusrat Jahan', 'employee', '01711-100004'],
];

const PROJECTS = [
  {
    code: 'LVR',
    name: 'Lake View Residence',
    name_bn: 'লেক ভিউ রেসিডেন্স',
    project_type: 'apartment',
    status: 'under_construction',
    division: 'Dhaka',
    district: 'Dhaka',
    upazila: 'Gulshan',
    mouza: 'Bhatara',
    address: 'Plot 12, Road 71, Gulshan-2, Dhaka 1212',
    land_area_katha: '20',
    storeys: 11,
    basements: 2,
    launch_date: '2025-01-15',
    expected_handover_date: '2028-06-30',
    milestones: [
      {
        key: 'piling',
        name: 'Piling done',
        expected_on: '2025-06-30',
        work_package: 'piling',
        trigger_percent: '100',
      },
      {
        key: 'roof_casting',
        name: 'Roof casting',
        expected_on: '2027-03-31',
        work_package: 'roof_casting',
        trigger_percent: '100',
      },
      { key: 'handover', name: 'Handover', expected_on: '2028-06-30' },
    ],
    buildings: [
      {
        code: 'A',
        name: 'Tower A',
        floors: 11,
        positions: ['A', 'B', 'C', 'D'],
        size: '1450',
        beds: 3,
        from: 1,
        to: 10,
      },
      {
        code: 'B',
        name: 'Tower B',
        floors: 9,
        positions: ['A', 'B'],
        size: '1850',
        beds: 4,
        from: 1,
        to: 8,
      },
    ],
    rate: '9500',
    upperRate: { from: 6, rate: '10200' },
    facing: { A: 'south', B: 'north', C: 'east', D: 'west' },
  },
  {
    code: 'GVH',
    name: 'Green Valley Heights',
    name_bn: 'গ্রিন ভ্যালি হাইটস',
    project_type: 'apartment',
    status: 'launched',
    division: 'Dhaka',
    district: 'Dhaka',
    upazila: 'Vatara',
    mouza: 'Joar Sahara',
    address: 'Block D, Bashundhara R/A, Dhaka 1229',
    land_area_katha: '15',
    storeys: 12,
    basements: 1,
    launch_date: '2026-02-01',
    expected_handover_date: '2029-12-31',
    milestones: [
      {
        key: 'foundation',
        name: 'Foundation',
        expected_on: '2026-12-31',
        work_package: 'foundation',
        trigger_percent: '100',
      },
      { key: 'handover', name: 'Handover', expected_on: '2029-12-31' },
    ],
    buildings: [
      {
        code: 'A',
        name: 'Tower A',
        floors: 12,
        positions: ['A', 'B', 'C'],
        size: '1250',
        beds: 3,
        from: 1,
        to: 12,
      },
      {
        code: 'B',
        name: 'Tower B',
        floors: 12,
        positions: ['A', 'B', 'C'],
        size: '1050',
        beds: 2,
        from: 1,
        to: 12,
      },
    ],
    rate: '7800',
    upperRate: { from: 8, rate: '8200' },
    facing: { A: 'south', B: 'east', C: 'north' },
  },
  {
    code: 'SCP',
    name: 'Sunrise City Plots',
    name_bn: 'সানরাইজ সিটি প্লট',
    project_type: 'plot',
    status: 'launched',
    division: 'Dhaka',
    district: 'Gazipur',
    upazila: 'Kaliganj',
    mouza: 'Purbachal',
    address: 'Sector 7, Purbachal, Gazipur',
    land_area_katha: '120',
    storeys: 1,
    basements: 0,
    launch_date: '2026-06-01',
    expected_handover_date: '2027-12-31',
    milestones: [{ key: 'handover', name: 'Plot handover', expected_on: '2027-12-31' }],
    buildings: [
      {
        code: 'P',
        name: 'Block P',
        floors: 4,
        positions: ['1', '2', '3', '4', '5', '6'],
        size: '2160',
        beds: 0,
        from: 1,
        to: 4,
        type: 'plot',
      },
    ],
    rate: '3500',
    upperRate: null,
    facing: { 1: 'south', 2: 'south', 3: 'east', 4: 'east', 5: 'north', 6: 'north' },
  },
];

// customer, phone, nid
const CUSTOMERS = {
  karim: ['Abdul Karim', '01911-300001', '1985123456789'],
  shahnaz: ['Shahnaz Parvin', '01911-300002', '1987234567890'],
  mizan: ['Mizanur Rahman', '01911-300003', '1979345678901'],
  tahmina: ['Tahmina Akter', '01911-300004', '1990456789012'],
  rafiq: ['Rafiqul Islam', '01911-300005', '1975567890123'],
  nasreen: ['Nasreen Sultana', '01911-300006', '1982678901234'],
  habib: ['Habibur Rahman', '01911-300007', '1970789012345'],
  sharmin: ['Sharmin Akhter', '01911-300008', '1988890123456'],
  jahangir: ['Jahangir Alam', '01911-300009', '1983901234567'],
  ferdousi: ['Ferdousi Begum', '01911-300010', '1986012345678'],
  kamrul: ['Kamrul Hasan', '01911-300011', '1991123456780'],
};

// ---------------------------------------------------------------- helpers

async function list(c, entity) {
  const r = await c.get(`/e/${entity}?pageSize=200`);
  return r.data;
}
async function ensure(c, entity, match, body) {
  const found = (await list(c, entity)).find(match);
  if (found) return found;
  return (await c.post(`/e/${entity}`, body)).data;
}
const idem = () => crypto.randomUUID();

async function approveFor(c, recordId) {
  const inbox = await c.get('/approvals');
  const req = inbox.items.find((r) => r.recordId === recordId);
  if (!req) throw new Error(`No approval waiting for ${recordId}`);
  await c.post(`/approvals/${req.id}/approve`, {});
}

/** A schedule ending in the past, so some dues are paid and some overdue. */
function pastSchedule(amount, startDaysAgo, installments = 12) {
  const total = paisa(amount);
  const round = (p) => (p / 10000n) * 10000n; // nearest 100 taka, down
  const bm = round((total * 10n) / 100n);
  const dp = round((total * 20n) / 100n);
  const ms = round((total * 10n) / 100n);
  const inst = round((total - bm - dp - ms) / BigInt(installments));
  const last = total - bm - dp - ms - inst * BigInt(installments - 1);
  const start = day(-startDaysAgo);
  const rows = [
    { dueType: 'booking_money', dueDate: start, amount: taka(bm) },
    { dueType: 'down_payment', dueDate: day(30, start), amount: taka(dp) },
  ];
  for (let i = 0; i < installments; i++)
    rows.push({
      dueType: 'installment',
      dueDate: addMonths(day(60, start), i),
      amount: taka(i === installments - 1 ? last : inst),
    });
  rows.push({ dueType: 'milestone', dueDate: null, milestoneKey: 'handover', amount: taka(ms) });
  return rows;
}

// ---------------------------------------------------------------- run

const admin = new Client('admin');
step(`Signing in as ${ADMIN} at ${API}`);
const l = await admin.login(ADMIN, ADMIN_PASSWORD);
if (l.status !== 200) throw new Error(`Admin login failed: ${l.status} ${JSON.stringify(l.data)}`);
const me = await admin.get('/auth/me');
const companyId = me.defaultCompanyId;
console.log(`  company ${me.companies.find((c) => c.id === companyId)?.name}`);

step('Accounting: chart of accounts, fiscal year, mappings, voucher number series');
const setup = await admin.post('/accounting/setup', {}, [200]);
console.log(`  accounts created: ${setup.accountsCreated}`);
const accounts = (await admin.get('/accounting/accounts')).items;
const acc = (code) => accounts.find((a) => a.code === code)?.id;

step(
  'Number series for bookings, sales, money receipts, leases, rent invoices, land unit sales and member deposits',
);
const series = (await admin.get('/admin/number-series')).items;
for (const [key, docType, name] of [
  ['bk', 're.booking', 'Bookings'],
  ['sa', 're.sale', 'Sale agreements'],
  ['mr', 're.money_receipt', 'Money receipts'],
  ['ls', 're.lease', 'Leases'],
  ['ri', 're.rent_invoice', 'Rent invoices'],
  ['lus', 'gh.unit_sale', 'Land unit sales'],
  ['lr', 'gh.unit_sale_receipt', 'Land unit money receipts'],
  ['dp', 'gh.deposit', 'Member deposits (joint accounts)'],
  ['rp', 'gh.replacement', 'Member replacements'],
  ['ld', 'gh.lottery', 'Lottery draws'],
]) {
  if (series.some((s) => s.docType === docType)) continue;
  await admin.post('/admin/number-series', {
    key,
    name,
    docType,
    format: '{PREFIX}-{FY}-{#####}',
    resetPolicy: 'fiscal_yearly',
  });
  console.log(`  ${docType}`);
}

step('Bank accounts and a cheque book');
const banks = [];
for (const [bank, branch, no, code] of [
  ['Dutch-Bangla Bank', 'Gulshan', '101.110.45678', '1111'],
  ['BRAC Bank', 'Banani', '1501.2020.98765', '1112'],
]) {
  if (!acc(code)) continue;
  banks.push(
    await ensure(admin, 'accounting.bank_account', (b) => b.account_no === no, {
      bank_name: bank,
      branch_name: branch,
      account_no: no,
      account_id: acc(code),
    }),
  );
}
if (banks[0])
  await ensure(admin, 'accounting.cheque_book', (b) => b.bank_account_id === banks[0].id, {
    bank_account_id: banks[0].id,
    prefix: 'DBL',
    first_no: 4501001,
    last_no: 4501100,
  });

step('Settings: late fees, cancellation, transfer fee');
// Like every record here, a value the client already set (a re-run, or changed by hand) is kept:
// only settings never set get the demo value (a set one has a lock version and would need it).
const current = new Map(
  (await admin.get('/admin/settings')).modules.flatMap((m) => m.settings.map((s) => [s.key, s])),
);
let kept = 0;
for (const [key, value] of [
  ['real_estate.late_fee_method', 'percent_per_month'],
  ['real_estate.late_fee_rate', '2'],
  ['real_estate.late_fee_grace_days', 7],
  ['real_estate.late_fee_cap_percent', '10'],
  ['real_estate.cheque_bounce_charge', '500'],
  ['real_estate.forfeiture_percent', '10'],
  ['real_estate.cancellation_admin_fee', '10000'],
  ['real_estate.transfer_fee', '25000'],
]) {
  if (current.get(key)?.version != null) {
    kept += 1;
    continue;
  }
  const r = await admin.call('PUT', `/admin/settings/${key}`, { value });
  if (r.status !== 200) console.log(`  ! ${key}: ${r.status} ${JSON.stringify(r.data)}`);
}
if (kept) console.log(`  ${kept} already set: kept`);

step('Roles');
const roles = (await admin.get('/admin/roles')).items;
const roleId = {};
for (const r of ROLES) {
  let role = roles.find((x) => x.key === r.key);
  if (!role) {
    const out = await admin.post('/admin/roles', {
      key: r.key,
      name: r.name,
      description: r.description,
    });
    role = { id: out.id };
  }
  roleId[r.key] = role.id;
  await admin.put(`/admin/roles/${role.id}/permissions`, {
    grants: [...new Set(r.grants)].map((key) => ({ key, scope: 'company' })),
  });
  console.log(`  ${r.key} (${new Set(r.grants).size} permissions)`);
}

step('Users (password set through the normal change-password flow)');
const existingUsers = (await admin.get('/admin/users?pageSize=200')).data;
const sessions = {};
for (const [username, fullName, role, phone] of USERS) {
  let user = existingUsers.find((u) => u.username === username);
  const fresh = !user;
  if (!user) {
    const out = await admin.post('/admin/users', {
      username,
      fullName,
      email: `${username}@demo.local`,
      phone,
      password: TEMP_PASSWORD,
      companyIds: [companyId],
      defaultCompanyId: companyId,
      locale: 'en',
    });
    user = { id: out.id };
    await admin.post(`/admin/users/${user.id}/roles`, { roleId: roleId[role], companyId: null });
  }
  const c = new Client(username);
  if (fresh) {
    const r = await c.login(username, TEMP_PASSWORD);
    if (r.status !== 200)
      throw new Error(`${username} login: ${r.status} ${JSON.stringify(r.data)}`);
    await c.post(
      '/auth/password/change',
      { currentPassword: TEMP_PASSWORD, newPassword: PASSWORD },
      [200, 204],
    );
    // A password change ends the session: sign in again with the new password.
    const again = await c.login(username, PASSWORD);
    if (again.status !== 200)
      throw new Error(`${username} login: ${again.status} ${JSON.stringify(again.data)}`);
  } else {
    const r = await c.login(username, PASSWORD);
    if (r.status !== 200)
      throw new Error(`${username} login: ${r.status} ${JSON.stringify(r.data)}`);
  }
  sessions[username] = c;
  console.log(`  ${username} — ${fullName} (${role})`);
}

step('HR: departments, designations, employees');
const hr = sessions['hr.manager'];
const deptId = {};
for (const [code, name] of DEPARTMENTS)
  deptId[code] = (
    await ensure(hr, 'hr_payroll.department', (d) => d.code === code, { code, name })
  ).id;
const desigId = {};
for (const [code, name] of DESIGNATIONS)
  desigId[code] = (
    await ensure(hr, 'hr_payroll.designation', (d) => d.code === code, { code, name })
  ).id;
for (const [code, name, nameBn, dept, desig, type, joined, phone, gross] of EMPLOYEES)
  await ensure(hr, 'hr_payroll.employee', (e) => e.code === code, {
    code,
    full_name: name,
    full_name_bn: nameBn,
    department_id: deptId[dept],
    designation_id: desigId[desig],
    employment_type: type,
    joining_date: joined,
    phone,
    status: 'active',
    gross_salary: gross,
    pf_member: type === 'permanent',
  });
console.log(
  `  ${DEPARTMENTS.length} departments, ${DESIGNATIONS.length} designations, ${EMPLOYEES.length} employees`,
);

step('Parties: suppliers, contractors, landowners, agent, sales staff');
const partyId = {};
for (const [code, name, type, phone] of PARTIES)
  partyId[code] = (
    await ensure(admin, 'core_admin.party', (p) => p.code === code, {
      code,
      name,
      party_type: type,
      phone,
      active: true,
    })
  ).id;

step('Projects, buildings, units, land, price lists');
const projects = (await admin.get('/real-estate/projects')).items;
const proj = {};
for (const p of PROJECTS) {
  let project = projects.find((x) => x.code === p.code);
  if (!project) {
    const { buildings, rate, upperRate, facing, milestones, ...fields } = p;
    project = (await admin.post('/e/real_estate.project', { ...fields, milestones })).data;
    for (const [i, b] of buildings.entries()) {
      const building = (
        await admin.post('/e/real_estate.building', {
          project_id: project.id,
          code: b.code,
          name: b.name,
          floors_count: b.floors,
          sort_order: i,
        })
      ).data;
      await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
        positions: b.positions,
        fromLevel: b.from,
        toLevel: b.to,
        unitType: b.type ?? 'flat',
        sizeSft: b.size,
        ...(b.beds ? { bedrooms: b.beds } : {}),
        facingByPosition: Object.fromEntries(b.positions.map((x) => [x, facing[x]])),
      });
    }
    const list = (
      await admin.post('/e/real_estate.price_list', {
        project_id: project.id,
        name: 'Launch price 2026',
        effective_from: '2025-01-01',
        active: true,
        rates: [
          { rate_per_sft: rate },
          ...(upperRate ? [{ floor_from: upperRate.from, rate_per_sft: upperRate.rate }] : []),
        ],
        rules: [
          {
            rule_type: 'facing',
            label: 'South facing',
            facing: 'south',
            basis: 'fixed',
            value: '150000',
          },
          ...(p.project_type === 'apartment'
            ? [
                {
                  rule_type: 'floor',
                  label: 'Upper floor view',
                  floor_from: 9,
                  basis: 'per_sft',
                  value: '300',
                },
              ]
            : []),
        ],
      })
    ).data;
    await admin.post(`/real-estate/price-lists/${list.id}/apply`, {});
    console.log(`  ${p.code} ${p.name}`);
  }
  proj[p.code] = project.id ?? project.id;
}
const lvrLand = await list(admin, 'real_estate.land_parcel');
if (!lvrLand.length) {
  for (const [dag, area, seller, price] of [
    ['1245', '33.00', 'LO-001', '120000000'],
    ['1246', '18.50', 'LO-002', '68000000'],
  ])
    await admin.post('/e/real_estate.land_parcel', {
      project_id: proj.LVR,
      mouza: 'Bhatara',
      jl_no: '37',
      khatian_rs: `RS-${dag}`,
      dag_no: dag,
      area_decimal: area,
      seller_party_id: partyId[seller],
      purchase_price: price,
      status: 'purchased',
      mutation_status: 'done',
    });
}

step('Payment plans');
const plans = await list(admin, 'real_estate.payment_plan');
const plan = async (code, body) =>
  plans.find((x) => x.code === code) ??
  (await admin.post('/e/real_estate.payment_plan', body)).data;
const std = await plan('STD36', {
  code: 'STD36',
  name: 'Standard 36 months',
  name_bn: 'স্ট্যান্ডার্ড ৩৬ মাস',
  rounding: 'nearest_100',
  remainder_to: 'last',
  active: true,
  items: [
    { seq: 1, item_type: 'booking_money', basis: 'percent', value: '10' },
    { seq: 2, item_type: 'down_payment', basis: 'percent', value: '20', offset_days: 30 },
    {
      seq: 3,
      item_type: 'installment',
      basis: 'percent',
      value: '60',
      count: 36,
      frequency: 'monthly',
      offset_days: 60,
    },
    { seq: 4, item_type: 'milestone', basis: 'percent', value: '10', milestone_key: 'handover' },
  ],
});
await plan('EASY24', {
  code: 'EASY24',
  name: 'Easy 24 months',
  name_bn: 'সহজ ২৪ মাস',
  rounding: 'nearest_100',
  remainder_to: 'last',
  active: true,
  items: [
    { seq: 1, item_type: 'booking_money', basis: 'percent', value: '15' },
    {
      seq: 2,
      item_type: 'installment',
      basis: 'percent',
      value: '75',
      count: 24,
      frequency: 'monthly',
      offset_days: 30,
    },
    { seq: 3, item_type: 'milestone', basis: 'percent', value: '10', milestone_key: 'handover' },
  ],
});

step('CRM: sources, lost reasons, leads');
const crm = sessions.crm;
const src = {};
for (const [code, name] of [
  ['FB', 'Facebook'],
  ['WEB', 'Website'],
  ['WALKIN', 'Walk-in'],
  ['REF', 'Referral'],
  ['FAIR', 'Real estate fair'],
  ['CALL', 'Phone call'],
])
  src[code] = (
    await ensure(crm, 'crm.source', (s) => s.code === code, { code, name, active: true })
  ).id;
const lost = {};
for (const name of ['Budget too low', 'Location not suitable', 'Bought elsewhere', 'Not reachable'])
  lost[name] = (
    await ensure(admin, 'crm.lost_reason', (x) => x.name === name, { name, active: true })
  ).id;
const LEADS = [
  ['Sajid Hossain', '01611-400001', 'FB', 'LVR', 'flat', 'new', null, 3],
  ['Lamia Chowdhury', '01611-400002', 'WEB', 'LVR', 'flat', 'contacted', null, 1],
  ['Rezaul Karim', '01611-400003', 'REF', 'GVH', 'flat', 'site_visit_scheduled', null, 2],
  ['Taslima Nasrin', '01611-400004', 'WALKIN', 'GVH', 'flat', 'visited', null, 4],
  ['Monirul Islam', '01611-400005', 'FAIR', 'SCP', 'plot', 'negotiating', null, 1],
  ['Afroza Begum', '01611-400006', 'CALL', 'LVR', 'duplex', 'negotiating', null, 0],
  ['Shakil Ahmed', '01611-400007', 'FB', 'GVH', 'flat', 'new', null, 0],
  ['Rubina Yasmin', '01611-400008', 'WEB', 'SCP', 'plot', 'contacted', null, 6],
  ['Anwar Hossain', '01611-400009', 'REF', 'LVR', 'flat', 'lost', 'Budget too low', null],
  ['Selina Parvin', '01611-400010', 'FB', 'GVH', 'flat', 'lost', 'Bought elsewhere', null],
  ['Masud Rana', '01611-400011', 'WALKIN', 'LVR', 'penthouse', 'visited', null, 5],
  ['Nazma Akter', '01611-400012', 'FAIR', 'GVH', 'flat', 'site_visit_scheduled', null, 7],
  ['Ziaur Rahman', '01611-400013', 'CALL', 'SCP', 'plot', 'new', null, 2],
  ['Sumaiya Islam', '01611-400014', 'WEB', 'LVR', 'flat', 'contacted', null, -2],
];
const leads = await list(crm, 'crm.lead');
const assignees = ['STF-004', 'STF-005', 'STF-003'];
for (const [i, [name, phone, s, p, type, status, why, follow]] of LEADS.entries()) {
  if (leads.some((x) => x.phone?.replace(/\D/g, '').endsWith(phone.replace(/\D/g, '').slice(-10))))
    continue;
  await crm.post('/e/crm.lead', {
    name,
    phone,
    source_id: src[s],
    project_id: proj[p],
    unit_type: type,
    budget_min: type === 'plot' ? '5000000' : '10000000',
    budget_max: type === 'plot' ? '9000000' : '18000000',
    status,
    ...(why ? { lost_reason_id: lost[why], lost_note: 'Demo data' } : {}),
    ...(follow !== null ? { next_follow_up: day(follow) } : {}),
    assigned_to: partyId[assignees[i % assignees.length]],
    notes: 'Enquiry from demo data',
  });
}
console.log(`  ${LEADS.length} leads`);

step('Agent commission rule');
await ensure(admin, 'real_estate.commission_rule', (r) => r.name === 'Prime Agents 2%', {
  name: 'Prime Agents 2%',
  agent_id: partyId['AG-001'],
  basis: 'percent',
  value: '2',
  active: true,
  stages: [
    { seq: 1, trigger: 'booking_confirmed', share_percent: '50' },
    { seq: 2, trigger: 'collection_percent', threshold_percent: '30', share_percent: '50' },
  ],
});

// ---------------------------------------------------------------- sales

step('Bookings, sales and money receipts');
const units = {};
for (const code of ['LVR', 'GVH', 'SCP']) {
  const a = await admin.get(`/real-estate/availability?projectId=${proj[code]}`);
  for (const u of a.units) units[`${code}:${u.code}`] = u;
}
const manager = sessions['sales.manager'];
const cashier = sessions.cashier;
const accountant = sessions.accountant;
const md = sessions.director;
const deposit = (await cashier.get('/real-estate/collections/deposit-accounts')).items;
const cashAcc = deposit.find((a) => a.kind === 'cash')?.id;
const bankAcc = deposit.find((a) => a.kind === 'bank')?.id;

/** Holds the unit for a draft and fills it in; returns the booking id (null if taken). */
async function booking(seller, unitKey, who, opts = {}) {
  const u = units[unitKey];
  if (!u || u.status !== 'available') {
    console.log(`  skip ${unitKey} (${u?.status ?? 'missing'})`);
    return null;
  }
  const [name, phone, nid] = CUSTOMERS[who];
  const { id } = await seller.post('/real-estate/bookings', { unitId: u.id });
  const party = await seller.call('POST', '/real-estate/applicants', {
    name,
    phone,
    nid,
    fatherName: 'Late ' + name.split(' ')[0] + ' Mia',
    presentAddress: 'House 7, Road 3, Dhanmondi, Dhaka',
    ...(opts.duplicateReason ? { duplicateReason: opts.duplicateReason } : {}),
  });
  if (party.status !== 201) throw new Error(`applicant ${name}: ${JSON.stringify(party.data)}`);
  const d0 = await seller.get(`/real-estate/bookings/${id}`);
  await seller.patch(`/real-estate/bookings/${id}`, {
    version: d0.version,
    applicants: [{ partyId: party.data.id, role: 'primary' }],
    nominees: [{ name: `${name.split(' ')[0]} junior`, relation: 'Son', sharePercent: '100' }],
    planId: std.id,
    ...(opts.agent ? { agentId: partyId['AG-001'] } : {}),
    ...(opts.discount
      ? {
          discountKind: 'amount',
          discountValue: opts.discount,
          discountReason: opts.discountReason,
        }
      : {}),
    step: 6,
  });
  if (opts.draft) return id;
  const d1 = await seller.get(`/real-estate/bookings/${id}`);
  await seller.post(`/real-estate/bookings/${id}/ready`, { version: d1.version });
  const t = await seller.call('POST', `/e/real_estate.booking/${id}/transition`, {
    transition: 'confirm',
  });
  if (![200, 202].includes(t.status))
    throw new Error(`confirm ${unitKey}: ${JSON.stringify(t.data)}`);
  return id;
}

async function makeSale(bookingId, daysAgo) {
  const d = await manager.get(`/real-estate/bookings/${bookingId}`);
  await manager.post(`/real-estate/bookings/${bookingId}/reschedule`, {
    reason: 'Payment dates agreed with the customer',
    rows: pastSchedule(d.amount, daysAgo),
  });
  await manager.post(`/e/real_estate.booking/${bookingId}/transition`, { transition: 'convert' });
  return (await manager.get(`/real-estate/bookings/${bookingId}/sale`)).sale;
}

async function receipt(bookingId, amount, mode = 'cash', extra = {}) {
  return cashier.post(
    '/real-estate/collections',
    {
      bookingId,
      amount,
      receiptDate: TODAY,
      mode,
      ...(mode === 'cash' ? { depositAccountId: cashAcc } : {}),
      ...(mode === 'bank_transfer'
        ? { depositAccountId: bankAcc, referenceNo: `TRX${Date.now()}` }
        : {}),
      ...extra,
    },
    [201, 200],
    { 'Idempotency-Key': idem() },
  );
}
const dueNow = async (saleId) => {
  const s = await cashier.get(`/real-estate/sales/${saleId}`);
  return s.summary;
};

const rahim = sessions['rahim.sales'];
const nusrat = sessions['nusrat.sales'];

// 1. On track: booking money, down payment and installments paid.
const b1 = await booking(rahim, 'LVR:A-5', 'karim', { agent: true });
if (b1) {
  const s = await makeSale(b1, 150);
  const due = await dueNow(s.id);
  await receipt(b1, due.overdue, 'bank_transfer');
  console.log(`  ${s.docNo} A-5 Abdul Karim — up to date`);
}
// 2. Behind: only the booking money paid.
const b2 = await booking(rahim, 'LVR:A-8', 'shahnaz');
if (b2) {
  const s = await makeSale(b2, 120);
  const d = await manager.get(`/real-estate/bookings/${b2}`);
  await receipt(b2, d.schedule[0].amount, 'cash');
  console.log(`  ${s.docNo} A-8 Shahnaz Parvin — overdue`);
}
// 3. A post-dated cheque not cleared yet.
const b3 = await booking(nusrat, 'LVR:B-3', 'mizan');
if (b3) {
  const s = await makeSale(b3, 200);
  const due = await dueNow(s.id);
  const half = taka((paisa(due.overdue) / 2n / 10000n) * 10000n);
  await receipt(b3, half, 'cash');
  await receipt(b3, '500000', 'cheque', {
    chequeNo: '7731452',
    chequeDate: day(10),
    bankName: 'Sonali Bank, Motijheel',
  });
  console.log(`  ${s.docNo} B-3 Mizanur Rahman — PDC pending`);
}
// 4. A cheque that bounced, then paid in cash.
const b4 = await booking(nusrat, 'GVH:A-6', 'tahmina');
if (b4) {
  const s = await makeSale(b4, 90);
  const d = await manager.get(`/real-estate/bookings/${b4}`);
  await receipt(b4, d.schedule[0].amount, 'cheque', {
    chequeNo: '0045128',
    chequeDate: TODAY,
    bankName: 'Janata Bank, Uttara',
  });
  const cheques = (await accountant.get('/accounting/cheques?direction=received')).items;
  const ch = cheques.find((x) => x.chequeNo === '0045128' && x.status === 'pending');
  if (ch)
    await accountant.post(`/accounting/cheques/${ch.id}/bounce`, {
      date: TODAY,
      reason: 'Insufficient funds',
      version: ch.version,
    });
  await receipt(b4, d.schedule[0].amount, 'cash', {
    remarks: 'Paid in cash after the cheque bounced',
  });
  console.log(`  ${s.docNo} GVH A-6 Tahmina Akter — bounced cheque`);
}
// 5. A transfer to a new buyer, waiting for approval.
const b5 = await booking(rahim, 'GVH:B-2', 'rafiq');
if (b5) {
  const s = await makeSale(b5, 180);
  const due = await dueNow(s.id);
  await receipt(b5, due.overdue, 'cash');
  const [name, phone, nid] = CUSTOMERS.nasreen;
  const buyer = await manager.post('/real-estate/applicants', { name, phone, nid });
  const t = await manager.post('/real-estate/transfers', {
    saleId: s.id,
    applicants: [{ partyId: buyer.id, role: 'primary' }],
    reason: 'Rafiqul Islam is moving abroad; selling to his cousin',
  });
  await manager.post(
    `/e/real_estate.transfer/${t.id}/transition`,
    { transition: 'approve' },
    [202, 200],
  );
  console.log(`  ${s.docNo} GVH B-2 Rafiqul Islam → Nasreen Sultana (transfer waiting)`);
}
// 6. Fully paid, handover in progress.
const b6 = await booking(rahim, 'LVR:A-2', 'habib');
if (b6) {
  const s = await makeSale(b6, 240);
  const d = await manager.get(`/real-estate/bookings/${b6}`);
  await receipt(b6, d.amount, 'bank_transfer', { remarks: 'Full payment (bank loan)' });
  const h = await sessions.engineer.post(`/real-estate/sales/${s.id}/handover`, {});
  await sessions.engineer.patch(`/real-estate/handovers/${h.id}`, {
    version: h.version,
    checklist: h.checklist.map((c, i) => ({ ...c, done: i < 3 })),
  });
  console.log(`  ${s.docNo} LVR A-2 Habibur Rahman — paid in full, handover in progress`);
}
// 7. A cancellation waiting for approval.
const b7 = await booking(nusrat, 'LVR:A-9', 'sharmin');
if (b7) {
  const s = await makeSale(b7, 100);
  const d = await manager.get(`/real-estate/bookings/${b7}`);
  await receipt(b7, d.schedule[0].amount, 'cash');
  const p = await manager.post('/real-estate/cancellations/preview', { bookingId: b7 });
  const c = await manager.post('/real-estate/cancellations', {
    bookingId: b7,
    reason: 'Customer could not arrange the bank loan',
    unitAfter: 'available',
    forfeitureBasis: p.forfeitureBasis,
    forfeitureValue: p.forfeitureValue,
    adminFee: p.adminFee,
    refunds: [{ dueDate: day(30), amount: p.refundable }],
  });
  await manager.post(
    `/e/real_estate.cancellation/${c.id}/transition`,
    { transition: 'approve' },
    [202, 200],
  );
  console.log(`  ${s.docNo} LVR A-9 Sharmin Akhter — cancellation waiting`);
}
// 8. Confirmed booking with booking money (not yet a sale).
const b8 = await booking(rahim, 'GVH:A-3', 'jahangir', { agent: true });
if (b8) {
  const d = await rahim.get(`/real-estate/bookings/${b8}`);
  await receipt(b8, d.bookingMoney, 'cash');
  console.log(`  ${d.docNo} GVH A-3 Jahangir Alam — booked`);
}
// 9. A big discount waiting for approval.
const b9 = await booking(nusrat, 'LVR:B-7', 'ferdousi', {
  discount: '300000',
  discountReason: 'Repeat customer; second apartment',
});
if (b9) console.log('  LVR B-7 Ferdousi Begum — discount waiting for approval');
// 10. A draft (the unit is held for it).
const b10 = await booking(rahim, 'GVH:A-9', 'kamrul', { draft: true });
if (b10) console.log('  GVH A-9 Kamrul Hasan — draft booking');

step('Unit holds and a blocked show flat');
for (const [key, customerName, phone] of [
  ['LVR:A-10', 'Rokeya Khatun', '01911-300012'],
  ['GVH:B-5', 'Delwar Hossain', '01911-300013'],
]) {
  const u = units[key];
  if (u?.status === 'available')
    await sessions['rahim.sales'].post('/real-estate/holds', {
      unitId: u.id,
      customerName,
      phone,
      hours: 48,
    });
}
const show = units['LVR:B-1'];
if (show?.status === 'available')
  await manager.post(`/real-estate/units/${show.id}/block`, { reason: 'Show flat' });

step('Construction: progress, budget and a contractor bill');
const engineer = sessions.engineer;
// building code (null = every building), work package, percent, days ago, note
const PROGRESS = {
  LVR: [
    [null, 'piling', '100', 520, 'Piling complete'],
    [null, 'foundation', '100', 430, null],
    ['A', 'structure', '75', 40, '9th floor slab cast'],
    ['B', 'structure', '60', 35, null],
    ['A', 'brickwork', '30', 20, null],
  ],
  GVH: [
    [null, 'piling', '100', 200, null],
    [null, 'foundation', '70', 15, 'Raft foundation in progress'],
  ],
};
for (const [code, entries] of Object.entries(PROGRESS)) {
  const site = await engineer.get(`/real-estate/projects/${proj[code]}/construction`);
  if (site.recent.length) {
    console.log(`  ${code}: progress already recorded`);
    continue;
  }
  for (const [building, workPackage, percent, daysAgo, note] of entries) {
    const out = await engineer.post(`/real-estate/projects/${proj[code]}/progress`, {
      buildingId: building ? site.buildings.find((b) => b.code === building).id : null,
      workPackage,
      percent,
      date: day(-daysAgo),
      ...(note ? { note } : {}),
    });
    for (const m of out.reached)
      console.log(`  ${code}: ${m.name} reached (${m.dated} dues dated)`);
  }
  console.log(`  ${code}: ${entries.length} progress entries`);
}
const lvr = await accountant.get(`/real-estate/projects/${proj.LVR}/construction`);
if (!lvr.budget.lines.length)
  await accountant.put(`/real-estate/projects/${proj.LVR}/budget`, {
    lines: [
      { costHead: 'land', accountId: acc('5102'), amount: '120000000' },
      { costHead: 'design_approval', accountId: acc('5105'), amount: '3500000' },
      { costHead: 'civil', accountId: acc('5104'), amount: '250000000' },
      { costHead: 'finishing', accountId: acc('5103'), amount: '60000000' },
      { costHead: 'marketing', accountId: acc('5301'), amount: '8000000' },
    ],
  });
const vouchers = await list(admin, 'accounting.voucher');
if (!vouchers.some((v) => v.narration === 'Karim Construction — RA bill 3 (LVR)')) {
  const ccId = (await admin.get(`/e/real_estate.project/${proj.LVR}`)).data.cost_center_id;
  const v = (
    await accountant.post('/e/accounting.voucher', {
      voucher_type: 'payment',
      posting_date: day(-10),
      narration: 'Karim Construction — RA bill 3 (LVR)',
      lines: [
        { account_id: acc('5104'), debit: '18500000', cost_center_id: ccId },
        { account_id: bankAcc, credit: '18500000' },
      ],
    })
  ).data;
  const sub = await accountant.post(
    `/e/accounting.voucher/${v.id}/transition`,
    { transition: 'submit' },
    [200, 202],
  );
  if (sub.outcome === 'pending') await approveFor(md, v.id);
  await accountant.post(`/e/accounting.voucher/${v.id}/transition`, { transition: 'post' });
  console.log('  LVR: contractor bill ৳1,85,00,000 posted to the project cost centre');
}

console.log(
  '\n✓ Demo data is in. Approvals waiting for "director": the discount, the transfer and the cancellation.',
);
