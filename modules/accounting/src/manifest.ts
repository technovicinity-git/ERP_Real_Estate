// accounting manifest (docs/08-MODULES/accounting.md, 09 §2.1; P4-01..P4-03, P4-06): the chart
// of accounts, fiscal periods, vouchers with the `voucher` workflow, account mappings, the
// coded voucher lines grid and the posting hooks.
import { defineModule, entityPermissions, menuPermissions } from '@nexus/core-metadata';

import {
  account,
  accountMapping,
  forms,
  settings,
  views,
  voucher,
  voucherLine,
  workflow,
} from './metadata.js';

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
      owns: { permissions: ['acc.budget.*'] },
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
    ...entityPermissions('acc.period', { en: 'accounting periods', bn: 'হিসাব সময়কাল' }, [
      {
        action: 'lock',
        label: { en: 'Lock accounting periods', bn: 'হিসাব সময়কাল লক' },
        risk: 'high',
        supportsScope: false,
      },
    ]),
    ...entityPermissions('acc.bank', { en: 'bank accounts', bn: 'ব্যাংক হিসাব' }, [
      {
        action: 'reconcile',
        label: { en: 'Reconcile bank statements', bn: 'ব্যাংক স্টেটমেন্ট মিলানো' },
        risk: 'medium',
      },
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
    ...menuPermissions([
      { key: 'acc.vouchers', label: { en: 'Vouchers', bn: 'ভাউচার' } },
      { key: 'acc.ledger', label: { en: 'General ledger', bn: 'সাধারণ খতিয়ান' } },
      { key: 'acc.accounts', label: { en: 'Chart of accounts', bn: 'হিসাবের তালিকা' } },
      { key: 'acc.periods', label: { en: 'Fiscal years', bn: 'অর্থবছর' } },
      { key: 'acc.mappings', label: { en: 'Account mappings', bn: 'হিসাব ম্যাপিং' } },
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
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    entities: [account, voucher, voucherLine, accountMapping],
    forms,
    views,
    workflows: [workflow],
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
            key: 'acc.ledger',
            label: {
              en: 'General ledger',
              bn: 'সাধারণ খতিয়ান',
            },
            icon: 'bank',
            path: '/accounting/ledger',
          },
        ],
        order: 200,
      },
    ],
  },
});
