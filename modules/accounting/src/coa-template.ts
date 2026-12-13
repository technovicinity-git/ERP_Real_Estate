// Chart of accounts templates (08-MODULES/accounting.md §1, P4-01). "Real Estate BD" is seeded
// for a new company: a developer's assets (land, construction WIP, units held for sale),
// customer receivables/advances (booking money, installments), landowner and contractor
// payables, BD taxes (VAT, AIT, TDS/VDS), sales by unit kind and the usual expenses. Codes are
// 4 digits; groups end in 00. Accounts are data: the client renames, adds and deactivates them.

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type ControlKind = 'none' | 'receivable' | 'payable' | 'advance';

export interface TemplateAccount {
  code: string;
  name: string;
  nameBn: string;
  type: AccountType;
  /** Parent code (absent = top level). */
  parent?: string;
  group?: boolean;
  control?: ControlKind;
  cashBank?: 'cash' | 'bank';
  costCenter?: boolean;
  /** Cash flow section (P4-07); default operating, equity financing. */
  cashFlow?: 'operating' | 'investing' | 'financing';
}

export interface CoaTemplate {
  key: string;
  name: { en: string; bn: string };
  accounts: TemplateAccount[];
  /** Default account mappings: mapping key → account code. */
  mappings: Record<string, string>;
}

const A = (
  code: string,
  name: string,
  nameBn: string,
  type: AccountType,
  parent: string | undefined,
  extra: Partial<TemplateAccount> = {},
): TemplateAccount => ({ code, name, nameBn, type, ...(parent ? { parent } : {}), ...extra });
const G = (code: string, name: string, nameBn: string, type: AccountType, parent?: string) =>
  A(code, name, nameBn, type, parent, { group: true });

export const REAL_ESTATE_BD: CoaTemplate = {
  key: 'real_estate_bd',
  name: { en: 'Real Estate BD', bn: 'রিয়েল এস্টেট বিডি' },
  accounts: [
    // ------------------------------------------------------------ assets
    G('1000', 'Assets', 'সম্পদ', 'asset'),
    G('1100', 'Current assets', 'চলতি সম্পদ', 'asset', '1000'),
    A('1101', 'Cash in hand', 'হাতে নগদ', 'asset', '1100', { cashBank: 'cash' }),
    A('1102', 'Petty cash', 'খুচরা নগদ', 'asset', '1100', { cashBank: 'cash' }),
    G('1110', 'Bank accounts', 'ব্যাংক হিসাব', 'asset', '1100'),
    A('1111', 'Bank — current account', 'ব্যাংক — চলতি হিসাব', 'asset', '1110', {
      cashBank: 'bank',
    }),
    A('1112', 'Bank — collection account', 'ব্যাংক — আদায় হিসাব', 'asset', '1110', {
      cashBank: 'bank',
    }),
    // Online payments wait here until the gateway settles them into the bank (P8-04).
    A('1113', 'Payment gateway clearing', 'পেমেন্ট গেটওয়ে ক্লিয়ারিং', 'asset', '1110', {
      cashBank: 'bank',
    }),
    G('1120', 'Receivables', 'প্রাপ্য', 'asset', '1100'),
    A('1121', 'Customer receivables', 'গ্রাহকের কাছে প্রাপ্য', 'asset', '1120', {
      control: 'receivable',
    }),
    A('1122', 'Installments receivable', 'প্রাপ্য কিস্তি', 'asset', '1120', { control: 'receivable' }),
    A('1123', 'Cheques in hand (PDC)', 'হাতে থাকা চেক (পিডিসি)', 'asset', '1120'),
    A('1124', 'Rent receivable', 'প্রাপ্য ভাড়া', 'asset', '1120', { control: 'receivable' }),
    A('1125', 'Land unit receivable', 'জমির ইউনিটের প্রাপ্য', 'asset', '1120', {
      control: 'receivable',
    }),
    G('1130', 'Advances and deposits', 'অগ্রিম ও জামানত', 'asset', '1100'),
    A('1131', 'Advance to suppliers', 'সরবরাহকারীকে অগ্রিম', 'asset', '1130', {
      control: 'advance',
    }),
    A('1132', 'Advance to contractors', 'ঠিকাদারকে অগ্রিম', 'asset', '1130', { control: 'advance' }),
    A(
      '1133',
      'Advance to landowners (signing money)',
      'জমির মালিককে অগ্রিম (সাইনিং মানি)',
      'asset',
      '1130',
      { control: 'advance' },
    ),
    A('1134', 'Staff advances', 'কর্মীদের অগ্রিম', 'asset', '1130', { control: 'advance' }),
    A('1135', 'Security deposits', 'জামানত', 'asset', '1130'),
    A('1136', 'Advance income tax (AIT)', 'অগ্রিম আয়কর (এআইটি)', 'asset', '1130'),
    A('1137', 'VAT current account', 'ভ্যাট চলতি হিসাব', 'asset', '1130'),
    G('1140', 'Inventories', 'মজুদ', 'asset', '1100'),
    A('1141', 'Construction materials', 'নির্মাণ সামগ্রী', 'asset', '1140', { costCenter: true }),
    A('1142', 'Construction work in progress', 'চলমান নির্মাণ কাজ', 'asset', '1140', {
      costCenter: true,
    }),
    A('1143', 'Completed units held for sale', 'বিক্রয়ের জন্য প্রস্তুত ইউনিট', 'asset', '1140', {
      costCenter: true,
    }),
    A('1144', 'Land held for development', 'উন্নয়নের জন্য জমি', 'asset', '1140', {
      costCenter: true,
    }),
    G('1200', 'Non-current assets', 'অচলতি সম্পদ', 'asset', '1000'),
    A('1201', 'Land and land development', 'জমি ও ভূমি উন্নয়ন', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    G('1210', 'Property, plant and equipment', 'স্থাবর সম্পত্তি ও সরঞ্জাম', 'asset', '1200'),
    A('1211', 'Office equipment', 'অফিস সরঞ্জাম', 'asset', '1210', { cashFlow: 'investing' }),
    A('1212', 'Vehicles', 'যানবাহন', 'asset', '1210', { cashFlow: 'investing' }),
    A('1213', 'Furniture and fixtures', 'আসবাবপত্র', 'asset', '1210', { cashFlow: 'investing' }),
    A('1214', 'Construction equipment', 'নির্মাণ যন্ত্রপাতি', 'asset', '1210', {
      cashFlow: 'investing',
    }),
    A('1219', 'Accumulated depreciation', 'পুঞ্জীভূত অবচয়', 'asset', '1210'),
    A('1220', 'Long-term investments', 'দীর্ঘমেয়াদি বিনিয়োগ', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    // ------------------------------------------------------------ liabilities
    G('2000', 'Liabilities', 'দায়', 'liability'),
    G('2100', 'Current liabilities', 'চলতি দায়', 'liability', '2000'),
    A('2101', 'Supplier payables', 'সরবরাহকারীর পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    A('2102', 'Contractor payables', 'ঠিকাদারের পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    A('2103', 'Landowner payables', 'জমির মালিকের পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    A('2104', 'Agent commission payable', 'এজেন্টের কমিশন পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    A('2105', 'Retention money payable', 'জামানত (রিটেনশন) পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    A('2106', 'Refunds payable to customers', 'গ্রাহকদের ফেরতযোগ্য', 'liability', '2100', {
      control: 'payable',
    }),
    A('2107', 'Tenant security deposits', 'ভাড়াটিয়ার জামানত', 'liability', '2100'),
    A(
      '2108',
      'Goods received not billed (GRN clearing)',
      'গৃহীত পণ্য, বিল হয়নি (জিআরএন ক্লিয়ারিং)',
      'liability',
      '2100',
    ),
    A('2109', 'Contractor security money', 'ঠিকাদারের জামানত', 'liability', '2100', {
      control: 'payable',
    }),
    G('2110', 'Customer advances', 'গ্রাহকের অগ্রিম', 'liability', '2100'),
    A('2111', 'Booking money received', 'প্রাপ্ত বুকিং মানি', 'liability', '2110', {
      control: 'advance',
    }),
    A('2112', 'Installments received in advance', 'অগ্রিম প্রাপ্ত কিস্তি', 'liability', '2110', {
      control: 'advance',
    }),
    G('2120', 'Duties and taxes', 'শুল্ক ও কর', 'liability', '2100'),
    A('2121', 'VAT payable', 'প্রদেয় ভ্যাট', 'liability', '2120'),
    A('2122', 'Tax deducted at source (TDS) payable', 'উৎসে কর্তিত কর প্রদেয়', 'liability', '2120'),
    A('2123', 'VAT deducted at source (VDS) payable', 'উৎসে কর্তিত ভ্যাট প্রদেয়', 'liability', '2120'),
    A('2124', 'Income tax payable', 'প্রদেয় আয়কর', 'liability', '2120'),
    G('2130', 'Accrued expenses', 'বকেয়া খরচ', 'liability', '2100'),
    A('2131', 'Salaries payable', 'প্রদেয় বেতন', 'liability', '2130'),
    A('2132', 'Utilities payable', 'প্রদেয় ইউটিলিটি বিল', 'liability', '2130'),
    A('2133', 'Provident fund payable', 'প্রদেয় ভবিষ্য তহবিল', 'liability', '2130'),
    A('2140', 'Short-term bank loans', 'স্বল্পমেয়াদি ব্যাংক ঋণ', 'liability', '2100', {
      cashFlow: 'financing',
    }),
    G('2200', 'Non-current liabilities', 'অচলতি দায়', 'liability', '2000'),
    A('2201', 'Long-term bank loans', 'দীর্ঘমেয়াদি ব্যাংক ঋণ', 'liability', '2200', {
      cashFlow: 'financing',
    }),
    A('2202', 'Loans from directors', 'পরিচালকদের ঋণ', 'liability', '2200', {
      cashFlow: 'financing',
    }),
    // ------------------------------------------------------------ equity
    G('3000', 'Equity', 'মালিকানা স্বত্ব', 'equity'),
    A('3101', 'Share capital', 'শেয়ার মূলধন', 'equity', '3000'),
    A('3102', 'Retained earnings', 'সংরক্ষিত আয়', 'equity', '3000'),
    A('3103', "Directors' current account", 'পরিচালকদের চলতি হিসাব', 'equity', '3000'),
    A('3104', 'Opening balance adjustment', 'প্রারম্ভিক জের সমন্বয়', 'equity', '3000'),
    // ------------------------------------------------------------ income
    G('4000', 'Income', 'আয়', 'income'),
    G('4100', 'Sales revenue', 'বিক্রয় আয়', 'income', '4000'),
    A('4101', 'Apartment sales', 'অ্যাপার্টমেন্ট বিক্রয়', 'income', '4100', { costCenter: true }),
    A('4102', 'Plot sales', 'প্লট বিক্রয়', 'income', '4100', { costCenter: true }),
    A('4103', 'Commercial space sales', 'বাণিজ্যিক স্পেস বিক্রয়', 'income', '4100', {
      costCenter: true,
    }),
    A('4104', 'Car parking sales', 'কার পার্কিং বিক্রয়', 'income', '4100', { costCenter: true }),
    A('4105', 'Land unit sales', 'জমির ইউনিট বিক্রয়', 'income', '4100', { costCenter: true }),
    A('4106', 'Sales of goods and services', 'পণ্য ও সেবা বিক্রয়', 'income', '4100'),
    G('4200', 'Other income', 'অন্যান্য আয়', 'income', '4000'),
    A('4201', 'Rental income', 'ভাড়া আয়', 'income', '4200'),
    A('4202', 'Late payment fees', 'বিলম্ব ফি', 'income', '4200'),
    A('4203', 'Transfer fees', 'হস্তান্তর ফি', 'income', '4200'),
    A('4204', 'Cancellation charges forfeited', 'বাতিলকরণ চার্জ', 'income', '4200'),
    A('4205', 'Interest income', 'সুদ আয়', 'income', '4200'),
    A('4206', 'Miscellaneous income', 'বিবিধ আয়', 'income', '4200'),
    A('4207', 'Gain or loss on disposal of assets', 'সম্পদ বিক্রয়ে লাভ বা ক্ষতি', 'income', '4200'),
    A('4208', 'Service charge income', 'সার্ভিস চার্জ আয়', 'income', '4200'),
    // ------------------------------------------------------------ expenses
    G('5000', 'Expenses', 'ব্যয়', 'expense'),
    G('5100', 'Cost of sales', 'বিক্রীত পণ্যের ব্যয়', 'expense', '5000'),
    A('5101', 'Cost of units sold', 'বিক্রীত ইউনিটের ব্যয়', 'expense', '5100', { costCenter: true }),
    A('5102', 'Land cost', 'জমির ব্যয়', 'expense', '5100', { costCenter: true }),
    A('5103', 'Construction materials consumed', 'ব্যবহৃত নির্মাণ সামগ্রী', 'expense', '5100', {
      costCenter: true,
    }),
    A('5104', 'Contractor and labour charges', 'ঠিকাদার ও শ্রমিক খরচ', 'expense', '5100', {
      costCenter: true,
    }),
    A('5105', 'Design and approval (RAJUK) fees', 'নকশা ও অনুমোদন (রাজউক) ফি', 'expense', '5100', {
      costCenter: true,
    }),
    A('5106', 'Group project support', 'গ্রুপ প্রকল্পে সহায়তা', 'expense', '5100'),
    A('5107', 'Purchase price difference', 'ক্রয়মূল্যের পার্থক্য', 'expense', '5100', {
      costCenter: true,
    }),
    A('5108', 'Stock shortage and excess', 'মজুদের ঘাটতি ও বাড়তি', 'expense', '5100', {
      costCenter: true,
    }),
    A('5109', 'Cost of goods sold', 'বিক্রীত পণ্যের ক্রয়মূল্য', 'expense', '5100', {
      costCenter: true,
    }),
    G('5200', 'Administrative expenses', 'প্রশাসনিক ব্যয়', 'expense', '5000'),
    A('5201', 'Salaries and allowances', 'বেতন ও ভাতা', 'expense', '5200'),
    A('5202', 'Office rent', 'অফিস ভাড়া', 'expense', '5200'),
    A('5203', 'Electricity', 'বিদ্যুৎ বিল', 'expense', '5200', { costCenter: true }),
    A('5204', 'Water and gas', 'পানি ও গ্যাস', 'expense', '5200'),
    A('5205', 'Telephone and internet', 'টেলিফোন ও ইন্টারনেট', 'expense', '5200'),
    A('5206', 'Printing and stationery', 'মুদ্রণ ও স্টেশনারি', 'expense', '5200'),
    A('5207', 'Travel and conveyance', 'যাতায়াত ও ভ্রমণ', 'expense', '5200'),
    A('5208', 'Repairs and maintenance', 'মেরামত ও রক্ষণাবেক্ষণ', 'expense', '5200'),
    A('5209', 'Legal and professional fees', 'আইন ও পেশাগত ফি', 'expense', '5200'),
    A('5210', 'Registration and mutation expenses', 'রেজিস্ট্রেশন ও নামজারি খরচ', 'expense', '5200', {
      costCenter: true,
    }),
    A(
      '5211',
      'Company’s provident fund contribution',
      'কোম্পানির ভবিষ্য তহবিল অবদান',
      'expense',
      '5200',
    ),
    G('5300', 'Selling and marketing expenses', 'বিক্রয় ও বিপণন ব্যয়', 'expense', '5000'),
    A('5301', 'Advertisement', 'বিজ্ঞাপন', 'expense', '5300'),
    A('5302', 'Sales commission', 'বিক্রয় কমিশন', 'expense', '5300', { costCenter: true }),
    A('5303', 'Sales promotion and events', 'বিক্রয় প্রচার ও অনুষ্ঠান', 'expense', '5300'),
    G('5400', 'Financial expenses', 'আর্থিক ব্যয়', 'expense', '5000'),
    A('5401', 'Bank charges', 'ব্যাংক চার্জ', 'expense', '5400'),
    A('5402', 'Interest on loans', 'ঋণের সুদ', 'expense', '5400'),
    A(
      '5403',
      'Project support paid to joint accounts',
      'যৌথ হিসাবে প্রকল্প সহায়তা',
      'expense',
      '5400',
    ),
    A('5501', 'Depreciation', 'অবচয়', 'expense', '5000'),
    A('5601', 'Income tax expense', 'আয়কর ব্যয়', 'expense', '5000'),
  ],
  mappings: {
    'acc.cash': '1101',
    'acc.bank': '1111',
    'acc.retained_earnings': '3102',
    'acc.opening_balance': '3104',
    'acc.bank_charges': '5401',
    'acc.interbook_clearing': '5403',
    'acc.cheques_in_hand': '1123',
    'acc.asset_disposal': '4207',
    're.customer_receivable': '1122',
    're.booking_money': '2111',
    're.customer_advance': '2112',
    're.cheques_in_hand': '1123',
    're.refund_payable': '2106',
    're.sales_apartment': '4101',
    're.sales_plot': '4102',
    're.late_fee_income': '4202',
    're.transfer_fee_income': '4203',
    're.cancellation_income': '4204',
    're.landowner_payable': '2103',
    're.agent_commission_payable': '2104',
    're.commission_expense': '5302',
    're.rent_receivable': '1124',
    're.rent_income': '4201',
    're.service_charge_income': '4208',
    're.security_deposit_held': '2107',
    're.vat_output': '2121',
    'pay.gateway_clearing': '1113',
    'pay.gateway_charges': '5401',
    'inv.stock': '1141',
    'inv.project_wip': '1142',
    'inv.stock_adjustment': '5108',
    'pur.grn_clearing': '2108',
    'pur.purchase_expense': '5103',
    'pur.price_variance': '5107',
    'pur.vat_input': '1137',
    'pur.vds_payable': '2123',
    'pur.tds_payable': '2122',
    'pur.supplier_payable': '2101',
    'pur.contractor_payable': '2102',
    'pur.retention_payable': '2105',
    'pur.security_money': '2109',
    'pur.contractor_advance': '1132',
    'gh.land_receivable': '1125',
    'gh.land_sales': '4105',
    'gh.land_inventory': '1144',
    'gh.land_cost': '5102',
    'gh.project_support': '5106',
    'hr.salary_expense': '5201',
    'hr.salary_payable': '2131',
    'hr.tax_payable': '2122',
    'hr.pf_expense': '5211',
    'hr.pf_payable': '2133',
    'hr.staff_advances': '1134',
    'sal.receivable': '1121',
    'sal.revenue': '4106',
    'sal.vat_output': '2121',
    'bd.vds_payable': '2123',
    'bd.tds_payable': '2122',
    'sal.cogs': '5109',
    'sal.vds_receivable': '1137',
    'sal.ait_receivable': '1136',
  },
};

/**
 * "Project Joint Account" (accounting.md §1.1, P5b-01): the chart of a fund book — the members'
 * money held for a group project. Member deposits are a liability (members are party
 * sub-ledgers of 2201 = the member ledger); construction work in progress by BOQ category;
 * the developer company's money comes in as a contribution (3101), never as income.
 */
export const PROJECT_JOINT_ACCOUNT: CoaTemplate = {
  key: 'project_joint_account',
  name: { en: 'Project Joint Account', bn: 'প্রকল্প যৌথ হিসাব' },
  accounts: [
    G('1000', 'Assets', 'সম্পদ', 'asset'),
    G('1100', 'Current assets', 'চলতি সম্পদ', 'asset', '1000'),
    A('1101', 'Cash in hand', 'হাতে নগদ', 'asset', '1100', { cashBank: 'cash' }),
    G('1110', 'Bank accounts', 'ব্যাংক হিসাব', 'asset', '1100'),
    A('1111', 'Joint account — bank', 'যৌথ হিসাব — ব্যাংক', 'asset', '1110', { cashBank: 'bank' }),
    G('1120', 'Receivables', 'প্রাপ্য', 'asset', '1100'),
    A('1121', 'Member installments receivable', 'সদস্যদের প্রাপ্য কিস্তি', 'asset', '1120', {
      control: 'receivable',
    }),
    A('1122', 'Cheques in hand (PDC)', 'হাতে থাকা চেক (পিডিসি)', 'asset', '1120'),
    A('1123', 'Advance to contractors', 'ঠিকাদারকে অগ্রিম', 'asset', '1120', { control: 'advance' }),
    G('1200', 'Construction work in progress', 'চলমান নির্মাণ কাজ', 'asset', '1000'),
    A('1201', 'Piling and foundation', 'পাইলিং ও ভিত্তি', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    A('1202', 'Structure', 'কাঠামো', 'asset', '1200', { cashFlow: 'investing' }),
    A('1203', 'Finishing', 'ফিনিশিং', 'asset', '1200', { cashFlow: 'investing' }),
    A('1204', 'Lift and generator', 'লিফট ও জেনারেটর', 'asset', '1200', { cashFlow: 'investing' }),
    A('1205', 'Amenities and utilities', 'সুযোগ-সুবিধা ও ইউটিলিটি', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    A('1206', 'Design and approval fees', 'নকশা ও অনুমোদন ফি', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    A('1209', 'Other construction costs', 'অন্যান্য নির্মাণ ব্যয়', 'asset', '1200', {
      cashFlow: 'investing',
    }),
    G('2000', 'Liabilities', 'দায়', 'liability'),
    G('2100', 'Current liabilities', 'চলতি দায়', 'liability', '2000'),
    A(
      '2101',
      'Supplier and contractor payables',
      'সরবরাহকারী ও ঠিকাদারের পাওনা',
      'liability',
      '2100',
      {
        control: 'payable',
      },
    ),
    A('2102', 'Refunds payable to members', 'সদস্যদের ফেরতযোগ্য', 'liability', '2100', {
      control: 'payable',
    }),
    A('2103', 'Retention money payable', 'জামানত (রিটেনশন) পাওনা', 'liability', '2100', {
      control: 'payable',
    }),
    G('2200', 'Member deposits', 'সদস্যদের জমা', 'liability', '2000'),
    A('2201', 'Member deposits (member ledger)', 'সদস্যদের জমা (সদস্য খতিয়ান)', 'liability', '2200', {
      control: 'advance',
    }),
    G('3000', 'Fund equity', 'তহবিল', 'equity'),
    A(
      '3101',
      'Contributions from the developer company',
      'ডেভেলপার কোম্পানির অবদান',
      'equity',
      '3000',
    ),
    A('3102', 'Contingency reserve', 'আকস্মিক ব্যয় সংরক্ষণ', 'equity', '3000'),
    A('3103', 'Accumulated surplus', 'পুঞ্জীভূত উদ্বৃত্ত', 'equity', '3000'),
    A('3104', 'Opening balance adjustment', 'প্রারম্ভিক জের সমন্বয়', 'equity', '3000'),
    G('4000', 'Fund income', 'তহবিলের আয়', 'income'),
    A(
      '4101',
      'Forfeitures from replaced members',
      'প্রতিস্থাপিত সদস্যদের বাজেয়াপ্ত অর্থ',
      'income',
      '4000',
    ),
    A('4102', 'Bank interest', 'ব্যাংক সুদ', 'income', '4000'),
    A('4103', 'Other income', 'অন্যান্য আয়', 'income', '4000'),
    G('5000', 'Fund expenses', 'তহবিলের ব্যয়', 'expense'),
    A('5101', 'Bank charges', 'ব্যাংক চার্জ', 'expense', '5000'),
    A('5102', 'Project administration', 'প্রকল্প প্রশাসন', 'expense', '5000'),
  ],
  mappings: {
    'acc.cash': '1101',
    'acc.bank': '1111',
    'acc.retained_earnings': '3103',
    'acc.opening_balance': '3104',
    'acc.bank_charges': '5101',
    'acc.cheques_in_hand': '1122',
    'acc.interbook_clearing': '3101',
    'gh.member_deposits': '2201',
    'gh.member_receivable': '1121',
    'gh.construction_wip': '1209',
    'gh.wip_piling': '1201',
    'gh.wip_structure': '1202',
    'gh.wip_finishing': '1203',
    'gh.wip_lift_generator': '1204',
    'gh.wip_amenities': '1205',
    'gh.wip_design': '1206',
    'gh.contractor_payable': '2101',
    'gh.refund_payable': '2102',
    'gh.forfeiture_income': '4101',
    'gh.contingency_reserve': '3102',
  },
};

export const COA_TEMPLATES: readonly CoaTemplate[] = [REAL_ESTATE_BD, PROJECT_JOINT_ACCOUNT];
