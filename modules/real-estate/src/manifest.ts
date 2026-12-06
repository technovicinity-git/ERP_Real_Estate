// real_estate manifest (docs/08-MODULES/real-estate.md §10, 09 §2.1). Record scope by project.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

export const manifest = defineModule({
  key: 'real_estate',
  permissionPrefix: 're',
  label: { en: 'Real estate', bn: 'রিয়েল এস্টেট' },
  dependsOn: ['core_admin', 'accounting'],
  features: [
    {
      key: 'real_estate.rental',
      label: { en: 'Rental & lease', bn: 'ভাড়া ও লিজ' },
      owns: { permissions: ['re.lease.*'], documentTypes: ['re.lease'] },
    },
    {
      key: 'real_estate.agents',
      label: { en: 'Agents & commission', bn: 'এজেন্ট ও কমিশন' },
      owns: { permissions: ['re.commission.*'] },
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
    ...entityPermissions('re.hold', { en: 'unit holds', bn: 'ইউনিট হোল্ড' }, [
      'create',
      { action: 'release', label: { en: 'Release unit holds', bn: 'ইউনিট হোল্ড ছেড়ে দেওয়া' } },
    ]),
    ...entityPermissions('re.booking', { en: 'bookings', bn: 'বুকিং' }, [
      'read',
      'create',
      'approve',
      'cancel',
      'print',
    ]),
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
    ...entityPermissions('re.handover', { en: 'handovers', bn: 'হস্তান্তর' }, CRUD_ACTIONS),
    ...entityPermissions('re.commission', { en: 'commissions', bn: 'কমিশন' }, [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...entityPermissions('re.lease', { en: 'leases', bn: 'লিজ' }, CRUD_ACTIONS),
    ...entityPermissions('re.report', { en: 'real estate reports', bn: 'রিয়েল এস্টেট রিপোর্ট' }, [
      'read',
      'export',
      'print',
    ]),
    ...menuPermissions([
      { key: 're.projects', label: { en: 'Projects', bn: 'প্রকল্প' } },
      { key: 're.units', label: { en: 'Units', bn: 'ইউনিট' } },
      { key: 're.bookings', label: { en: 'Bookings', bn: 'বুকিং' } },
      { key: 're.sales', label: { en: 'Sales', bn: 'বিক্রয়' } },
      { key: 're.collections', label: { en: 'Collections', bn: 'আদায়' } },
    ]),
  ],
  // Numbered documents (03 §10, P1-09): a number series per company for each.
  // Posting accounts the client maps per company (P4-06).
  accountMappings: [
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
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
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
            path: '/real-estate/projects',
          },
          {
            key: 're.units',
            label: {
              en: 'Units',
              bn: 'ইউনিট',
            },
            icon: 'unit',
            path: '/real-estate/units',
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
        ],
        order: 100,
      },
    ],
  },
});
