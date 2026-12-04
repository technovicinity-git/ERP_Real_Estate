// group_housing manifest (docs/08-MODULES/group-housing.md §17, 09 §2.1). Record scope by
// project; the portal set (scope `self`) is the only kind a member user may hold (09 §1.1).
import {
  CRUD_ACTIONS,
  type CustomAction,
  defineModule,
  entityPermissions,
} from '@nexus/core-metadata';

const act = (
  action: string,
  en: string,
  bn: string,
  extra: Partial<CustomAction> = {},
): CustomAction => ({ action, label: { en, bn }, ...extra });

export const manifest = defineModule({
  key: 'group_housing',
  permissionPrefix: 'gh',
  label: { en: 'Group housing', bn: 'গ্রুপ হাউজিং' },
  dependsOn: ['core_admin', 'accounting', 'real_estate'],
  features: [
    {
      key: 'group_housing.portal',
      label: { en: 'Member portal', bn: 'সদস্য পোর্টাল' },
      owns: { permissions: ['gh.portal.*'] },
    },
    {
      key: 'group_housing.lottery',
      label: { en: 'Lottery & allocation', bn: 'লটারি ও বরাদ্দ' },
      owns: { permissions: ['gh.lottery.*', 'gh.allocation.*'] },
    },
  ],
  permissions: [
    ...entityPermissions('gh.land', { en: 'lands', bn: 'জমি' }, CRUD_ACTIONS),
    ...entityPermissions('gh.land_unit', { en: 'land units', bn: 'জমির ইউনিট' }, [
      act('reserve', 'Reserve land units', 'জমির ইউনিট সংরক্ষণ'),
      act('sell', 'Sell land units', 'জমির ইউনিট বিক্রয়', { risk: 'medium' }),
      act('release', 'Release land units', 'জমির ইউনিট ছেড়ে দেওয়া'),
    ]),
    ...entityPermissions('gh.member', { en: 'members', bn: 'সদস্য' }, CRUD_ACTIONS),
    ...entityPermissions('gh.group', { en: 'groups', bn: 'গ্রুপ' }, CRUD_ACTIONS),
    ...entityPermissions('gh.group_decision', { en: 'group decisions', bn: 'গ্রুপের সিদ্ধান্ত' }, [
      act('record', 'Record group decisions', 'গ্রুপের সিদ্ধান্ত লিপিবদ্ধ'),
      'approve',
    ]),
    ...entityPermissions(
      'gh.unit_sale',
      { en: 'land unit sales', bn: 'জমির ইউনিট বিক্রয়' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('gh.project', { en: 'group projects', bn: 'গ্রুপ প্রকল্প' }, CRUD_ACTIONS),
    ...entityPermissions(
      'gh.roster',
      { en: 'project rosters', bn: 'প্রকল্পের তালিকা' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('gh.committee', { en: 'committees', bn: 'কমিটি' }, CRUD_ACTIONS),
    ...entityPermissions('gh.plan', { en: 'project plans', bn: 'প্রকল্প পরিকল্পনা' }, [
      act('edit', 'Edit project plans', 'প্রকল্প পরিকল্পনা সম্পাদনা'),
      act('submit', 'Submit project plans', 'প্রকল্প পরিকল্পনা জমা'),
      'approve',
    ]),
    ...entityPermissions('gh.installment_plan', { en: 'installment plans', bn: 'কিস্তি পরিকল্পনা' }, [
      act('derive', 'Derive installment plans', 'কিস্তি পরিকল্পনা নির্ধারণ'),
    ]),
    ...entityPermissions('gh.task', { en: 'construction tasks', bn: 'নির্মাণ কাজ' }, [
      ...CRUD_ACTIONS,
      act('fund', 'Pass the funding check of tasks', 'কাজের অর্থায়ন যাচাই পাস', {
        risk: 'high',
        supportsLimit: true,
      }),
    ]),
    ...entityPermissions('gh.expense', { en: 'task expenses', bn: 'কাজের খরচ' }, CRUD_ACTIONS),
    ...entityPermissions('gh.overrun', { en: 'cost overruns', bn: 'অতিরিক্ত ব্যয়' }, ['approve']),
    ...entityPermissions('gh.deposit', { en: 'member deposits', bn: 'সদস্যের জমা' }, [
      'create',
      'cancel',
    ]),
    ...entityPermissions('gh.reconcile', { en: 'fund reconciliation', bn: 'তহবিল মিলানো' }, [
      act('run', 'Run fund reconciliation', 'তহবিল মিলানো চালানো'),
    ]),
    ...entityPermissions(
      'gh.replacement',
      { en: 'member replacements', bn: 'সদস্য প্রতিস্থাপন' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('gh.settlement', { en: 'settlements', bn: 'নিষ্পত্তি' }, CRUD_ACTIONS),
    ...entityPermissions(
      'gh.transfer_checklist',
      { en: 'transfer checklists', bn: 'হস্তান্তর চেকলিস্ট' },
      [act('complete', 'Complete transfer checklists', 'হস্তান্তর চেকলিস্ট সম্পন্ন')],
    ),
    ...entityPermissions('gh.lottery', { en: 'lotteries', bn: 'লটারি' }, [
      act('prepare', 'Prepare lottery draws', 'লটারি প্রস্তুত'),
      act('draw', 'Run lottery draws', 'লটারি ড্র', { risk: 'high' }),
      act('redraw', 'Redraw lotteries', 'পুনরায় লটারি ড্র', { risk: 'high' }),
    ]),
    ...entityPermissions(
      'gh.allocation',
      { en: 'apartment allocations', bn: 'ফ্ল্যাট বরাদ্দ' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions(
      'gh.closure',
      { en: 'project closures', bn: 'প্রকল্প সমাপ্তি' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('gh.report', { en: 'group housing reports', bn: 'গ্রুপ হাউজিং রিপোর্ট' }, [
      'read',
      'export',
      'print',
    ]),
    // Member portal (09 §1.1): scope `self` only.
    ...entityPermissions(
      'gh.portal.account',
      { en: 'own account', bn: 'নিজের অ্যাকাউন্ট' },
      ['read', 'update'],
      {
        portal: true,
      },
    ),
    ...entityPermissions(
      'gh.portal.installments',
      { en: 'own installments', bn: 'নিজের কিস্তি' },
      ['read'],
      {
        portal: true,
      },
    ),
    ...entityPermissions(
      'gh.portal.apartment',
      { en: 'own apartment', bn: 'নিজের ফ্ল্যাট' },
      ['read'],
      {
        portal: true,
      },
    ),
    ...entityPermissions(
      'gh.portal.progress',
      { en: 'project progress', bn: 'প্রকল্পের অগ্রগতি' },
      ['read'],
      {
        portal: true,
      },
    ),
    ...entityPermissions(
      'gh.portal',
      { en: 'installments online', bn: 'অনলাইনে কিস্তি' },
      [act('pay', 'Pay installments online', 'অনলাইনে কিস্তি পরিশোধ')],
      { portal: true },
    ),
  ],
  // Numbered documents (03 §10, P1-09).
  documentTypes: [
    {
      key: 'gh.member',
      label: { en: 'Member number', bn: 'সদস্য নম্বর' },
      prefix: 'MEM',
      defaultFormat: '{PREFIX}-{#####}',
      defaultReset: 'never',
    },
    {
      key: 'gh.land',
      label: { en: 'Land code', bn: 'জমির কোড' },
      prefix: 'LND',
      defaultFormat: '{PREFIX}-{####}',
      defaultReset: 'never',
    },
  ],
});
