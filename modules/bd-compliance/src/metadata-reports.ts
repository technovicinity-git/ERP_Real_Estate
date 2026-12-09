// BD compliance reports (P8-03). Each reads the vendor view `rpt_bd_withholdings` of migration
// 0000; rows are limited by the grant of the register (`bd.withholding.read`). Access to each
// report is `report.<key>`.
import type { ReportDefinitionInput } from '@nexus/core-metadata';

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
const date = (key: string, label: Text) => col(key, label, { format: 'date' as const });
const view = (sqlView: string) => ({ sqlView, scope: { permission: 'bd.withholding.read' } });
const params = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
  {
    key: 'supplier',
    type: 'lookup' as const,
    label: t('Supplier', 'সরবরাহকারী'),
    lookupEntity: 'core_admin.party',
  },
];
const filters = [
  { field: 'source_date', op: 'gte' as const, param: 'from' },
  { field: 'source_date', op: 'lte' as const, param: 'to' },
  { field: 'party_id', op: 'eq' as const, param: 'supplier' },
];
const CATEGORY = 'bd_compliance';

export const bdReports: ReportDefinitionInput[] = [
  {
    key: 'bd.withholding_register',
    label: t('VDS and TDS register', 'ভিডিএস ও টিডিএস রেজিস্টার'),
    description: t(
      'What was withheld from suppliers on posted bills in the period, with the challan that deposited it and the certificate issued.',
      'সময়কালে পোস্টকৃত বিলে সরবরাহকারীর কাছ থেকে যা কর্তন করা হয়েছে, যে চালানে জমা হয়েছে এবং জারিকৃত সনদসহ।',
    ),
    category: CATEGORY,
    source: view('rpt_bd_withholdings'),
    columns: [
      date('source_date', t('Date', 'তারিখ')),
      col('kind', t('Deduction', 'কর্তন')),
      col('source_doc_no', t('Bill', 'বিল')),
      col('party_name', t('Supplier', 'সরবরাহকারী')),
      col('party_tin', t('TIN', 'টিআইএন')),
      col('party_bin', t('BIN', 'বিআইএন')),
      money('base_amount', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
      money('amount', t('Withheld', 'কর্তিত')),
      col('challan_no', t('Challan', 'চালান')),
      date('deposit_date', t('Deposited', 'জমা')),
      col('certificate_no', t('Certificate', 'সনদ')),
    ],
    params,
    filters,
    orderBy: [
      { expr: 'source_date', dir: 'asc' },
      { expr: 'source_doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'bd.withholding_payable',
    label: t('VDS and TDS not yet deposited', 'জমা না হওয়া ভিডিএস ও টিডিএস'),
    description: t(
      'Deductions still to be deposited to the government, oldest first, by supplier.',
      'সরকারি কোষাগারে জমা দিতে বাকি কর্তন, পুরনোটি আগে, সরবরাহকারী অনুযায়ী।',
    ),
    category: CATEGORY,
    source: view('rpt_bd_withholdings_open'),
    columns: [
      date('source_date', t('Date', 'তারিখ')),
      col('kind', t('Deduction', 'কর্তন')),
      col('source_doc_no', t('Bill', 'বিল')),
      col('party_name', t('Supplier', 'সরবরাহকারী')),
      money('amount', t('To deposit', 'জমা দিতে হবে')),
    ],
    params,
    filters,
    orderBy: [{ expr: 'source_date', dir: 'asc' }],
  },
];
