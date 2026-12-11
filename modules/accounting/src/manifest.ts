// accounting manifest (docs/08-MODULES/accounting.md, 09 §2.1; P4-01..P4-03, P4-06): the chart
// of accounts, fiscal periods, vouchers with the `voucher` workflow, account mappings, the
// coded voucher lines grid and the posting hooks; bank accounts, cheque books, the cheque
// register and bank reconciliation (P4-04, P4-05); financial reports, year-end close, budgets
// and fixed assets with monthly depreciation (P4-07, P4-08).
import { defineModule, entityPermissions, menuPermissions } from '@nexus/core-metadata';

import {
  account,
  accountMapping,
  bankAccount,
  chequeBook,
  forms,
  settings,
  views,
  voucher,
  voucherLine,
  workflow,
} from './metadata.js';
import {
  asset,
  budget,
  budgetLine,
  budgetWorkflow,
  fiscalYear,
  periodEndForms,
  periodEndViews,
  reports,
} from './metadata-period-end.js';

/** Key of the monthly depreciation job (erp-worker). */
export const DEPRECIATION_JOB = 'accounting.depreciation';

export const manifest = defineModule({
  key: 'accounting',
  permissionPrefix: 'acc',
  label: { en: 'Accounting', bn: 'হিসাব' },
  dependsOn: ['core_admin'],
  routePrefix: '/accounting',
  features: [
    {
      key: 'accounting.budgets',
      label: { en: 'Budgets', bn: 'বাজেট' },
      description: {
        en: 'Yearly budgets by account and cost centre, a check on vouchers and budget vs actual.',
        bn: 'হিসাব ও খরচ কেন্দ্রভিত্তিক বার্ষিক বাজেট, ভাউচারে বাজেট যাচাই ও বাজেট বনাম প্রকৃত।',
      },
      owns: {
        permissions: ['acc.budget.*', 'menu.acc.budgets'],
        entities: ['accounting.budget', 'accounting.budget_line'],
        forms: ['budget.default'],
        views: ['budget.list'],
        workflows: ['budget'],
        menus: ['acc.budgets'],
        routes: ['/accounting/budget-check'],
      },
    },
    {
      key: 'accounting.fixed_assets',
      label: { en: 'Fixed assets', bn: 'স্থায়ী সম্পদ' },
      description: {
        en: 'Asset register, monthly depreciation (automatic or on demand) and disposals.',
        bn: 'সম্পদ রেজিস্টার, মাসিক অবচয় (স্বয়ংক্রিয় বা চাহিদামতো) ও নিষ্পত্তি।',
      },
      owns: {
        permissions: ['acc.asset.*', 'menu.acc.assets'],
        entities: ['accounting.asset'],
        forms: ['asset.default'],
        views: ['asset.list'],
        menus: ['acc.assets'],
        jobs: [DEPRECIATION_JOB],
        routes: ['/accounting/assets*', '/accounting/depreciation*'],
      },
    },
  ],
  permissions: [
    ...entityPermissions('acc.account', { en: 'accounts', bn: 'হিসাব খাত' }, [
      'read',
      'create',
      'update',
      'delete',
      'export',
      'print',
    ]),
    ...entityPermissions('acc.voucher', { en: 'vouchers', bn: 'ভাউচার' }, [
      'read',
      'create',
      'update',
      'delete',
      'approve',
      'post',
      {
        action: 'reverse',
        label: { en: 'Reverse vouchers', bn: 'ভাউচার রিভার্স' },
        risk: 'high',
        supportsLimit: true,
      },
      'export',
      'print',
    ]),
    // Fund books (P5b-01): money between books moves only as an approved transfer.
    ...entityPermissions(
      'acc.inter_book_transfer',
      { en: 'inter-book transfers', bn: 'বই-থেকে-বই স্থানান্তর' },
      [
        'read',
        'create',
        {
          action: 'approve',
          label: { en: 'Approve inter-book transfers', bn: 'বই-থেকে-বই স্থানান্তর অনুমোদন' },
          risk: 'high',
        },
        'cancel',
      ],
    ),
    ...entityPermissions('acc.period', { en: 'accounting periods', bn: 'হিসাব সময়কাল' }, [
      'read',
      {
        action: 'close',
        label: { en: 'Close and reopen fiscal years', bn: 'অর্থবছর বন্ধ ও পুনরায় খোলা' },
        risk: 'high',
        supportsScope: false,
      },
      {
        action: 'lock',
        label: { en: 'Lock accounting periods', bn: 'হিসাব সময়কাল লক' },
        risk: 'high',
        supportsScope: false,
      },
    ]),
    ...entityPermissions('acc.bank', { en: 'bank accounts', bn: 'ব্যাংক হিসাব' }, [
      'read',
      'create',
      'update',
      'delete',
      {
        action: 'reconcile',
        label: { en: 'Reconcile bank statements', bn: 'ব্যাংক স্টেটমেন্ট মিলানো' },
        risk: 'medium',
      },
    ]),
    ...entityPermissions('acc.cheque', { en: 'cheques', bn: 'চেক' }, [
      'read',
      {
        action: 'create',
        label: { en: 'Receive and issue cheques', bn: 'চেক গ্রহণ ও প্রদান' },
        risk: 'medium',
      },
      {
        action: 'clear',
        label: { en: 'Mark cheques cleared', bn: 'চেক নগদায়ন চিহ্নিত' },
        risk: 'medium',
      },
      {
        action: 'bounce',
        label: { en: 'Mark cheques bounced', bn: 'চেক ফেরত (বাউন্স) চিহ্নিত' },
        risk: 'high',
      },
      'cancel',
      'export',
      'print',
    ]),
    ...entityPermissions('acc.report', { en: 'accounting reports', bn: 'হিসাব রিপোর্ট' }, [
      'read',
      'export',
      'print',
    ]),
    ...entityPermissions('acc.budget', { en: 'budgets', bn: 'বাজেট' }, [
      'read',
      'create',
      'update',
      'delete',
      'approve',
      'export',
    ]),
    ...entityPermissions('acc.asset', { en: 'fixed assets', bn: 'স্থায়ী সম্পদ' }, [
      'read',
      'create',
      'update',
      'delete',
      {
        action: 'depreciate',
        label: { en: 'Run depreciation', bn: 'অবচয় চালানো' },
        risk: 'medium',
        supportsScope: false,
      },
      {
        action: 'dispose',
        label: { en: 'Dispose of fixed assets', bn: 'স্থায়ী সম্পদ নিষ্পত্তি' },
        risk: 'high',
      },
      'export',
    ]),
    ...menuPermissions([
      { key: 'acc.reports', label: { en: 'Financial reports', bn: 'আর্থিক রিপোর্ট' } },
      { key: 'acc.budgets', label: { en: 'Budgets', bn: 'বাজেট' } },
      { key: 'acc.assets', label: { en: 'Fixed assets', bn: 'স্থায়ী সম্পদ' } },
      { key: 'acc.vouchers', label: { en: 'Vouchers', bn: 'ভাউচার' } },
      { key: 'acc.ledger', label: { en: 'General ledger', bn: 'সাধারণ খতিয়ান' } },
      { key: 'acc.accounts', label: { en: 'Chart of accounts', bn: 'হিসাবের তালিকা' } },
      { key: 'acc.periods', label: { en: 'Fiscal years', bn: 'অর্থবছর' } },
      { key: 'acc.mappings', label: { en: 'Account mappings', bn: 'হিসাব ম্যাপিং' } },
      { key: 'acc.banks', label: { en: 'Bank accounts', bn: 'ব্যাংক হিসাব' } },
      { key: 'acc.cheque_books', label: { en: 'Cheque books', bn: 'চেক বই' } },
      { key: 'acc.cheques', label: { en: 'Cheque register', bn: 'চেক রেজিস্টার' } },
      { key: 'acc.reconciliation', label: { en: 'Bank reconciliation', bn: 'ব্যাংক মিলকরণ' } },
      {
        key: 'acc.inter_book_transfers',
        label: { en: 'Inter-book transfers', bn: 'বই-থেকে-বই স্থানান্তর' },
      },
    ]),
  ],
  // Numbered documents (03 §10, P1-09).
  documentTypes: [
    {
      key: 'acc.journal',
      label: { en: 'Journal voucher', bn: 'জার্নাল ভাউচার' },
      prefix: 'JV',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.payment',
      label: { en: 'Payment voucher', bn: 'পেমেন্ট ভাউচার' },
      prefix: 'PV',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.receipt',
      label: { en: 'Receipt voucher', bn: 'রিসিপ্ট ভাউচার' },
      prefix: 'RV',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.contra',
      label: { en: 'Contra voucher', bn: 'কন্ট্রা ভাউচার' },
      prefix: 'CV',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.debit_note',
      label: { en: 'Debit note', bn: 'ডেবিট নোট' },
      prefix: 'DN',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.credit_note',
      label: { en: 'Credit note', bn: 'ক্রেডিট নোট' },
      prefix: 'CN',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.opening',
      label: { en: 'Opening balances', bn: 'প্রারম্ভিক জের' },
      prefix: 'OB',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'acc.inter_book_transfer',
      label: { en: 'Inter-book transfer', bn: 'বই-থেকে-বই স্থানান্তর' },
      prefix: 'IBT',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
  ],
  components: [
    {
      key: 'acc.VoucherLines',
      label: { en: 'Voucher lines (debit/credit grid)', bn: 'ভাউচার লাইন (ডেবিট/ক্রেডিট)' },
      entity: 'accounting.voucher',
    },
  ],
  hooks: [
    {
      key: 'accounting.voucher.submit',
      label: { en: 'Check the voucher is postable', bn: 'ভাউচার পোস্টযোগ্য কিনা যাচাই' },
      entity: 'accounting.voucher',
    },
    {
      key: 'accounting.voucher.post',
      label: { en: 'Post to the ledger', bn: 'খতিয়ানে পোস্ট' },
      entity: 'accounting.voucher',
    },
    {
      key: 'accounting.voucher.reverse',
      label: { en: 'Reverse with a new voucher', bn: 'নতুন ভাউচারে রিভার্স' },
      entity: 'accounting.voucher',
    },
    {
      key: 'accounting.budget.approve',
      label: { en: 'Approve the budget of a fiscal year', bn: 'অর্থবছরের বাজেট অনুমোদন' },
      entity: 'accounting.budget',
    },
    {
      key: 'accounting.budget.reopen',
      label: { en: 'Reopen an approved budget', bn: 'অনুমোদিত বাজেট পুনরায় খোলা' },
      entity: 'accounting.budget',
    },
  ],
  accountMappings: [
    {
      key: 'acc.cash',
      label: { en: 'Main cash account', bn: 'প্রধান নগদ হিসাব' },
      accountType: 'asset',
    },
    {
      key: 'acc.bank',
      label: { en: 'Main bank account', bn: 'প্রধান ব্যাংক হিসাব' },
      accountType: 'asset',
    },
    {
      key: 'acc.retained_earnings',
      label: { en: 'Retained earnings (year-end close)', bn: 'সংরক্ষিত আয় (বছর শেষ)' },
      accountType: 'equity',
    },
    {
      key: 'acc.opening_balance',
      label: { en: 'Opening balance adjustment', bn: 'প্রারম্ভিক জের সমন্বয়' },
      accountType: 'equity',
    },
    {
      key: 'acc.bank_charges',
      label: { en: 'Bank charges', bn: 'ব্যাংক চার্জ' },
      accountType: 'expense',
    },
    {
      key: 'acc.cheques_in_hand',
      label: {
        en: 'Cheques in hand (received, not yet cleared)',
        bn: 'হাতে থাকা চেক (গৃহীত, এখনও নগদায়ন হয়নি)',
      },
      accountType: 'asset',
    },
    {
      key: 'acc.interbook_clearing',
      label: {
        en: 'Inter-book transfers (the other side in this book)',
        bn: 'বই-থেকে-বই স্থানান্তর (এই বইয়ের অপর পক্ষ)',
      },
    },
    {
      key: 'acc.asset_disposal',
      label: { en: 'Gain or loss on disposal of assets', bn: 'সম্পদ নিষ্পত্তিতে লাভ বা ক্ষতি' },
      accountType: 'income',
    },
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    entities: [
      account,
      voucher,
      voucherLine,
      accountMapping,
      bankAccount,
      chequeBook,
      fiscalYear,
      budget,
      budgetLine,
      asset,
    ],
    forms: [...forms, ...periodEndForms],
    views: [...views, ...periodEndViews],
    workflows: [workflow, budgetWorkflow],
    reports,
    settings,
    menus: [
      {
        key: 'acc',
        label: {
          en: 'Accounting',
          bn: 'হিসাব',
        },
        items: [
          {
            key: 'acc.vouchers',
            label: {
              en: 'Vouchers',
              bn: 'ভাউচার',
            },
            icon: 'cash',
            path: '/e/accounting/voucher',
          },
          {
            key: 'acc.accounts',
            label: { en: 'Chart of accounts', bn: 'হিসাবের তালিকা' },
            icon: 'bank',
            path: '/e/accounting/account',
          },
          {
            key: 'acc.periods',
            label: { en: 'Fiscal years', bn: 'অর্থবছর' },
            icon: 'history',
            path: '/accounting/periods',
          },
          {
            key: 'acc.mappings',
            label: { en: 'Account mappings', bn: 'হিসাব ম্যাপিং' },
            icon: 'settings',
            path: '/accounting/mappings',
          },
          {
            key: 'acc.banks',
            label: { en: 'Bank accounts', bn: 'ব্যাংক হিসাব' },
            icon: 'bank',
            path: '/e/accounting/bank_account',
          },
          {
            key: 'acc.cheque_books',
            label: { en: 'Cheque books', bn: 'চেক বই' },
            icon: 'cheque',
            path: '/e/accounting/cheque_book',
          },
          {
            key: 'acc.cheques',
            label: { en: 'Cheque register', bn: 'চেক রেজিস্টার' },
            icon: 'cheque',
            path: '/accounting/cheques',
          },
          {
            key: 'acc.reconciliation',
            label: { en: 'Bank reconciliation', bn: 'ব্যাংক মিলকরণ' },
            icon: 'check',
            path: '/accounting/reconciliation',
          },
          {
            key: 'acc.ledger',
            label: {
              en: 'General ledger',
              bn: 'সাধারণ খতিয়ান',
            },
            icon: 'bank',
            path: '/accounting/ledger',
          },
          {
            key: 'acc.inter_book_transfers',
            label: { en: 'Inter-book transfers', bn: 'বই-থেকে-বই স্থানান্তর' },
            icon: 'bank',
            path: '/accounting/inter-book-transfers',
          },
          {
            key: 'acc.reports',
            label: { en: 'Financial reports', bn: 'আর্থিক রিপোর্ট' },
            icon: 'report',
            path: '/accounting/reports',
          },
          {
            key: 'acc.budgets',
            label: { en: 'Budgets', bn: 'বাজেট' },
            icon: 'dashboard',
            path: '/e/accounting/budget',
          },
          {
            key: 'acc.assets',
            label: { en: 'Fixed assets', bn: 'স্থায়ী সম্পদ' },
            icon: 'building',
            path: '/accounting/assets',
          },
        ],
        order: 200,
      },
    ],
  },
});
