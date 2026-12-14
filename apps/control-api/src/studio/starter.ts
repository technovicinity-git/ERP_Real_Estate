// Built-in Studio starter templates (docs/04 §3.4, P9-10): "Apartment Developer BD" and "Plot
// Developer BD". Each is a list of overlay operations appended to an instance's draft — Bangladesh
// policy defaults (settings), role templates the runtime turns into roles (09 §2.2), and field
// defaults for the kind of stock the client sells. They pair with the selection presets of the
// same name (`PRESET_DEFINITIONS[].starterTemplate`) and are validated against that selection's
// metadata and permission catalog in test/unit/starter-templates.test.ts. Everything here is a
// starting point: the Studio edits or removes any operation before publishing.
import type { OverlayOperation } from '@nexus/core-metadata';

type Scope = 'own' | 'team' | 'branch' | 'project' | 'company' | 'all';
type Grant = { key: string; scope: Scope };

export interface BuiltInTemplate {
  key: string;
  name: { en: string; bn: string };
  description: { en: string; bn: string };
  /** The selection preset this template configures (`PRESET_DEFINITIONS`). */
  preset: string;
  operations: OverlayOperation[];
}

const grants = (scope: Scope, ...keys: string[]): Grant[] => keys.map((key) => ({ key, scope }));

const role = (
  key: string,
  label: { en: string; bn: string },
  description: { en: string; bn: string },
  list: Grant[],
): OverlayOperation => ({
  op: 'putRoleTemplate',
  roleTemplate: { key, label, description, grants: list, fieldAccess: [] },
});

const setting = (key: string, value: unknown): OverlayOperation => ({
  op: 'setSetting',
  key,
  value,
});

// ------------------------------------------------------------------ shared role templates

/** Reads across sales, collections and accounts — management and auditors. */
const READS = [
  'core.party.read',
  'core.cost_center.read',
  're.project.read',
  're.unit.read',
  're.price_list.read',
  're.hold.read',
  're.booking.read',
  're.payment_plan.read',
  're.sale.read',
  're.collection.read',
  're.registration.read',
  're.handover.read',
  're.waiver.read',
  're.cancellation.read',
  're.transfer.read',
  're.commission.read',
  'crm.lead.read',
  'crm.source.read',
  'acc.account.read',
  'acc.voucher.read',
  'acc.period.read',
  'acc.bank.read',
  'acc.cheque.read',
  'acc.budget.read',
  'bd.vat_rate.read',
  'bd.withholding_rate.read',
  'bd.tax_profile.read',
  'bd.withholding.read',
  'bd.tax_deposit.read',
  'bd.certificate.read',
];

const salesExecutive = role(
  'sales_executive',
  { en: 'Sales executive', bn: 'বিক্রয় নির্বাহী' },
  {
    en: 'Leads, unit holds and bookings; sees only their own leads and bookings.',
    bn: 'লিড, ইউনিট হোল্ড ও বুকিং; শুধু নিজের লিড ও বুকিং দেখেন।',
  },
  [
    ...grants('own', 'crm.lead.read', 'crm.lead.create', 'crm.lead.update', 'crm.lead.convert'),
    ...grants('own', 're.booking.read', 're.booking.create', 're.booking.print', 're.sale.read'),
    ...grants(
      'company',
      'crm.source.read',
      'core.party.read',
      'core.party.create',
      'core.party.update',
      'core.file.upload',
      're.project.read',
      're.unit.read',
      're.price_list.read',
      're.payment_plan.read',
      're.hold.read',
      're.hold.create',
      're.hold.release',
      'wf.booking.confirm',
      'report.re.unit_availability',
      'report.re.booking_register',
      'menu.home.dashboard',
      'menu.crm.leads',
      'menu.masters.parties',
      'menu.re.projects',
      'menu.re.units',
      'menu.re.price_lists',
      'menu.re.holds',
      'menu.re.bookings',
      'menu.re.payment_plans',
      'menu.re.sales',
    ),
  ],
);

const collectionOfficer = role(
  'collection_officer',
  { en: 'Collection officer', bn: 'আদায় কর্মকর্তা' },
  {
    en: 'Money receipts, cheques and dues follow-up; asks for waivers.',
    bn: 'মানি রিসিপ্ট, চেক ও বকেয়া আদায়; মওকুফের অনুরোধ করেন।',
  },
  grants(
    'company',
    'core.party.read',
    'core.file.upload',
    're.project.read',
    're.unit.read',
    're.sale.read',
    're.sale.remind',
    're.sale.print',
    're.collection.read',
    're.collection.create',
    're.collection.allocate',
    're.collection.clear',
    're.collection.bounce',
    're.collection.export',
    're.collection.print',
    're.waiver.read',
    're.waiver.create',
    'acc.cheque.read',
    'report.re.collection_register',
    'report.re.collection_by_month',
    'report.re.collection_by_mode',
    'report.re.dues_aging',
    'report.re.collection_forecast',
    'report.re.customer_statement',
    'report.re.cheque_register',
    'print.money_receipt',
    'print.customer_statement',
    'menu.home.dashboard',
    'menu.re.sales',
    'menu.re.collections',
    'menu.rpt.collections',
  ),
);

const accountant = role(
  'accountant',
  { en: 'Accountant', bn: 'হিসাবরক্ষক' },
  {
    en: 'Vouchers, banks, cheques, tax and accounts reports; posting needs another person’s approval.',
    bn: 'ভাউচার, ব্যাংক, চেক, কর ও হিসাবের রিপোর্ট; পোস্টিং অন্য কারও অনুমোদনে।',
  },
  [
    ...grants(
      'company',
      'core.party.read',
      'core.party.create',
      'core.party.update',
      'core.cost_center.read',
      'core.file.upload',
      'acc.account.*',
      'acc.voucher.read',
      'acc.voucher.create',
      'acc.voucher.update',
      'acc.voucher.delete',
      'acc.voucher.export',
      'acc.voucher.print',
      'acc.inter_book_transfer.read',
      'acc.inter_book_transfer.create',
      'acc.period.read',
      'acc.bank.*',
      'acc.cheque.*',
      'acc.report.*',
      'acc.budget.read',
      'bd.*',
      're.sale.read',
      're.collection.read',
      're.collection.clear',
      're.collection.bounce',
      're.cancellation.read',
      're.cancellation.refund',
      're.commission.read',
      'wf.voucher.submit',
      'wf.bd_tax_deposit.post',
      'wf.bd_certificate.issue',
      'report.acc.*',
      'report.bd.*',
      'report.re.collection_register',
      'report.re.cheque_register',
      'report.re.commission_payable',
      'print.bd_certificate',
      'menu.home.dashboard',
      'menu.masters.parties',
      'menu.masters.cost_centers',
      'menu.acc.*',
      'menu.bd.*',
      'menu.re.collections',
    ),
  ],
);

const management = role(
  'management',
  { en: 'Management', bn: 'ব্যবস্থাপনা' },
  {
    en: 'Sees everything, approves discounts, cancellations, handovers, vouchers and budgets.',
    bn: 'সব দেখেন; ছাড়, বাতিল, হস্তান্তর, ভাউচার ও বাজেট অনুমোদন করেন।',
  },
  grants(
    'all',
    ...READS,
    're.booking.approve',
    're.cancellation.approve',
    're.handover.approve',
    're.commission.approve',
    'acc.voucher.approve',
    'acc.voucher.post',
    'acc.budget.approve',
    'acc.report.*',
    're.report.*',
    'rpt.report.read',
    'rpt.report.export',
    'rpt.report.print',
    'core.audit.read',
    'wf.*',
    'report.*',
    'dashboard.*',
    'print.*',
    'menu.*',
  ),
);

const auditor = role(
  'auditor',
  { en: 'Auditor (read only)', bn: 'নিরীক্ষক (শুধু দেখা)' },
  {
    en: 'Reads and exports records, reports and the audit log; changes nothing.',
    bn: 'রেকর্ড, রিপোর্ট ও অডিট লগ দেখেন ও এক্সপোর্ট করেন; কিছু বদলান না।',
  },
  grants(
    'all',
    ...READS,
    'acc.voucher.export',
    'acc.report.*',
    're.report.*',
    're.collection.export',
    're.sale.export',
    'rpt.report.read',
    'rpt.report.export',
    'core.audit.read',
    'core.audit.export',
    'report.*',
    'dashboard.*',
    'menu.*',
  ),
);

const projectManager = (extra: string[]) =>
  role(
    'project_manager',
    { en: 'Project manager', bn: 'প্রকল্প ব্যবস্থাপক' },
    {
      en: 'Projects and units, handover and registration, budgets against actuals.',
      bn: 'প্রকল্প ও ইউনিট, হস্তান্তর ও রেজিস্ট্রেশন, বাজেট বনাম খরচ।',
    },
    grants(
      'project',
      'core.party.read',
      'core.file.upload',
      're.project.read',
      're.project.update',
      're.project.print',
      're.unit.read',
      're.unit.write',
      're.unit.block',
      're.price_list.read',
      're.sale.read',
      're.registration.*',
      're.handover.read',
      're.handover.create',
      're.handover.update',
      're.handover.print',
      'wf.handover.complete',
      'acc.budget.read',
      're.report.read',
      'report.re.unit_availability',
      'report.re.registration_handover',
      'print.handover_letter',
      'menu.home.dashboard',
      'menu.re.projects',
      'menu.re.units',
      ...extra,
    ),
  );

// ------------------------------------------------------------------ templates

const apartment: BuiltInTemplate = {
  key: 'apartment_developer_bd',
  name: { en: 'Apartment Developer BD', bn: 'অ্যাপার্টমেন্ট ডেভেলপার (বাংলাদেশ)' },
  description: {
    en: 'Flats in buildings with landowner (joint-venture) shares: late fee 2% a month after 7 days, cheque bounce charge, transfer fee, revenue on handover, six roles.',
    bn: 'জমির মালিকের অংশসহ ভবনের ফ্ল্যাট: ৭ দিন পর মাসে ২% বিলম্ব ফি, চেক ফেরত চার্জ, হস্তান্তর ফি, হস্তান্তরে আয়, ছয়টি রোল।',
  },
  preset: 'apartment_developer',
  operations: [
    setting('real_estate.late_fee_method', 'percent_per_month'),
    setting('real_estate.late_fee_rate', '2'),
    setting('real_estate.late_fee_grace_days', 7),
    setting('real_estate.late_fee_cap_percent', '10'),
    setting('real_estate.cheque_bounce_charge', '500.00'),
    setting('real_estate.transfer_fee', '50000.00'),
    setting('real_estate.cancellation_admin_fee', '25000.00'),
    setting('real_estate.forfeiture_percent', '10'),
    setting('real_estate.revenue_recognition', 'on_handover'),
    setting('real_estate.reminder_days_before', 7),
    setting('bd_compliance.property_vat', 'added'),
    // Flats: plot-only measurements off the unit form and list.
    { op: 'hideField', entity: 'real_estate.unit', field: 'size_katha' },
    { op: 'hideField', entity: 'real_estate.unit', field: 'road_width_ft' },
    salesExecutive,
    collectionOfficer,
    accountant,
    projectManager([
      're.construction.*',
      're.landowner.read',
      'report.re.budget_vs_actual',
      'report.re.landowner_allocation',
      'menu.re.construction',
      'menu.re.landowners',
    ]),
    management,
    auditor,
  ],
};

const plot: BuiltInTemplate = {
  key: 'plot_developer_bd',
  name: { en: 'Plot Developer BD', bn: 'প্লট ডেভেলপার (বাংলাদেশ)' },
  description: {
    en: 'Land plots in blocks sold by the katha, with land acquisition: plot defaults, building = block, revenue on deed registration, longer holds, seven roles including a land officer.',
    bn: 'ব্লকে কাঠা হিসেবে বিক্রি হওয়া প্লট ও জমি অধিগ্রহণ: প্লটের ডিফল্ট, ভবন = ব্লক, দলিল রেজিস্ট্রেশনে আয়, দীর্ঘ হোল্ড, জমি কর্মকর্তাসহ সাতটি রোল।',
  },
  preset: 'plot_developer',
  operations: [
    setting('real_estate.hold_hours', 72),
    setting('real_estate.late_fee_method', 'percent_per_month'),
    setting('real_estate.late_fee_rate', '2'),
    setting('real_estate.late_fee_grace_days', 7),
    setting('real_estate.late_fee_cap_percent', '10'),
    setting('real_estate.cheque_bounce_charge', '500.00'),
    setting('real_estate.transfer_fee', '25000.00'),
    setting('real_estate.cancellation_admin_fee', '10000.00'),
    setting('real_estate.forfeiture_percent', '10'),
    setting('real_estate.revenue_recognition', 'on_registration'),
    setting('real_estate.reminder_days_before', 7),
    setting('bd_compliance.property_vat', 'added'),
    // Plot projects: plots by default, a building is a block, no floors or flat details.
    {
      op: 'patchField',
      entity: 'real_estate.project',
      field: 'project_type',
      patch: { default: 'plot' },
    },
    {
      op: 'patchField',
      entity: 'real_estate.unit',
      field: 'unit_type',
      patch: { default: 'plot' },
    },
    {
      op: 'patchEntity',
      entity: 'real_estate.unit',
      patch: { label: { en: 'Plot', bn: 'প্লট' }, labelPlural: { en: 'Plots', bn: 'প্লট' } },
    },
    {
      op: 'patchEntity',
      entity: 'real_estate.building',
      patch: { label: { en: 'Block', bn: 'ব্লক' }, labelPlural: { en: 'Blocks', bn: 'ব্লক' } },
    },
    {
      op: 'patchField',
      entity: 'real_estate.unit',
      field: 'building_id',
      patch: { label: { en: 'Block', bn: 'ব্লক' } },
    },
    ...['floor_id', 'bedrooms', 'bathrooms', 'balconies', 'parking_included', 'parking_price'].map(
      (field): OverlayOperation => ({ op: 'hideField', entity: 'real_estate.unit', field }),
    ),
    salesExecutive,
    collectionOfficer,
    accountant,
    projectManager(['re.land.read', 'menu.re.land']),
    role(
      'land_officer',
      { en: 'Land officer', bn: 'জমি কর্মকর্তা' },
      {
        en: 'Land parcels: mouza, dag, khatian, deeds, mutation and purchase cost.',
        bn: 'জমির দাগ: মৌজা, দাগ, খতিয়ান, দলিল, নামজারি ও ক্রয়মূল্য।',
      },
      grants(
        'company',
        're.land.*',
        're.project.read',
        'core.party.read',
        'core.party.create',
        'core.file.upload',
        'menu.home.dashboard',
        'menu.re.land',
        'menu.re.projects',
        'menu.masters.parties',
      ),
    ),
    management,
    auditor,
  ],
};

export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = [apartment, plot];

export const builtInTemplate = (key: string) => BUILT_IN_TEMPLATES.find((t) => t.key === key);
