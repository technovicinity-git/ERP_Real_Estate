// payments_sslcommerz manifest (08-MODULES/reports-bd-payments.md C, 04 §3.3, 09 §2.1; P8-04,
// P8-05): the company's SSLCommerz store (sandbox or live, password sealed), payment links for a
// sale's dues sent by SMS, the public pay page, the gateway's IPN confirmed with its validation
// API before the money receipt is made automatically, a "check with the gateway" for open
// attempts, and settlements imported from the gateway's report (Dr bank, Dr charges / Cr
// clearing). Depends on real estate (the dues and money receipts) and accounting.
import { defineModule, entityPermissions, menuPermissions } from '@nexus/core-metadata';

import { DOC_TYPES, ENTITIES, LINK_TEMPLATE, MODULE, PAY_MAPPINGS } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, views, workflows } from './metadata.js';

const t = (en: string, bn: string) => ({ en, bn });
const hook = (key: string, label: { en: string; bn: string }, entity: string) => ({
  key,
  label,
  entity,
});

export const manifest = defineModule({
  key: MODULE,
  permissionPrefix: 'pay',
  label: t('Online payments (SSLCommerz)', 'অনলাইন পেমেন্ট (এসএসএলকমার্জ)'),
  dependsOn: ['core_admin', 'accounting', 'real_estate'],
  routePrefix: '/payments',
  permissions: [
    ...entityPermissions('pay.gateway', t('the payment gateway set-up', 'পেমেন্ট গেটওয়ে সেটআপ'), [
      'read',
      'update',
    ]),
    ...entityPermissions('pay.link', t('payment links', 'পেমেন্ট লিংক'), [
      'read',
      'update',
      {
        action: 'send',
        label: t('Make and send payment links', 'পেমেন্ট লিংক তৈরি ও পাঠানো'),
        risk: 'medium' as const,
      },
    ]),
    ...entityPermissions('pay.transaction', t('online payments', 'অনলাইন পেমেন্ট'), [
      'read',
      {
        action: 'check',
        label: t('Check an online payment with the gateway', 'গেটওয়েতে অনলাইন পেমেন্ট যাচাই'),
        risk: 'medium' as const,
      },
    ]),
    ...entityPermissions('pay.settlement', t('gateway settlements', 'গেটওয়ে নিষ্পত্তি'), [
      'read',
      'update',
      {
        action: 'import',
        label: t('Import a gateway settlement report', 'গেটওয়ে নিষ্পত্তি রিপোর্ট আমদানি'),
        risk: 'high' as const,
      },
    ]),
    ...menuPermissions([
      { key: 'pay.links', label: t('Payment links', 'পেমেন্ট লিংক') },
      { key: 'pay.new_link', label: t('New payment link', 'নতুন পেমেন্ট লিংক') },
      { key: 'pay.transactions', label: t('Online payments', 'অনলাইন পেমেন্ট') },
      { key: 'pay.settlements', label: t('Gateway settlements', 'গেটওয়ে নিষ্পত্তি') },
      { key: 'pay.settlement_import', label: t('Import settlement', 'নিষ্পত্তি আমদানি') },
      { key: 'pay.gateway', label: t('Gateway set-up', 'গেটওয়ে সেটআপ') },
    ]),
  ],
  documentTypes: [
    {
      key: DOC_TYPES.settlement,
      label: t('Gateway settlement', 'গেটওয়ে নিষ্পত্তি'),
      prefix: 'GS',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
  ],
  accountMappings: [
    {
      key: PAY_MAPPINGS.clearing,
      label: t('Payment gateway clearing', 'পেমেন্ট গেটওয়ে ক্লিয়ারিং'),
      accountType: 'asset',
    },
    {
      key: PAY_MAPPINGS.charges,
      label: t('Payment gateway charges', 'পেমেন্ট গেটওয়ে চার্জ'),
      accountType: 'expense',
    },
  ],
  messageTemplates: [
    {
      key: LINK_TEMPLATE,
      label: { en: 'Payment link', bn: 'পেমেন্ট লিংক' },
      variables: [
        { name: 'customerName', label: { en: 'Customer', bn: 'গ্রাহক' }, example: 'Rahim Uddin' },
        { name: 'amount', label: { en: 'Amount due', bn: 'বকেয়া অঙ্ক' }, example: '250000' },
        {
          name: 'projectName',
          label: { en: 'Project', bn: 'প্রকল্প' },
          example: 'Lake View Residence',
        },
        { name: 'unitNo', label: { en: 'Unit', bn: 'ইউনিট' }, example: 'A-5' },
        {
          name: 'link',
          label: { en: 'Payment link', bn: 'পেমেন্ট লিংক' },
          example: 'https://erp.example.com/pay/abc',
        },
        { name: 'expiresOn', label: { en: 'Valid until', bn: 'মেয়াদ' }, example: '2026-12-17' },
        {
          name: 'companyName',
          label: { en: 'Company', bn: 'কোম্পানি' },
          example: 'Nexus Developers Ltd.',
        },
      ],
      defaults: {
        sms: {
          en: {
            body: 'Dear {{customerName}}, pay {{amount|money}} for {{projectName}} {{unitNo}} online: {{link}} (valid until {{expiresOn}}). {{companyName}}',
          },
          bn: {
            body: 'প্রিয় {{customerName}}, {{projectName}} {{unitNo}}-এর {{amount|money}} অনলাইনে পরিশোধ করুন: {{link}} ({{expiresOn}} পর্যন্ত বৈধ)। {{companyName}}',
          },
        },
      },
    },
  ],
  components: [
    {
      key: 'pay.TransactionCheck',
      label: t('Check an online payment with the gateway', 'গেটওয়েতে অনলাইন পেমেন্ট যাচাই'),
      entity: ENTITIES.transaction,
    },
  ],
  hooks: [
    hook(WORKFLOW_HOOKS.linkCancel, t('Cancel a payment link', 'পেমেন্ট লিংক বাতিল'), ENTITIES.link),
    hook(
      WORKFLOW_HOOKS.settlementCancel,
      t('Cancel a settlement: reverses it', 'নিষ্পত্তি বাতিল: উল্টায়'),
      ENTITIES.settlement,
    ),
  ],
  metadata: {
    entities,
    forms,
    views,
    workflows,
    menus: [
      {
        key: 'pay',
        label: t('Online payments', 'অনলাইন পেমেন্ট'),
        items: [
          {
            key: 'pay.new_link',
            label: t('New payment link', 'নতুন পেমেন্ট লিংক'),
            icon: 'plus',
            path: '/payments/links/new',
          },
          {
            key: 'pay.links',
            label: t('Payment links', 'পেমেন্ট লিংক'),
            icon: 'money-receipt',
            path: '/e/payments_sslcommerz/link',
          },
          {
            key: 'pay.transactions',
            label: t('Online payments', 'অনলাইন পেমেন্ট'),
            icon: 'cash',
            path: '/e/payments_sslcommerz/transaction',
          },
          {
            key: 'pay.settlements',
            label: t('Gateway settlements', 'গেটওয়ে নিষ্পত্তি'),
            icon: 'bank',
            path: '/e/payments_sslcommerz/settlement',
          },
          {
            key: 'pay.settlement_import',
            label: t('Import settlement', 'নিষ্পত্তি আমদানি'),
            icon: 'upload',
            path: '/payments/settlements/import',
          },
          {
            key: 'pay.gateway',
            label: t('Gateway set-up', 'গেটওয়ে সেটআপ'),
            icon: 'settings',
            path: '/payments/gateway',
          },
        ],
        order: 330,
      },
    ],
  },
});
