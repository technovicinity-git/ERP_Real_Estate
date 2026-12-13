// Standard group-housing reports and the company dashboard (08-MODULES/group-housing.md §12,
// P5b-13). Every report reads a vendor view of migration 0004 (`rpt_gh_*`); the row scope is the
// user's `gh.report.read` grant (project-scoped users see their projects; rows without a project
// — lands still on sale, Groups not in a project — only with a company-wide grant). Access to each
// report is `report.<key>`; the dashboard is `dashboard.gh.company_home` and shows only the
// widgets whose report the user may run. Each report says what its figures cover (`description`,
// shown in the report index).
import type { DashboardInput, ReportDefinitionInput } from '@nexus/core-metadata';

const t = (en: string, bn: string) => ({ en, bn });
type Column = ReportDefinitionInput['columns'][number];
type Text = { en: string; bn: string };
const col = (key: string, label: Text, extra: Partial<Column> = {}) => ({
  key,
  expr: key,
  label,
  ...extra,
});
const money = (key: string, label: Text) =>
  col(key, label, { format: 'money' as const, aggregate: 'sum' as const });
const sumOf = (key: string, label: Text, format: Column['format'] = 'number') =>
  col(key, label, { expr: `sum(${key})`, format });
const num = (key: string, label: Text) => col(key, label, { format: 'number' as const });
const date = (key: string, label: Text) => col(key, label, { format: 'date' as const });
const view = (sqlView: string) => ({
  sqlView,
  scope: { permission: REPORT_SCOPE, project: 'project_id' },
});
const between = (field: string) => [
  { field, op: 'gte' as const, param: 'from' },
  { field, op: 'lte' as const, param: 'to' },
];
const dateRange = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];
const text = (key: string, label: Text) => ({ key, type: 'text' as const, label });
/** A project picker (group projects are real-estate projects). */
const projectParam = {
  key: 'project',
  type: 'lookup' as const,
  label: t('Project', 'প্রকল্প'),
  lookupEntity: 'real_estate.project',
};
const byProject = { field: 'project_id', op: 'eq' as const, param: 'project' };

/** The grant whose scope limits the rows of every group-housing report. */
export const REPORT_SCOPE = 'gh.report.read';
const CATEGORY = 'group_housing';

const PROJECT = t('Project', 'প্রকল্প');
const MEMBER = t('Member', 'সদস্য');
const MEMBER_NO = t('Member no.', 'সদস্য নং');
const STATUS = t('Status', 'অবস্থা');
const LAND = t('Land', 'জমি');

export const ghReports: ReportDefinitionInput[] = [
  {
    key: 'gh.collections',
    label: t('Collections over time', 'সময় অনুযায়ী আদায়'),
    description: t(
      'Money received by month: land unit payments to the company and member installments into the joint accounts, side by side.',
      'মাস অনুযায়ী প্রাপ্ত টাকা: কোম্পানির জমির ইউনিটের পরিশোধ ও যৌথ হিসাবে সদস্যদের কিস্তি, পাশাপাশি।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_collections'),
    columns: [
      col('entry_month', t('Month', 'মাস')),
      sumOf(
        'company_amount',
        t('Land unit payments (company)', 'জমির ইউনিটের পরিশোধ (কোম্পানি)'),
        'money',
      ),
      sumOf('joint_amount', t('Installments (joint accounts)', 'কিস্তি (যৌথ হিসাব)'), 'money'),
      sumOf('amount', t('Total', 'মোট'), 'money'),
    ],
    params: [...dateRange, projectParam],
    filters: [...between('entry_date'), byProject],
    groupBy: ['entry_month'],
    orderBy: [{ expr: 'entry_month', dir: 'asc' }],
    chart: { type: 'bar', x: 'entry_month', y: ['company_amount', 'joint_amount'] },
  },
  {
    key: 'gh.land_sales',
    label: t('Land sales & earnings (earned on sale)', 'জমি বিক্রয় ও আয় (বিক্রয়ে অর্জিত)'),
    description: t(
      'Confirmed land unit sales by land. Earnings method: on sale — the price less the land cost matched to the units sold, recognised when the sale is confirmed (company books).',
      'জমি অনুযায়ী নিশ্চিত জমির ইউনিট বিক্রয়। আয়ের পদ্ধতি: বিক্রয়ে — মূল্য থেকে বিক্রীত ইউনিটের জমির খরচ বাদ, বিক্রয় নিশ্চিত হলে স্বীকৃত (কোম্পানির হিসাব)।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_land_sales'),
    columns: [
      col('land_code', t('Land code', 'জমির কোড')),
      col('land_name', LAND),
      col('sales', t('Sales', 'বিক্রয়'), { expr: 'count(*)', format: 'number' }),
      sumOf('units', t('Units sold', 'বিক্রীত ইউনিট')),
      sumOf('price', t('Sales value', 'বিক্রয়মূল্য'), 'money'),
      sumOf('land_cost', t('Land cost', 'জমির খরচ'), 'money'),
      sumOf('earnings', t('Earnings', 'আয়'), 'money'),
      sumOf('collected', t('Collected', 'আদায়'), 'money'),
      sumOf('due', t('Due', 'বকেয়া'), 'money'),
    ],
    params: dateRange,
    filters: between('sale_date'),
    groupBy: ['land_code', 'land_name'],
    orderBy: [{ expr: 'land_code', dir: 'asc' }],
    chart: { type: 'bar', x: 'land_code', y: ['price', 'earnings'] },
  },
  {
    key: 'gh.budget_vs_actual',
    label: t('Budget vs actual by category', 'খাত অনুযায়ী বাজেট বনাম প্রকৃত'),
    description: t(
      'The approved plan of each project per category: BOQ, contingency, budget, tasks planned, approved overrun cover, actual spend from the joint account and the contingency left.',
      'প্রতিটি প্রকল্পের অনুমোদিত পরিকল্পনা খাত অনুযায়ী: বিওকিউ, আকস্মিক ব্যয়, বাজেট, পরিকল্পিত কাজ, অনুমোদিত অতিরিক্ত ব্যয় পূরণ, যৌথ হিসাব থেকে প্রকৃত খরচ ও অবশিষ্ট আকস্মিক ব্যয়।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_budget'),
    columns: [
      col('project_name', PROJECT),
      col('category', t('Category', 'খাত')),
      money('boq', t('BOQ', 'বিওকিউ')),
      money('contingency', t('Contingency', 'আকস্মিক ব্যয়')),
      money('budget', t('Budget', 'বাজেট')),
      money('planned_tasks', t('Tasks planned', 'পরিকল্পিত কাজ')),
      money('approved_cover', t('Approved cover', 'অনুমোদিত পূরণ')),
      money('actual', t('Actual', 'প্রকৃত')),
      money('contingency_left', t('Contingency left', 'অবশিষ্ট আকস্মিক ব্যয়')),
      money('variance', t('Budget left', 'অবশিষ্ট বাজেট')),
    ],
    params: [projectParam],
    filters: [byProject],
    orderBy: [
      { expr: 'project_name', dir: 'asc' },
      { expr: 'category', dir: 'asc' },
    ],
    chart: { type: 'bar', x: 'category', y: ['budget', 'actual'] },
  },
  {
    key: 'gh.progress',
    label: t('Task & milestone progress', 'কাজ ও মাইলফলকের অগ্রগতি'),
    description: t(
      'Every task and milestone against its planned date, with what is done and how many days late.',
      'প্রতিটি কাজ ও মাইলফলক পরিকল্পিত তারিখের তুলনায়, কী শেষ হয়েছে ও কত দিন দেরি।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_progress'),
    columns: [
      col('project_name', PROJECT),
      col('kind', t('Kind', 'ধরন')),
      col('name', t('Name', 'নাম')),
      col('milestone', t('Milestone', 'মাইলফলক')),
      date('planned_date', t('Planned', 'পরিকল্পিত')),
      date('done_on', t('Done', 'সম্পন্ন')),
      col('status', STATUS),
      num('days_late', t('Days late', 'দেরি (দিন)')),
      money('planned_cost', t('Planned cost', 'পরিকল্পিত খরচ')),
      money('spent', t('Spent', 'খরচ হয়েছে')),
    ],
    params: [
      projectParam,
      {
        key: 'min_late',
        type: 'int',
        label: t('Late at least (days)', 'অন্তত যত দিন দেরি'),
        default: 0,
      },
    ],
    filters: [byProject, { field: 'days_late', op: 'gte', param: 'min_late' }],
    orderBy: [
      { expr: 'project_name', dir: 'asc' },
      { expr: 'planned_date', dir: 'asc' },
    ],
  },
  {
    key: 'gh.fund_statement',
    label: t('Joint account statement', 'যৌথ হিসাবের বিবরণী'),
    description: t(
      'Cash and bank movements of one project’s joint account (fund book) with the running balance.',
      'একটি প্রকল্পের যৌথ হিসাবের (তহবিল বই) নগদ ও ব্যাংকের লেনদেন, চলমান স্থিতিসহ।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_fund_statement'),
    columns: [
      date('posting_date', t('Date', 'তারিখ')),
      col('doc_no', t('Voucher', 'ভাউচার')),
      col('narration', t('Particulars', 'বিবরণ')),
      col('account_name', t('Account', 'হিসাব')),
      col('party_name', t('Party', 'পক্ষ')),
      money('money_in', t('In', 'জমা')),
      money('money_out', t('Out', 'খরচ')),
      col('balance', t('Balance', 'স্থিতি'), { format: 'money' }),
    ],
    params: [projectParam, ...dateRange],
    filters: [{ ...byProject, required: true }, ...between('posting_date')],
    orderBy: [{ expr: 'seq', dir: 'asc' }],
  },
  {
    key: 'gh.member_statement',
    label: t('Member statement', 'সদস্যের বিবরণী'),
    description: t(
      'One member’s installments (due on the last day of their month) and deposits in the joint accounts.',
      'একজন সদস্যের কিস্তি (মাসের শেষ দিনে প্রদেয়) ও যৌথ হিসাবে জমা।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_member_statement'),
    columns: [
      date('entry_date', t('Date', 'তারিখ')),
      col('particulars', t('Particulars', 'বিবরণ')),
      col('entry_kind', t('Entry', 'এন্ট্রি')),
      col('project_name', PROJECT),
      money('debit', t('Due', 'প্রদেয়')),
      money('credit', t('Paid', 'পরিশোধিত')),
    ],
    params: [text('member', MEMBER_NO)],
    filters: [{ field: 'member_no', op: 'eq', param: 'member', required: true }],
    orderBy: [
      { expr: 'entry_date', dir: 'asc' },
      { expr: 'entry_kind', dir: 'asc' },
    ],
  },
  {
    key: 'gh.defaulters',
    label: t('Defaulters & aging', 'খেলাপি ও বকেয়ার বয়স'),
    description: t(
      'Members with installments past their month, by age of the overdue money; the defaulter date shows who the project rule has flagged.',
      'মাস পেরোনো কিস্তিসহ সদস্যরা, বকেয়ার বয়স অনুযায়ী; খেলাপির তারিখ দেখায় প্রকল্পের নিয়মে কারা চিহ্নিত।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_defaulters'),
    columns: [
      col('member_name', MEMBER),
      col('project_name', PROJECT),
      sumOf('overdue', t('Overdue', 'মেয়াদোত্তীর্ণ'), 'money'),
      col('member_no', MEMBER_NO),
      col('member_phone', t('Phone', 'ফোন')),
      sumOf('d0_30', t('0–30 days', '০–৩০ দিন'), 'money'),
      sumOf('d31_60', t('31–60 days', '৩১–৬০ দিন'), 'money'),
      sumOf('d61_90', t('61–90 days', '৬১–৯০ দিন'), 'money'),
      sumOf('d90_plus', t('Over 90 days', '৯০ দিনের বেশি'), 'money'),
      date('defaulter_since', t('Defaulter since', 'খেলাপি যেদিন থেকে')),
    ],
    params: [
      projectParam,
      {
        key: 'min_days',
        type: 'int',
        label: t('Overdue at least (days)', 'অন্তত যত দিন মেয়াদোত্তীর্ণ'),
        default: 1,
      },
    ],
    filters: [byProject, { field: 'days_overdue', op: 'gte', param: 'min_days' }],
    groupBy: ['member_name', 'project_name', 'member_no', 'member_phone', 'defaulter_since'],
    orderBy: [{ expr: 'sum(overdue)', dir: 'desc' }],
  },
  {
    key: 'gh.reconciliation',
    label: t('Reconciliation status', 'মিলকরণের অবস্থা'),
    description: t(
      'Joint account reconciliation runs: cash and bank against deposits and expenses, member deposits against the liability, and items without a voucher or deposit.',
      'যৌথ হিসাবের মিলকরণ: জমা ও খরচের তুলনায় নগদ ও ব্যাংক, দায়ের তুলনায় সদস্যদের জমা, এবং ভাউচার বা জমা ছাড়া এন্ট্রি।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_reconciliation'),
    columns: [
      col('project_name', PROJECT),
      col('run_at', t('Run at', 'চালানোর সময়'), { format: 'datetime' }),
      col('trigger', t('Run by', 'চালিয়েছে')),
      col('status', STATUS),
      col('cash_difference', t('Cash and bank difference', 'নগদ ও ব্যাংকের পার্থক্য'), {
        format: 'money',
      }),
      col('deposits_difference', t('Member deposits difference', 'সদস্যদের জমার পার্থক্য'), {
        format: 'money',
      }),
      num('items', t('Items to look at', 'দেখার মতো এন্ট্রি')),
    ],
    params: [projectParam, ...dateRange],
    filters: [byProject, ...between('run_date')],
    orderBy: [
      { expr: 'project_name', dir: 'asc' },
      { expr: 'run_at', dir: 'desc' },
    ],
  },
  {
    key: 'gh.unassigned',
    label: t('Unassigned lands & Groups', 'প্রকল্পবিহীন জমি ও গ্রুপ'),
    description: t(
      'Lands not in a project (not closed) and Groups that decided to stay but have no project yet.',
      'প্রকল্পে না থাকা জমি (বন্ধ নয়) এবং থাকার সিদ্ধান্ত নেওয়া কিন্তু এখনো প্রকল্পবিহীন গ্রুপ।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_unassigned'),
    columns: [
      col('kind', t('Kind', 'ধরন')),
      col('code', t('Code', 'কোড')),
      col('name', t('Name', 'নাম')),
      col('land_name', LAND),
      col('status', STATUS),
      num('units', t('Units', 'ইউনিট')),
      num('groups', t('Groups', 'গ্রুপ')),
      num('members', t('Members', 'সদস্য')),
      date('since', t('Since', 'যেদিন থেকে')),
    ],
    orderBy: [
      { expr: 'kind', dir: 'desc' },
      { expr: 'code', dir: 'asc' },
    ],
  },
  {
    key: 'gh.allocation_register',
    label: t('Allocation register', 'বরাদ্দ রেজিস্টার'),
    description: t(
      'Apartments and the members they are allotted to, by draw, pool and ticket, with the handover.',
      'ফ্ল্যাট ও যে সদস্যদের বরাদ্দ, ড্র, পুল ও টিকিট অনুযায়ী, হস্তান্তরসহ।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_allocations'),
    columns: [
      col('project_name', PROJECT),
      col('draw_no', t('Draw', 'ড্র')),
      col('pool', t('Pool', 'পুল')),
      num('ticket', t('Ticket', 'টিকিট')),
      col('unit_code', t('Apartment', 'ফ্ল্যাট')),
      col('floor', t('Floor', 'তলা')),
      col('apt_type', t('Type', 'ধরন')),
      col('member_no', MEMBER_NO),
      col('member_name', MEMBER),
      col('status', STATUS),
      date('handed_over_on', t('Handed over', 'হস্তান্তর')),
    ],
    params: [projectParam, text('status', STATUS)],
    filters: [byProject, { field: 'status', op: 'eq', param: 'status' }],
    orderBy: [
      { expr: 'project_name', dir: 'asc' },
      { expr: 'unit_code', dir: 'asc' },
    ],
  },
  {
    key: 'gh.settlement_register',
    label: t('Settlement register', 'নিষ্পত্তি রেজিস্টার'),
    description: t(
      'Settlements of outgoing members: money paid in, forfeiture, admin fee, refund owed, paid and still due.',
      'বিদায়ী সদস্যদের নিষ্পত্তি: জমা, বাজেয়াপ্ত, প্রশাসনিক ফি, ফেরতযোগ্য, পরিশোধিত ও বাকি।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_settlements'),
    columns: [
      date('approved_on', t('Approved', 'অনুমোদন')),
      col('replacement_no', t('Replacement', 'প্রতিস্থাপন')),
      col('project_name', PROJECT),
      col('member_name', t('Outgoing member', 'বিদায়ী সদস্য')),
      col('incoming_name', t('Incoming member', 'নতুন সদস্য')),
      money('paid_in', t('Paid in', 'জমা')),
      money('forfeiture', t('Forfeiture', 'বাজেয়াপ্ত')),
      money('admin_fee', t('Admin fee', 'প্রশাসনিক ফি')),
      money('refund_owed', t('Refund owed', 'ফেরতযোগ্য')),
      money('refund_paid', t('Refund paid', 'ফেরত পরিশোধিত')),
      money('refund_due', t('Refund due', 'ফেরত বাকি')),
      col('status', STATUS),
    ],
    params: dateRange,
    filters: between('approved_on'),
    orderBy: [{ expr: 'approved_on', dir: 'desc' }],
  },
  // ---------------------------------------------------------------- dashboard sources
  {
    key: 'gh.collection_status',
    label: t('Collection status by project', 'প্রকল্প অনুযায়ী আদায়ের অবস্থা'),
    description: t(
      'For the months in the period: installments due, paid and still due, and the deposits received in the period, by project.',
      'সময়ের মাসগুলোর জন্য: প্রদেয়, পরিশোধিত ও বাকি কিস্তি, এবং সময়ে প্রাপ্ত জমা, প্রকল্প অনুযায়ী।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_collection_status'),
    columns: [
      col('project_name', PROJECT),
      sumOf('due_amount', t('Due', 'প্রদেয়'), 'money'),
      sumOf('paid_amount', t('Paid', 'পরিশোধিত'), 'money'),
      sumOf('still_due', t('Still due', 'বাকি'), 'money'),
      sumOf('collected', t('Received', 'প্রাপ্ত'), 'money'),
    ],
    params: dateRange,
    filters: between('entry_date'),
    groupBy: ['project_name'],
    orderBy: [{ expr: 'project_name', dir: 'asc' }],
    chart: { type: 'bar', x: 'project_name', y: ['due_amount', 'paid_amount'] },
  },
  {
    key: 'gh.pipeline',
    label: t('Lifecycle pipeline', 'জীবনচক্রের ধাপ'),
    description: t(
      'How many lands, Groups and group projects are at each stage now: acquiring → selling → Groups → decisions → projects → construction → allocation → closed.',
      'এখন প্রতিটি ধাপে কতগুলো জমি, গ্রুপ ও গ্রুপ প্রকল্প: অধিগ্রহণ → বিক্রয় → গ্রুপ → সিদ্ধান্ত → প্রকল্প → নির্মাণ → বরাদ্দ → সমাপ্ত।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_pipeline'),
    columns: [
      sumOf('acquiring', t('Acquiring', 'অধিগ্রহণ')),
      sumOf('selling', t('Selling', 'বিক্রয়')),
      sumOf('groups', t('Groups forming', 'গ্রুপ গঠন')),
      sumOf('decisions', t('Decisions', 'সিদ্ধান্ত')),
      sumOf('projects', t('Projects', 'প্রকল্প')),
      sumOf('construction', t('Construction', 'নির্মাণ')),
      sumOf('allocation', t('Allocation', 'বরাদ্দ')),
      sumOf('closed', t('Closed', 'সমাপ্ত')),
    ],
  },
  {
    key: 'gh.needs_attention',
    label: t('Needs attention', 'মনোযোগ প্রয়োজন'),
    description: t(
      'What waits on someone, by project: members overdue, tasks whose start has come but the joint account can’t fund them, plan / replacement / overrun approvals, Group decisions due and reconciliation differences.',
      'প্রকল্প অনুযায়ী যা কারও অপেক্ষায়: বকেয়া সদস্য, শুরুর সময় হলেও যৌথ হিসাবে টাকা না থাকা কাজ, পরিকল্পনা / প্রতিস্থাপন / অতিরিক্ত ব্যয়ের অনুমোদন, গ্রুপের সিদ্ধান্ত ও মিলকরণের পার্থক্য।',
    ),
    category: CATEGORY,
    source: view('rpt_gh_attention'),
    columns: [
      col('project_name', PROJECT),
      sumOf('overdue_members', t('Members overdue', 'বকেয়া সদস্য')),
      sumOf('tasks_blocked', t('Tasks blocked by funds', 'অর্থের অভাবে আটকে থাকা কাজ')),
      sumOf('plan_approvals', t('Plans to approve', 'অনুমোদনের অপেক্ষায় পরিকল্পনা')),
      sumOf('replacement_approvals', t('Replacements to approve', 'অনুমোদনের অপেক্ষায় প্রতিস্থাপন')),
      sumOf('overrun_approvals', t('Overruns to approve', 'অনুমোদনের অপেক্ষায় অতিরিক্ত ব্যয়')),
      sumOf('decisions_due', t('Group decisions due', 'গ্রুপের সিদ্ধান্ত বাকি')),
      sumOf('reconciliation_differences', t('Reconciliation differences', 'মিলকরণের পার্থক্য')),
    ],
    groupBy: ['project_name'],
    orderBy: [{ expr: 'project_name', dir: 'asc' }],
  },
];

/** Reports a feature brings (they disappear with it); the rest belong to the module. */
export const FEATURE_REPORTS = {
  unit_sales: ['gh.land_sales'],
  planning: ['gh.budget_vs_actual', 'gh.progress'],
  funding: [
    'gh.collections',
    'gh.fund_statement',
    'gh.member_statement',
    'gh.reconciliation',
    'gh.collection_status',
  ],
  replacement: ['gh.defaulters', 'gh.settlement_register'],
  allocation: ['gh.allocation_register'],
} as const;

const kpi = (
  key: string,
  title: Text,
  report: string,
  value: string,
  link: string,
  x: number,
  y: number,
) => ({ key, type: 'kpi' as const, title, report, value, link, layout: { x, y, w: 3, h: 2 } });

/** The company's home in group housing (§12): pipeline, this month's collection, attention. */
export const companyDashboard: DashboardInput = {
  key: 'gh.company_home',
  label: t('Group housing overview', 'গ্রুপ হাউজিং সারসংক্ষেপ'),
  dateRange: 'this_month',
  refreshSeconds: 300,
  widgets: [
    // Pipeline (now, whatever the period).
    kpi(
      'acquiring',
      t('Lands acquiring', 'অধিগ্রহণে জমি'),
      'gh.pipeline',
      'acquiring',
      '/group-housing/unassigned',
      0,
      0,
    ),
    kpi(
      'selling',
      t('Lands selling units', 'ইউনিট বিক্রয়ে জমি'),
      'gh.pipeline',
      'selling',
      '/group-housing/unassigned',
      3,
      0,
    ),
    kpi(
      'groups',
      t('Groups forming', 'গঠনাধীন গ্রুপ'),
      'gh.pipeline',
      'groups',
      '/e/group_housing/group',
      6,
      0,
    ),
    kpi(
      'decisions',
      t('Groups deciding', 'সিদ্ধান্তের অপেক্ষায় গ্রুপ'),
      'gh.pipeline',
      'decisions',
      '/e/group_housing/group_decision',
      9,
      0,
    ),
    kpi(
      'projects',
      t('Projects in planning', 'পরিকল্পনায় প্রকল্প'),
      'gh.pipeline',
      'projects',
      '/group-housing/planning',
      0,
      2,
    ),
    kpi(
      'construction',
      t('Projects building', 'নির্মাণাধীন প্রকল্প'),
      'gh.pipeline',
      'construction',
      '/group-housing/execution',
      3,
      2,
    ),
    kpi(
      'allocation',
      t('Projects allocating', 'বরাদ্দে প্রকল্প'),
      'gh.pipeline',
      'allocation',
      '/group-housing/allocation',
      6,
      2,
    ),
    kpi(
      'closed',
      t('Projects closed', 'সমাপ্ত প্রকল্প'),
      'gh.pipeline',
      'closed',
      '/group-housing/projects',
      9,
      2,
    ),
    // This month's collection.
    kpi(
      'due',
      t('Installments due this month', 'এ মাসের প্রদেয় কিস্তি'),
      'gh.collection_status',
      'due_amount',
      '/group-housing/funding',
      0,
      4,
    ),
    kpi(
      'paid',
      t('Paid of this month', 'এ মাসের পরিশোধিত'),
      'gh.collection_status',
      'paid_amount',
      '/group-housing/funding',
      3,
      4,
    ),
    kpi(
      'still_due',
      t('Still due this month', 'এ মাসের বাকি'),
      'gh.collection_status',
      'still_due',
      '/group-housing/funding',
      6,
      4,
    ),
    kpi(
      'received',
      t('Deposits received', 'প্রাপ্ত জমা'),
      'gh.collection_status',
      'collected',
      '/group-housing/funding',
      9,
      4,
    ),
    {
      key: 'collection_by_project',
      type: 'chart',
      title: t('This month by project', 'প্রকল্প অনুযায়ী এ মাস'),
      report: 'gh.collection_status',
      link: '/group-housing/reports',
      layout: { x: 0, y: 6, w: 8, h: 4 },
    },
    {
      key: 'top_overdue',
      type: 'list',
      title: t('Most overdue members', 'সবচেয়ে বেশি বকেয়া সদস্য'),
      report: 'gh.defaulters',
      link: '/group-housing/reports',
      layout: { x: 8, y: 6, w: 4, h: 4 },
    },
    // Needs attention (now).
    kpi(
      'overdue_members',
      t('Members overdue', 'বকেয়া সদস্য'),
      'gh.needs_attention',
      'overdue_members',
      '/group-housing/replacement',
      0,
      10,
    ),
    kpi(
      'tasks_blocked',
      t('Tasks blocked by funds', 'অর্থের অভাবে আটকে থাকা কাজ'),
      'gh.needs_attention',
      'tasks_blocked',
      '/group-housing/execution',
      3,
      10,
    ),
    kpi(
      'plan_approvals',
      t('Plans to approve', 'অনুমোদনের অপেক্ষায় পরিকল্পনা'),
      'gh.needs_attention',
      'plan_approvals',
      '/group-housing/planning',
      6,
      10,
    ),
    kpi(
      'replacement_approvals',
      t('Replacements to approve', 'অনুমোদনের অপেক্ষায় প্রতিস্থাপন'),
      'gh.needs_attention',
      'replacement_approvals',
      '/group-housing/replacement',
      9,
      10,
    ),
    kpi(
      'overrun_approvals',
      t('Overruns to approve', 'অনুমোদনের অপেক্ষায় অতিরিক্ত ব্যয়'),
      'gh.needs_attention',
      'overrun_approvals',
      '/group-housing/execution',
      0,
      12,
    ),
    kpi(
      'decisions_due',
      t('Group decisions due', 'গ্রুপের সিদ্ধান্ত বাকি'),
      'gh.needs_attention',
      'decisions_due',
      '/e/group_housing/group_decision',
      3,
      12,
    ),
    kpi(
      'reconciliation',
      t('Reconciliation differences', 'মিলকরণের পার্থক্য'),
      'gh.needs_attention',
      'reconciliation_differences',
      '/group-housing/funding',
      6,
      12,
    ),
  ],
};
