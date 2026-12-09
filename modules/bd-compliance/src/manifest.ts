// bd_compliance manifest (08-MODULES/reports-bd-payments.md B, 04 §3.3, 09 §2.1; P8-01, P8-03):
// VAT rates with property VAT by kind, size and district (charged on top of property sales by
// real estate), VDS / TDS rates by service code with amount steps, suppliers' tax profiles (the
// rates purchase bills use), the register of what was withheld, treasury challans posting the
// deposit and certificates to suppliers with their print, the register reports. Rates are vendor
// data loaded on request and edited by the client.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { BD_MAPPINGS, DOC_TYPES, ENTITIES, MODULE } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, settings, views, workflows } from './metadata.js';
import { certificatePrintTemplate, printTranslations } from './metadata-print.js';
import { bdReports } from './metadata-reports.js';

const t = (en: string, bn: string) => ({ en, bn });

const docType = (key: string, label: { en: string; bn: string }, prefix: string) => ({
  key,
  label,
  prefix,
  defaultFormat: '{PREFIX}-{FY}-{#####}',
  defaultReset: 'fiscal_yearly' as const,
});

const hook = (key: string, label: { en: string; bn: string }, entity: string) => ({
  key,
  label,
  entity,
});

export const manifest = defineModule({
  key: MODULE,
  permissionPrefix: 'bd',
  label: t('BD compliance', 'বাংলাদেশ কমপ্লায়েন্স'),
  dependsOn: ['core_admin', 'accounting'],
  routePrefix: '/bd',
  permissions: [
    ...entityPermissions('bd.vat_rate', t('VAT rates', 'ভ্যাট হার'), CRUD_ACTIONS),
    ...entityPermissions(
      'bd.withholding_rate',
      t('VDS and TDS rates', 'ভিডিএস ও টিডিএস হার'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions(
      'bd.tax_profile',
      t('supplier tax profiles', 'সরবরাহকারীর কর প্রোফাইল'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions(
      'bd.withholding',
      t('the VDS and TDS register', 'ভিডিএস ও টিডিএস রেজিস্টার'),
      ['read'],
    ),
    ...entityPermissions('bd.tax_deposit', t('tax challans', 'কর চালান'), CRUD_ACTIONS),
    ...entityPermissions('bd.certificate', t('deduction certificates', 'কর্তন সনদ'), CRUD_ACTIONS),
    ...menuPermissions([
      { key: 'bd.setup', label: t('Tax setup', 'কর সেটআপ') },
      { key: 'bd.vat_rates', label: t('VAT rates', 'ভ্যাট হার') },
      { key: 'bd.withholding_rates', label: t('VDS and TDS rates', 'ভিডিএস ও টিডিএস হার') },
      { key: 'bd.tax_profiles', label: t('Supplier tax profiles', 'সরবরাহকারীর কর প্রোফাইল') },
      { key: 'bd.withholdings', label: t('Deductions at source', 'উৎসে কর্তন') },
      { key: 'bd.tax_deposits', label: t('Tax challans', 'কর চালান') },
      { key: 'bd.certificates', label: t('Deduction certificates', 'কর্তন সনদ') },
    ]),
  ],
  documentTypes: [
    docType(DOC_TYPES.deposit, t('Tax challan', 'কর চালান'), 'TCH'),
    docType(DOC_TYPES.certificate, t('Deduction certificate', 'কর্তন সনদ'), 'WHC'),
  ],
  accountMappings: [
    {
      key: BD_MAPPINGS.vdsPayable,
      label: t('VAT deducted at source payable (VDS)', 'উৎসে কর্তিত ভ্যাট প্রদেয় (ভিডিএস)'),
      accountType: 'liability',
    },
    {
      key: BD_MAPPINGS.tdsPayable,
      label: t('Tax deducted at source payable (TDS)', 'উৎসে কর্তিত কর প্রদেয় (টিডিএস)'),
      accountType: 'liability',
    },
  ],
  hooks: [
    hook(
      WORKFLOW_HOOKS.depositPost,
      t(
        'Challan posted: Dr VDS / TDS payable per supplier / Cr cash or bank',
        'চালান পোস্ট: ডেবিট ভিডিএস / টিডিএস প্রদেয় (সরবরাহকারী অনুযায়ী) / ক্রেডিট নগদ বা ব্যাংক',
      ),
      ENTITIES.deposit,
    ),
    hook(
      WORKFLOW_HOOKS.depositCancel,
      t(
        'Cancel a challan: reverses it, deductions open again',
        'চালান বাতিল: উল্টায়, কর্তন আবার খোলা',
      ),
      ENTITIES.deposit,
    ),
    hook(
      WORKFLOW_HOOKS.certificateIssue,
      t('Certificate issued: its deductions are certified', 'সনদ জারি: কর্তনগুলো প্রত্যয়িত'),
      ENTITIES.certificate,
    ),
    hook(
      WORKFLOW_HOOKS.certificateCancel,
      t('Cancel a certificate', 'সনদ বাতিল'),
      ENTITIES.certificate,
    ),
  ],
  metadata: {
    entities,
    forms,
    views,
    workflows,
    settings,
    printTemplates: [certificatePrintTemplate],
    translations: printTranslations,
    reports: bdReports,
    menus: [
      {
        key: 'bd',
        label: t('Tax compliance', 'কর কমপ্লায়েন্স'),
        items: [
          {
            key: 'bd.setup',
            label: t('Tax setup', 'কর সেটআপ'),
            icon: 'settings',
            path: '/bd/setup',
          },
          {
            key: 'bd.withholdings',
            label: t('Deductions at source', 'উৎসে কর্তন'),
            icon: 'report',
            path: '/e/bd_compliance/withholding',
          },
          {
            key: 'bd.tax_deposits',
            label: t('Tax challans', 'কর চালান'),
            icon: 'cash',
            path: '/e/bd_compliance/tax_deposit',
          },
          {
            key: 'bd.certificates',
            label: t('Deduction certificates', 'কর্তন সনদ'),
            icon: 'contract',
            path: '/e/bd_compliance/certificate',
          },
          {
            key: 'bd.tax_profiles',
            label: t('Supplier tax profiles', 'সরবরাহকারীর কর প্রোফাইল'),
            icon: 'agent',
            path: '/e/bd_compliance/tax_profile',
          },
          {
            key: 'bd.vat_rates',
            label: t('VAT rates', 'ভ্যাট হার'),
            icon: 'filter',
            path: '/e/bd_compliance/vat_rate',
          },
          {
            key: 'bd.withholding_rates',
            label: t('VDS and TDS rates', 'ভিডিএস ও টিডিএস হার'),
            icon: 'filter',
            path: '/e/bd_compliance/withholding_rate',
          },
        ],
        order: 320,
      },
    ],
  },
});
