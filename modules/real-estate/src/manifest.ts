// real_estate manifest (docs/08-MODULES/real-estate.md §10, 09 §2.1). Record scope by project.
// P5-01..P5-04, P5-06: projects, buildings, floors and units with the unit status service, land
// parcels and landowner agreements (features), price lists with premiums, the availability grid
// and unit holds with their expiry job.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import {
  building,
  floor,
  forms,
  hold,
  landownerAgreement,
  landownerAllocation,
  landownerParty,
  landParcel,
  priceList,
  priceListRate,
  priceRule,
  project,
  settings,
  unit,
  views,
} from './metadata.js';
import {
  afterSaleSettings,
  afterSaleViews,
  afterSaleWorkflows,
  cancellation,
  handover,
  refund,
  registration,
  transfer,
  waiver,
} from './metadata-after-sale.js';
import {
  agentViews,
  commission,
  commissionLine,
  commissionRule,
  commissionRuleStage,
  constructionProgress,
} from './metadata-agents.js';
import {
  booking,
  bookingForms,
  bookingSettings,
  bookingViews,
  bookingWorkflow,
  paymentPlan,
  paymentPlanItem,
  projectMilestone,
} from './metadata-bookings.js';
import {
  noticeAutomations,
  noticeMessageTemplates,
  noticeSettings,
  rentReminderAutomation,
} from './metadata-notices.js';
import { salesPrintTemplates, salesPrintTranslations } from './metadata-prints.js';
import { lease, rentalViews, rentInvoice, rentReceipt } from './metadata-rental.js';
import { FEATURE_REPORTS, managementDashboard, reReports } from './metadata-reports.js';
import {
  collection,
  collectionAllocation,
  collectionSettings,
  moneyReceiptTemplate,
  sale,
  saleTranslations,
  saleViews,
} from './metadata-sales.js';

/** Key of the hold expiry job (erp-worker). */
export const HOLD_EXPIRY_JOB = 'real_estate.hold_expiry';
export const ADVANCE_APPLY_JOB = 'real_estate.advance_apply';
export const LATE_FEE_JOB = 'real_estate.late_fees';
export const RENT_INVOICE_JOB = 'real_estate.rent_invoices';

export const manifest = defineModule({
  key: 'real_estate',
  permissionPrefix: 're',
  label: { en: 'Real estate', bn: 'রিয়েল এস্টেট' },
  dependsOn: ['core_admin', 'accounting'],
  routePrefix: '/real-estate',
  features: [
    {
      key: 'real_estate.land_acquisition',
      label: { en: 'Land acquisition', bn: 'জমি অধিগ্রহণ' },
      description: {
        en: 'Land parcels by mouza, dag and khatian, deeds, mutation and purchase cost.',
        bn: 'মৌজা, দাগ ও খতিয়ানভিত্তিক জমি, দলিল, নামজারি ও ক্রয়মূল্য।',
      },
      owns: {
        permissions: ['re.land.*', 'menu.re.land'],
        entities: ['real_estate.land_parcel'],
        forms: ['land_parcel.default'],
        views: ['land_parcel.list'],
        menus: ['re.land'],
      },
    },
    {
      key: 'real_estate.landowner',
      label: { en: 'Landowner agreements', bn: 'জমির মালিকের চুক্তি' },
      description: {
        en: 'Joint-venture agreements with landowners and their share of units (not for sale).',
        bn: 'জমির মালিকদের সাথে যৌথ চুক্তি ও তাঁদের ইউনিটের অংশ (বিক্রয়ের জন্য নয়)।',
      },
      owns: {
        permissions: ['re.landowner.*', 'menu.re.landowners'],
        entities: [
          'real_estate.landowner_agreement',
          'real_estate.landowner_party',
          'real_estate.landowner_allocation',
        ],
        forms: ['landowner_agreement.default'],
        views: ['landowner_agreement.list'],
        fieldGroups: { 'real_estate.unit': ['landowner'] },
        menus: ['re.landowners'],
        reports: [...FEATURE_REPORTS.landowner],
      },
    },
    {
      key: 'real_estate.rental',
      label: { en: 'Rental & lease', bn: 'ভাড়া ও লিজ' },
      description: {
        en: 'Leases of units to tenants, monthly rent invoices with yearly escalation, rent receipts, rent roll and arrears.',
        bn: 'ভাড়াটিয়াকে ইউনিট লিজ, বার্ষিক বৃদ্ধিসহ মাসিক ভাড়ার চালান, ভাড়ার রসিদ, ভাড়ার তালিকা ও বকেয়া।',
      },
      owns: {
        permissions: ['re.lease.*', 'menu.re.leases'],
        documentTypes: ['re.lease', 're.rent_invoice'],
        entities: ['real_estate.lease', 'real_estate.rent_invoice', 'real_estate.rent_receipt'],
        views: ['lease.list', 'rent_invoice.list'],
        menus: ['re.leases'],
        reports: [...FEATURE_REPORTS.rental],
        automations: ['re.rent_reminder'],
        messageTemplates: ['re.rent_reminder'],
        jobs: [RENT_INVOICE_JOB],
        routes: ['/real-estate/leases*'],
      },
    },
    {
      key: 'real_estate.agents',
      label: { en: 'Agents & commission', bn: 'এজেন্ট ও কমিশন' },
      description: {
        en: 'Agents on bookings, commission rules paid in stages, accrual and payout.',
        bn: 'বুকিংয়ে এজেন্ট, ধাপে পরিশোধযোগ্য কমিশনের নিয়ম, বকেয়া ও পরিশোধ।',
      },
      owns: {
        permissions: ['re.commission.*', 'menu.re.commission_rules', 'menu.re.commissions'],
        entities: [
          'real_estate.commission_rule',
          'real_estate.commission_rule_stage',
          'real_estate.commission',
          'real_estate.commission_line',
        ],
        views: ['commission_rule.list', 'commission.list'],
        menus: ['re.commission_rules', 're.commissions'],
        reports: [...FEATURE_REPORTS.agents],
      },
    },
    {
      key: 'real_estate.construction',
      label: { en: 'Construction progress & budget', bn: 'নির্মাণ অগ্রগতি ও বাজেট' },
      description: {
        en: 'Progress by building and work package (reaches milestones and their dues), project budget vs actual.',
        bn: 'ভবন ও কাজ অনুযায়ী অগ্রগতি (মাইলফলক ও কিস্তি), প্রকল্প বাজেট বনাম প্রকৃত।',
      },
      owns: {
        permissions: ['re.construction.*', 'menu.re.construction'],
        entities: ['real_estate.construction_progress'],
        menus: ['re.construction'],
        reports: [...FEATURE_REPORTS.construction],
      },
    },
  ],
  permissions: [
    ...entityPermissions('re.project', { en: 'projects', bn: 'প্রকল্প' }, CRUD_ACTIONS),
    ...entityPermissions('re.unit', { en: 'units', bn: 'ইউনিট' }, [
      'read',
      { action: 'write', label: { en: 'Create and edit units', bn: 'ইউনিট তৈরি ও সম্পাদনা' } },
      {
        action: 'block',
        label: { en: 'Block and unblock units', bn: 'ইউনিট ব্লক ও আনব্লক' },
        risk: 'medium',
      },
      'export',
    ]),
    ...entityPermissions('re.land', { en: 'land parcels', bn: 'জমির দাগ' }, CRUD_ACTIONS),
    ...entityPermissions(
      're.landowner',
      { en: 'landowner agreements', bn: 'জমির মালিকের চুক্তি' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('re.price_list', { en: 'price lists', bn: 'মূল্য তালিকা' }, CRUD_ACTIONS),
    ...entityPermissions('re.hold', { en: 'unit holds', bn: 'ইউনিট হোল্ড' }, [
      'read',
      'create',
      { action: 'release', label: { en: 'Release unit holds', bn: 'ইউনিট হোল্ড ছেড়ে দেওয়া' } },
    ]),
    ...entityPermissions('re.booking', { en: 'bookings', bn: 'বুকিং' }, [
      'read',
      'create',
      {
        action: 'approve',
        label: { en: 'Approve booking discounts', bn: 'বুকিংয়ের ছাড় অনুমোদন' },
        risk: 'medium',
        supportsLimit: true,
      },
      'cancel',
      'print',
    ]),
    ...entityPermissions(
      're.payment_plan',
      { en: 'payment plans', bn: 'পেমেন্ট প্ল্যান' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('re.sale', { en: 'sales', bn: 'বিক্রয়' }, [
      'read',
      { action: 'write', label: { en: 'Create and edit sales', bn: 'বিক্রয় তৈরি ও সম্পাদনা' } },
      {
        action: 'transfer',
        label: { en: 'Transfer sales to another buyer', bn: 'বিক্রয় অন্য ক্রেতার কাছে হস্তান্তর' },
        risk: 'high',
      },
      'cancel',
      'export',
      'print',
      {
        action: 'remind',
        label: { en: 'Send customers a payment reminder', bn: 'গ্রাহককে পরিশোধের অনুস্মারক পাঠানো' },
      },
    ]),
    ...entityPermissions('re.schedule', { en: 'payment schedules', bn: 'কিস্তির সূচি' }, [
      { action: 'edit', label: { en: 'Edit payment schedules', bn: 'কিস্তির সূচি সম্পাদনা' } },
      {
        action: 'reschedule',
        label: { en: 'Reschedule installments', bn: 'কিস্তি পুনঃনির্ধারণ' },
        risk: 'medium',
      },
      {
        action: 'waive',
        label: { en: 'Waive charges', bn: 'চার্জ মওকুফ' },
        risk: 'high',
        supportsLimit: true,
      },
    ]),
    ...entityPermissions('re.collection', { en: 'collections', bn: 'আদায়' }, [
      'read',
      'create',
      {
        action: 'allocate',
        label: { en: 'Allocate collections manually', bn: 'আদায় হাতে বণ্টন' },
        risk: 'medium',
      },
      'cancel',
      { action: 'clear', label: { en: 'Clear cheques', bn: 'চেক ক্লিয়ার' } },
      {
        action: 'bounce',
        label: { en: 'Record bounced cheques', bn: 'চেক বাউন্স লিপিবদ্ধ' },
        risk: 'medium',
      },
      'export',
      'print',
    ]),
    ...entityPermissions(
      're.registration',
      { en: 'registrations', bn: 'রেজিস্ট্রেশন' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('re.handover', { en: 'handovers', bn: 'হস্তান্তর' }, [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: { en: 'Approve handover with dues open', bn: 'বকেয়াসহ হস্তান্তর অনুমোদন' },
        risk: 'high',
      },
    ]),
    ...entityPermissions('re.waiver', { en: 'waivers', bn: 'মওকুফ' }, ['read', 'create']),
    ...entityPermissions('re.construction', { en: 'construction progress', bn: 'নির্মাণ অগ্রগতি' }, [
      'read',
      {
        action: 'create',
        label: { en: 'Record construction progress', bn: 'নির্মাণ অগ্রগতি লিপিবদ্ধ' },
      },
      {
        action: 'update',
        label: { en: 'Set the construction budget', bn: 'নির্মাণ বাজেট নির্ধারণ' },
      },
    ]),
    ...entityPermissions('re.cancellation', { en: 'cancellations', bn: 'বাতিলকরণ' }, [
      'read',
      'create',
      {
        action: 'approve',
        label: { en: 'Approve cancellations and refunds', bn: 'বাতিলকরণ ও ফেরত অনুমোদন' },
        risk: 'high',
        supportsLimit: true,
      },
      {
        action: 'refund',
        label: { en: 'Pay refunds', bn: 'ফেরত পরিশোধ' },
        risk: 'high',
        supportsLimit: true,
      },
    ]),
    ...entityPermissions('re.transfer', { en: 'transfers', bn: 'মালিকানা হস্তান্তর' }, [
      'read',
      'create',
    ]),
    ...entityPermissions('re.commission', { en: 'commissions', bn: 'কমিশন' }, [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...entityPermissions('re.lease', { en: 'leases', bn: 'লিজ' }, [
      ...CRUD_ACTIONS,
      { action: 'collect', label: { en: 'Receive rent', bn: 'ভাড়া গ্রহণ' } },
      {
        action: 'cancel',
        label: { en: 'Cancel rent receipts', bn: 'ভাড়ার রসিদ বাতিল' },
        risk: 'medium',
      },
    ]),
    ...entityPermissions('re.report', { en: 'real estate reports', bn: 'রিয়েল এস্টেট রিপোর্ট' }, [
      'read',
      'export',
      'print',
    ]),
    ...menuPermissions([
      { key: 're.projects', label: { en: 'Projects', bn: 'প্রকল্প' } },
      { key: 're.units', label: { en: 'Units', bn: 'ইউনিট' } },
      { key: 're.price_lists', label: { en: 'Price lists', bn: 'মূল্য তালিকা' } },
      { key: 're.holds', label: { en: 'Unit holds', bn: 'ইউনিট হোল্ড' } },
      { key: 're.land', label: { en: 'Land parcels', bn: 'জমির দাগ' } },
      { key: 're.landowners', label: { en: 'Landowner agreements', bn: 'জমির মালিকের চুক্তি' } },
      { key: 're.bookings', label: { en: 'Bookings', bn: 'বুকিং' } },
      { key: 're.payment_plans', label: { en: 'Payment plans', bn: 'পেমেন্ট প্ল্যান' } },
      { key: 're.sales', label: { en: 'Sales', bn: 'বিক্রয়' } },
      { key: 're.collections', label: { en: 'Collections', bn: 'আদায়' } },
      { key: 're.cancellations', label: { en: 'Cancellations', bn: 'বাতিলকরণ' } },
      { key: 're.commission_rules', label: { en: 'Commission rules', bn: 'কমিশনের নিয়ম' } },
      { key: 're.commissions', label: { en: 'Commissions', bn: 'কমিশন' } },
      { key: 're.construction', label: { en: 'Construction', bn: 'নির্মাণ' } },
      { key: 're.leases', label: { en: 'Leases', bn: 'লিজ' } },
    ]),
  ],
  // Numbered documents (03 §10, P1-09): a number series per company for each.
  // Posting accounts the client maps per company (P4-06).
  accountMappings: [
    {
      key: 're.vat_output',
      label: {
        en: 'VAT on property sales (output VAT)',
        bn: 'সম্পত্তি বিক্রয়ে ভ্যাট (উৎপাদ কর)',
      },
      accountType: 'liability',
    },
    {
      key: 're.customer_receivable',
      label: { en: 'Installments receivable', bn: 'প্রাপ্য কিস্তি' },
      accountType: 'asset',
    },
    {
      key: 're.booking_money',
      label: { en: 'Booking money received', bn: 'প্রাপ্ত বুকিং মানি' },
      accountType: 'liability',
    },
    {
      key: 're.customer_advance',
      label: { en: 'Customer advances', bn: 'গ্রাহকের অগ্রিম' },
      accountType: 'liability',
    },
    {
      key: 're.cheques_in_hand',
      label: { en: 'Cheques in hand (PDC)', bn: 'হাতে থাকা চেক' },
      accountType: 'asset',
    },
    {
      key: 're.sales_apartment',
      label: { en: 'Apartment sales', bn: 'অ্যাপার্টমেন্ট বিক্রয়' },
      accountType: 'income',
    },
    { key: 're.sales_plot', label: { en: 'Plot sales', bn: 'প্লট বিক্রয়' }, accountType: 'income' },
    {
      key: 're.late_fee_income',
      label: { en: 'Late payment fees', bn: 'বিলম্ব ফি' },
      accountType: 'income',
    },
    {
      key: 're.transfer_fee_income',
      label: { en: 'Transfer fees', bn: 'হস্তান্তর ফি' },
      accountType: 'income',
    },
    {
      key: 're.cancellation_income',
      label: { en: 'Cancellation charges', bn: 'বাতিলকরণ চার্জ' },
      accountType: 'income',
    },
    {
      key: 're.refund_payable',
      label: { en: 'Refunds payable to customers', bn: 'গ্রাহকদের ফেরতযোগ্য' },
      accountType: 'liability',
    },
    {
      key: 're.landowner_payable',
      label: { en: 'Landowner payables', bn: 'জমির মালিকের পাওনা' },
      accountType: 'liability',
    },
    {
      key: 're.agent_commission_payable',
      label: { en: 'Agent commission payable', bn: 'এজেন্টের কমিশন পাওনা' },
      accountType: 'liability',
    },
    {
      key: 're.commission_expense',
      label: { en: 'Sales commission', bn: 'বিক্রয় কমিশন' },
      accountType: 'expense',
    },
    {
      key: 're.rent_receivable',
      label: { en: 'Rent receivable', bn: 'প্রাপ্য ভাড়া' },
      accountType: 'asset',
    },
    { key: 're.rent_income', label: { en: 'Rental income', bn: 'ভাড়া আয়' }, accountType: 'income' },
    {
      key: 're.service_charge_income',
      label: { en: 'Service charge income', bn: 'সার্ভিস চার্জ আয়' },
      accountType: 'income',
    },
    {
      key: 're.security_deposit_held',
      label: { en: 'Tenant security deposits', bn: 'ভাড়াটিয়ার জামানত' },
      accountType: 'liability',
    },
  ],
  hooks: [
    {
      key: 'real_estate.waiver.apply',
      label: { en: 'Waive the late fee or charge', bn: 'বিলম্ব ফি বা চার্জ মওকুফ' },
      entity: 'real_estate.waiver',
    },
    {
      key: 'real_estate.cancellation.approve',
      label: {
        en: 'Cancel: reverse the advance, forfeit, refund payable, free the unit',
        bn: 'বাতিল: অগ্রিম উল্টানো, বাজেয়াপ্ত, ফেরতযোগ্য, ইউনিট মুক্ত',
      },
      entity: 'real_estate.cancellation',
    },
    {
      key: 'real_estate.transfer.approve',
      label: { en: 'Transfer the sale to the new applicants', bn: 'নতুন আবেদনকারীর কাছে হস্তান্তর' },
      entity: 'real_estate.transfer',
    },
    {
      key: 'real_estate.handover.complete',
      label: { en: 'Hand over the unit (revenue on handover)', bn: 'ইউনিট হস্তান্তর (হস্তান্তরে আয়)' },
      entity: 'real_estate.handover',
    },
    {
      key: 'real_estate.booking.confirm',
      label: {
        en: 'Book the unit, number the booking and write its schedule',
        bn: 'ইউনিট বুক, বুকিং নম্বর ও কিস্তির সূচি',
      },
      entity: 'real_estate.booking',
    },
    {
      key: 'real_estate.booking.convert',
      label: {
        en: 'Make the sale: unit sold, sale numbered, applicants copied',
        bn: 'বিক্রয়: ইউনিট বিক্রীত, বিক্রয় নম্বর, আবেদনকারী কপি',
      },
      entity: 'real_estate.booking',
    },
    {
      key: 'real_estate.booking.cancel',
      label: {
        en: 'Offer the unit again and cancel open dues',
        bn: 'ইউনিট আবার বিক্রয়ে ও বকেয়া কিস্তি বাতিল',
      },
      entity: 'real_estate.booking',
    },
  ],
  documentTypes: [
    {
      key: 're.booking',
      label: { en: 'Booking', bn: 'বুকিং' },
      prefix: 'BK',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 're.sale',
      label: { en: 'Sale agreement', bn: 'বিক্রয় চুক্তি' },
      prefix: 'SA',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 're.money_receipt',
      label: { en: 'Money receipt', bn: 'মানি রিসিট' },
      prefix: 'MR',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 're.lease',
      label: { en: 'Lease', bn: 'লিজ' },
      prefix: 'LS',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 're.rent_invoice',
      label: { en: 'Rent invoice', bn: 'ভাড়ার চালান' },
      prefix: 'RI',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
  ],
  // Messages this module sends (P1-10).
  messageTemplates: [
    {
      key: 're.collection_receipt',
      label: { en: 'Payment received', bn: 'টাকা গ্রহণ' },
      variables: [
        { name: 'customerName', label: { en: 'Customer', bn: 'গ্রাহক' }, example: 'Rahim Uddin' },
        { name: 'amount', label: { en: 'Amount', bn: 'টাকার পরিমাণ' }, example: '500000' },
        {
          name: 'receiptNo',
          label: { en: 'Receipt no.', bn: 'রসিদ নং' },
          example: 'MR-2026-27-00042',
        },
        {
          name: 'projectName',
          label: { en: 'Project', bn: 'প্রকল্প' },
          example: 'Lake View Residence',
        },
        { name: 'unitNo', label: { en: 'Unit', bn: 'ইউনিট' }, example: 'A-5' },
        { name: 'receivedOn', label: { en: 'Date', bn: 'তারিখ' }, example: '2026-12-04' },
        {
          name: 'companyName',
          label: { en: 'Company', bn: 'কোম্পানি' },
          example: 'Nexus Developers Ltd.',
        },
      ],
      defaults: {
        sms: {
          en: {
            body: 'Dear {{customerName}}, we received {{amount|money}} for {{projectName}} {{unitNo}} (receipt {{receiptNo}}). Thank you. {{companyName}}',
          },
          bn: {
            body: 'প্রিয় {{customerName}}, {{projectName}} {{unitNo}}-এর জন্য {{amount|money}} পেয়েছি (রসিদ {{receiptNo}})। ধন্যবাদ। {{companyName}}',
          },
        },
        email: {
          en: {
            subject: 'Payment received — {{receiptNo}}',
            body: 'Dear {{customerName}},\n\nWe received {{amount|money}} on {{receivedOn|date}} for {{projectName}}, unit {{unitNo}}. Your receipt number is {{receiptNo}}.\n\nThank you,\n{{companyName}}',
          },
          bn: {
            subject: 'টাকা গ্রহণ — {{receiptNo}}',
            body: 'প্রিয় {{customerName}},\n\n{{receivedOn|date}} তারিখে {{projectName}}, ইউনিট {{unitNo}}-এর জন্য {{amount|money}} পেয়েছি। আপনার রসিদ নম্বর {{receiptNo}}।\n\nধন্যবাদ,\n{{companyName}}',
          },
        },
      },
    },
    ...noticeMessageTemplates,
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    entities: [
      project,
      building,
      floor,
      unit,
      landParcel,
      landownerAgreement,
      landownerParty,
      landownerAllocation,
      priceList,
      priceListRate,
      priceRule,
      hold,
      projectMilestone,
      booking,
      paymentPlan,
      paymentPlanItem,
      sale,
      collection,
      collectionAllocation,
      waiver,
      cancellation,
      refund,
      transfer,
      registration,
      handover,
      commissionRule,
      commissionRuleStage,
      commission,
      commissionLine,
      constructionProgress,
      lease,
      rentInvoice,
      rentReceipt,
    ],
    forms: [...forms, ...bookingForms],
    views: [
      ...views,
      ...bookingViews,
      ...saleViews,
      ...afterSaleViews,
      ...agentViews,
      ...rentalViews,
    ],
    reports: reReports,
    dashboards: [managementDashboard],
    settings: [
      ...settings,
      ...bookingSettings,
      ...collectionSettings,
      ...afterSaleSettings,
      ...noticeSettings,
    ],
    printTemplates: [moneyReceiptTemplate, ...salesPrintTemplates],
    translations: [...saleTranslations, ...salesPrintTranslations],
    automations: [...noticeAutomations, rentReminderAutomation],
    workflows: [bookingWorkflow, ...afterSaleWorkflows],
    menus: [
      {
        key: 're',
        label: {
          en: 'Real estate',
          bn: 'রিয়েল এস্টেট',
        },
        items: [
          {
            key: 're.projects',
            label: {
              en: 'Projects',
              bn: 'প্রকল্প',
            },
            icon: 'project',
            path: '/e/real_estate/project',
          },
          {
            key: 're.units',
            label: {
              en: 'Units',
              bn: 'ইউনিট',
            },
            icon: 'unit',
            path: '/real-estate/availability',
          },
          {
            key: 're.price_lists',
            label: { en: 'Price lists', bn: 'মূল্য তালিকা' },
            icon: 'cash',
            path: '/e/real_estate/price_list',
          },
          {
            key: 're.holds',
            label: { en: 'Unit holds', bn: 'ইউনিট হোল্ড' },
            icon: 'lock',
            path: '/e/real_estate/hold',
          },
          {
            key: 're.land',
            label: { en: 'Land parcels', bn: 'জমির দাগ' },
            icon: 'land',
            path: '/e/real_estate/land_parcel',
          },
          {
            key: 're.landowners',
            label: { en: 'Landowner agreements', bn: 'জমির মালিকের চুক্তি' },
            icon: 'landowner',
            path: '/e/real_estate/landowner_agreement',
          },
          {
            key: 're.bookings',
            label: {
              en: 'Bookings',
              bn: 'বুকিং',
            },
            icon: 'booking',
            path: '/real-estate/bookings',
          },
          {
            key: 're.payment_plans',
            label: { en: 'Payment plans', bn: 'পেমেন্ট প্ল্যান' },
            icon: 'installment',
            path: '/e/real_estate/payment_plan',
          },
          {
            key: 're.sales',
            label: {
              en: 'Sales',
              bn: 'বিক্রয়',
            },
            icon: 'contract',
            path: '/real-estate/sales',
          },
          {
            key: 're.collections',
            label: {
              en: 'Collections',
              bn: 'আদায়',
            },
            icon: 'money-receipt',
            path: '/real-estate/collections',
          },
          {
            key: 're.cancellations',
            label: { en: 'Cancellations', bn: 'বাতিলকরণ' },
            icon: 'history',
            path: '/real-estate/cancellations',
          },
          {
            key: 're.commission_rules',
            label: { en: 'Commission rules', bn: 'কমিশনের নিয়ম' },
            icon: 'agent',
            path: '/e/real_estate/commission_rule',
          },
          {
            key: 're.commissions',
            label: { en: 'Commissions', bn: 'কমিশন' },
            icon: 'agent',
            path: '/real-estate/commissions',
          },
          {
            key: 're.construction',
            label: { en: 'Construction', bn: 'নির্মাণ' },
            icon: 'construction',
            path: '/real-estate/construction',
          },
          {
            key: 're.leases',
            label: { en: 'Leases', bn: 'লিজ' },
            icon: 'key',
            path: '/real-estate/leases',
          },
        ],
        order: 100,
      },
    ],
  },
});
