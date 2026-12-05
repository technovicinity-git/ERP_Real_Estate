// accounting manifest (docs/08-MODULES/accounting.md §6, 09 §2.1).
import { defineModule, entityPermissions, menuPermissions } from '@nexus/core-metadata';

export const manifest = defineModule({
  key: 'accounting',
  permissionPrefix: 'acc',
  label: { en: 'Accounting', bn: 'হিসাব' },
  dependsOn: ['core_admin'],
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
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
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
            path: '/accounting/vouchers',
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
