// group_housing manifest (docs/08-MODULES/group-housing.md §17, 09 §2.1). Record scope by
// project; the portal set (scope `self`) is the only kind a member user may hold (09 §1.1).
import {
  CRUD_ACTIONS,
  type CustomAction,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';
import { decisionWorkflow, entities, forms, views } from './metadata.js';

const act = (
  action: string,
  en: string,
  bn: string,
  extra: Partial<CustomAction> = {},
): CustomAction => ({ action, label: { en, bn }, ...extra });

type FeatureDefinitionInput = NonNullable<Parameters<typeof defineModule>[0]['features']>[number];

const feature = (
  key: string,
  en: string,
  bn: string,
  description: { en: string; bn: string },
  owns: FeatureDefinitionInput['owns'],
): FeatureDefinitionInput => ({
  key: `group_housing.${key}`,
  label: { en, bn },
  description,
  owns,
});

export const manifest = defineModule({
  key: 'group_housing',
  permissionPrefix: 'gh',
  label: { en: 'Group housing', bn: 'গ্রুপ হাউজিং' },
  dependsOn: ['core_admin', 'accounting', 'real_estate'],
  routePrefix: '/group-housing',
  features: [
    feature(
      'lands',
      'Group lands',
      'গ্রুপের জমি',
      {
        en: 'Land register for group lands (purchase or deal with the landowner), land units and land owners.',
        bn: 'গ্রুপের জমির রেজিস্টার (ক্রয় বা জমির মালিকের সাথে চুক্তি), জমির ইউনিট ও জমির মালিক।',
      },
      {
        permissions: ['gh.land.*', 'gh.land_unit.*', 'menu.gh.lands'],
        documentTypes: ['gh.land'],
        entities: ['group_housing.land', 'group_housing.land_owner'],
        forms: ['gh_land.default'],
        views: ['gh_land.list'],
        menus: ['gh.lands'],
        routes: ['/group-housing/lands*', '/group-housing/land-units*'],
      },
    ),
    feature(
      'groups',
      'Members & Groups',
      'সদস্য ও গ্রুপ',
      {
        en: 'Member register (a person once), Groups on a land with a live unit preview, stay-or-exit decisions.',
        bn: 'সদস্য রেজিস্টার (একজন একবার), জমিভিত্তিক গ্রুপ ও ইউনিটের তাৎক্ষণিক চিত্র, থাকা-বা-বেরোনোর সিদ্ধান্ত।',
      },
      {
        permissions: [
          'gh.member.*',
          'gh.group.*',
          'gh.group_decision.*',
          'gh.roster.*',
          'menu.gh.members',
          'menu.gh.groups',
          'menu.gh.decisions',
          'menu.gh.roster',
        ],
        documentTypes: ['gh.member'],
        entities: [
          'group_housing.member',
          'group_housing.group',
          'group_housing.group_decision',
          'group_housing.roster',
        ],
        forms: [
          'gh_member.default',
          'gh_group.default',
          'gh_group_decision.default',
          'gh_roster.default',
        ],
        views: ['gh_member.list', 'gh_group.list', 'gh_group_decision.list', 'gh_roster.list'],
        workflows: ['group_decision'],
        menus: ['gh.members', 'gh.groups', 'gh.decisions', 'gh.roster'],
        routes: ['/group-housing/members*', '/group-housing/groups*'],
      },
    ),
    feature(
      'unit_sales',
      'Land unit sales',
      'জমির ইউনিট বিক্রয়',
      {
        en: 'Land unit sales to members, payments and receipts (company books).',
        bn: 'সদস্যদের কাছে জমির ইউনিট বিক্রয়, পেমেন্ট ও রসিদ (কোম্পানির হিসাব)।',
      },
      { permissions: ['gh.unit_sale.*'] },
    ),
    feature(
      'projects',
      'Group projects',
      'গ্রুপ প্রকল্প',
      {
        en: 'Group projects, requirements, the roster and unassigned lands and Groups.',
        bn: 'গ্রুপ প্রকল্প, চাহিদা, সদস্য তালিকা ও প্রকল্পবিহীন জমি ও গ্রুপ।',
      },
      { permissions: ['gh.project.*'] },
    ),
    feature(
      'committees',
      'Committees',
      'কমিটি',
      {
        en: 'Project committees and seats held by roster members.',
        bn: 'প্রকল্প কমিটি ও তালিকাভুক্ত সদস্যদের পদ।',
      },
      { permissions: ['gh.committee.*'] },
    ),
    feature(
      'planning',
      'Planning',
      'পরিকল্পনা',
      {
        en: 'BOQ, budget, plan versions, installment plan derivation, tasks and milestones.',
        bn: 'বিওকিউ, বাজেট, পরিকল্পনার সংস্করণ, কিস্তি নির্ধারণ, কাজ ও মাইলফলক।',
      },
      { permissions: ['gh.plan.*', 'gh.installment_plan.*'] },
    ),
    feature(
      'funding',
      'Joint account funding',
      'যৌথ হিসাবে অর্থায়ন',
      {
        en: 'The project joint account (fund book), monthly collection, member ledger and reconciliation.',
        bn: 'প্রকল্পের যৌথ হিসাব (তহবিল বই), মাসিক আদায়, সদস্য খতিয়ান ও মিলকরণ।',
      },
      { permissions: ['gh.deposit.*', 'gh.reconcile.*'] },
    ),
    feature(
      'execution',
      'Execution',
      'বাস্তবায়ন',
      {
        en: 'Task board with the funding check, overrun cover, expenses and spend by category.',
        bn: 'অর্থায়ন যাচাইসহ কাজের বোর্ড, অতিরিক্ত ব্যয় পূরণ, খরচ ও খাতভিত্তিক ব্যয়।',
      },
      { permissions: ['gh.task.*', 'gh.expense.*', 'gh.overrun.*'] },
    ),
    feature(
      'replacement',
      'Defaults & replacement',
      'খেলাপি ও প্রতিস্থাপন',
      {
        en: 'Defaulters, member replacement with settlement and the ownership transfer checklist.',
        bn: 'খেলাপি, নিষ্পত্তিসহ সদস্য প্রতিস্থাপন ও মালিকানা হস্তান্তর চেকলিস্ট।',
      },
      { permissions: ['gh.replacement.*', 'gh.settlement.*', 'gh.transfer_checklist.*'] },
    ),
    feature(
      'allocation',
      'Lottery & allocation',
      'লটারি ও বরাদ্দ',
      {
        en: 'Entitlement check, verifiable lottery, allocation, handover and project closure.',
        bn: 'প্রাপ্যতা যাচাই, যাচাইযোগ্য লটারি, বরাদ্দ, হস্তান্তর ও প্রকল্প সমাপ্তি।',
      },
      { permissions: ['gh.lottery.*', 'gh.allocation.*', 'gh.closure.*'] },
    ),
    feature(
      'portal',
      'Member portal',
      'সদস্য পোর্টাল',
      {
        en: 'Members follow their installments, apartment and project progress.',
        bn: 'সদস্যরা নিজেদের কিস্তি, ফ্ল্যাট ও প্রকল্পের অগ্রগতি দেখেন।',
      },
      { permissions: ['gh.portal.*'] },
    ),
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
      ...CRUD_ACTIONS,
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
    ...menuPermissions([
      { key: 'gh.lands', label: { en: 'Group lands', bn: 'গ্রুপের জমি' } },
      { key: 'gh.members', label: { en: 'Members', bn: 'সদস্য' } },
      { key: 'gh.groups', label: { en: 'Groups', bn: 'গ্রুপ' } },
      { key: 'gh.decisions', label: { en: 'Group decisions', bn: 'গ্রুপের সিদ্ধান্ত' } },
      { key: 'gh.roster', label: { en: 'Project roster', bn: 'প্রকল্পের সদস্য তালিকা' } },
    ]),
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
  components: [
    {
      key: 'gh.LandUnits',
      label: {
        en: 'Land units grid (generate, reserve, release)',
        bn: 'জমির ইউনিট (তৈরি, সংরক্ষণ, মুক্ত)',
      },
      entity: 'group_housing.land',
    },
    {
      key: 'gh.GroupBuilder',
      label: { en: 'Group builder (members and their units)', bn: 'গ্রুপ গঠন (সদস্য ও তাঁদের ইউনিট)' },
      entity: 'group_housing.group',
    },
  ],
  hooks: [
    {
      key: HOOK_KEYS.decisionRecord,
      label: { en: 'Group waits for the decision', bn: 'গ্রুপ সিদ্ধান্তের অপেক্ষায়' },
      entity: 'group_housing.group_decision',
    },
    {
      key: HOOK_KEYS.decisionApprove,
      label: {
        en: 'Apply the decision: stay copies members to the roster; exit ends membership',
        bn: 'সিদ্ধান্ত কার্যকর: থাকলে সদস্যরা তালিকায়; বেরোলে সদস্যপদ শেষ',
      },
      entity: 'group_housing.group_decision',
    },
  ],
  metadata: {
    entities,
    forms,
    views,
    workflows: [decisionWorkflow],
    menus: [
      {
        key: 'gh',
        label: { en: 'Group housing', bn: 'গ্রুপ হাউজিং' },
        items: [
          {
            key: 'gh.lands',
            label: { en: 'Group lands', bn: 'গ্রুপের জমি' },
            icon: 'land',
            path: '/e/group_housing/land',
          },
          {
            key: 'gh.members',
            label: { en: 'Members', bn: 'সদস্য' },
            icon: 'employee',
            path: '/group-housing/members',
          },
          {
            key: 'gh.groups',
            label: { en: 'Groups', bn: 'গ্রুপ' },
            icon: 'agent',
            path: '/e/group_housing/group',
          },
          {
            key: 'gh.decisions',
            label: { en: 'Group decisions', bn: 'গ্রুপের সিদ্ধান্ত' },
            icon: 'approval',
            path: '/e/group_housing/group_decision',
          },
          {
            key: 'gh.roster',
            label: { en: 'Project roster', bn: 'প্রকল্পের সদস্য তালিকা' },
            icon: 'contract',
            path: '/e/group_housing/roster',
          },
        ],
        order: 320,
      },
    ],
  },
});
