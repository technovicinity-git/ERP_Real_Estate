// group_housing manifest (docs/08-MODULES/group-housing.md §17, 09 §2.1). Record scope by
// project; the portal set (scope `self`) is the only kind a member user may hold (09 §1.1).
import {
  CRUD_ACTIONS,
  type CustomAction,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { RECONCILE_JOB } from './funding-service.js';
import { HOOK_KEYS } from './hooks.js';
import { decisionWorkflow, entities, forms, views } from './metadata.js';
import {
  allocEntities,
  allocForms,
  allocTranslations,
  allocViews,
  allotmentLetterTemplate,
  settlementStatementTemplate,
} from './metadata-alloc.js';
import {
  deposit,
  depositForm,
  depositReceiptTemplate,
  depositTranslations,
  depositView,
} from './metadata-deposits.js';
import {
  allocationAutomations,
  executionAutomations,
  FEATURE_AUTOMATIONS,
  FEATURE_MESSAGE_TEMPLATES,
  fundingAutomations,
  noticeMessageTemplates,
  noticeSettings,
  replacementAutomations,
} from './metadata-notices.js';
import {
  committeeWorkflow,
  projectEntities,
  projectForms,
  projectTranslations,
  projectViews,
  unitSaleReceiptTemplate,
} from './metadata-projects.js';
import { companyDashboard, FEATURE_REPORTS, ghReports } from './metadata-reports.js';
import { DEFAULTER_JOB } from './replacement-service.js';

/** Dashboard widgets that read a feature's reports (they go with it). */
const widgetsOf = (reports: readonly string[]) =>
  companyDashboard.widgets
    .filter((w) => reports.includes(w.report))
    .map((w) => `${companyDashboard.key}.${w.key}`);

const act = (
  action: string,
  en: string,
  bn: string,
  extra: Partial<CustomAction> = {},
): CustomAction => ({ action, label: { en, bn }, ...extra });

type FeatureDefinitionInput = NonNullable<Parameters<typeof defineModule>[0]['features']>[number];

/**
 * Features whose entities look up another feature's records (P9-10): a group stands on a land,
 * unit sales, committees, deposits, replacements and allocations are about members of groups.
 * Selecting one adds what it needs; the catalog won't take the needed one away.
 */
const FEATURE_DEPENDS: Record<string, string[]> = {
  groups: ['group_housing.lands'],
  unit_sales: ['group_housing.groups', 'group_housing.lands'],
  committees: ['group_housing.groups'],
  funding: ['group_housing.groups'],
  replacement: ['group_housing.groups'],
  allocation: ['group_housing.groups'],
};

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
  ...(FEATURE_DEPENDS[key] ? { dependsOn: FEATURE_DEPENDS[key] } : {}),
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
      {
        permissions: ['gh.unit_sale.*', 'menu.gh.unit_sales'],
        documentTypes: ['gh.unit_sale', 'gh.unit_sale_receipt'],
        entities: ['group_housing.unit_sale', 'group_housing.unit_sale_payment'],
        forms: ['gh_unit_sale.default', 'gh_unit_sale_payment.default'],
        views: ['gh_unit_sale.list', 'gh_unit_sale_payment.list'],
        printTemplates: ['gh_unit_sale_receipt'],
        reports: [...FEATURE_REPORTS.unit_sales],
        dashboardWidgets: widgetsOf(FEATURE_REPORTS.unit_sales),
        menus: ['gh.unit_sales'],
        routes: ['/group-housing/unit-sales*'],
      },
    ),
    feature(
      'projects',
      'Group projects',
      'গ্রুপ প্রকল্প',
      {
        en: 'Group projects, requirements, the roster and unassigned lands and Groups.',
        bn: 'গ্রুপ প্রকল্প, চাহিদা, সদস্য তালিকা ও প্রকল্পবিহীন জমি ও গ্রুপ।',
      },
      {
        permissions: ['gh.project.*', 'menu.gh.projects', 'menu.gh.unassigned'],
        entities: ['group_housing.project_requirement', 'group_housing.apartment_type'],
        forms: ['gh_project_requirement.default'],
        views: ['gh_project_requirement.list'],
        menus: ['gh.projects', 'gh.unassigned'],
        routes: ['/group-housing/projects*', '/group-housing/unassigned'],
      },
    ),
    feature(
      'committees',
      'Committees',
      'কমিটি',
      {
        en: 'Project committees and seats held by roster members.',
        bn: 'প্রকল্প কমিটি ও তালিকাভুক্ত সদস্যদের পদ।',
      },
      {
        permissions: ['gh.committee.*', 'menu.gh.committees'],
        entities: ['group_housing.committee', 'group_housing.committee_seat'],
        forms: ['gh_committee.default'],
        views: ['gh_committee.list'],
        workflows: ['committee_registration'],
        menus: ['gh.committees'],
      },
    ),
    feature(
      'planning',
      'Planning',
      'পরিকল্পনা',
      {
        en: 'BOQ, budget, plan versions, installment plan derivation, tasks and milestones.',
        bn: 'বিওকিউ, বাজেট, পরিকল্পনার সংস্করণ, কিস্তি নির্ধারণ, কাজ ও মাইলফলক।',
      },
      {
        permissions: ['gh.plan.*', 'gh.installment_plan.*', 'menu.gh.planning'],
        reports: [...FEATURE_REPORTS.planning],
        dashboardWidgets: widgetsOf(FEATURE_REPORTS.planning),
        menus: ['gh.planning'],
        routes: ['/group-housing/planning*', '/group-housing/plan-versions*'],
      },
    ),
    feature(
      'funding',
      'Joint account funding',
      'যৌথ হিসাবে অর্থায়ন',
      {
        en: 'The project joint account (fund book), monthly collection, member ledger and reconciliation.',
        bn: 'প্রকল্পের যৌথ হিসাব (তহবিল বই), মাসিক আদায়, সদস্য খতিয়ান ও মিলকরণ।',
      },
      {
        permissions: ['gh.deposit.*', 'gh.reconcile.*', 'menu.gh.funding'],
        documentTypes: ['gh.deposit'],
        entities: ['group_housing.deposit'],
        forms: ['gh_deposit.default'],
        views: ['gh_deposit.list'],
        printTemplates: ['gh_deposit_receipt'],
        reports: [...FEATURE_REPORTS.funding],
        dashboardWidgets: widgetsOf(FEATURE_REPORTS.funding),
        automations: FEATURE_AUTOMATIONS.funding,
        messageTemplates: FEATURE_MESSAGE_TEMPLATES.funding,
        menus: ['gh.funding'],
        jobs: [RECONCILE_JOB],
        routes: ['/group-housing/funding*', '/group-housing/deposits*'],
      },
    ),
    feature(
      'execution',
      'Execution',
      'বাস্তবায়ন',
      {
        en: 'Task board with the funding check, overrun cover, expenses and spend by category.',
        bn: 'অর্থায়ন যাচাইসহ কাজের বোর্ড, অতিরিক্ত ব্যয় পূরণ, খরচ ও খাতভিত্তিক ব্যয়।',
      },
      {
        permissions: ['gh.task.*', 'gh.expense.*', 'gh.overrun.*', 'menu.gh.execution'],
        automations: FEATURE_AUTOMATIONS.execution,
        messageTemplates: FEATURE_MESSAGE_TEMPLATES.execution,
        menus: ['gh.execution'],
        routes: ['/group-housing/execution*', '/group-housing/tasks*', '/group-housing/overruns*'],
      },
    ),
    feature(
      'replacement',
      'Defaults & replacement',
      'খেলাপি ও প্রতিস্থাপন',
      {
        en: 'Defaulters, member replacement with settlement and the ownership transfer checklist.',
        bn: 'খেলাপি, নিষ্পত্তিসহ সদস্য প্রতিস্থাপন ও মালিকানা হস্তান্তর চেকলিস্ট।',
      },
      {
        permissions: [
          'gh.replacement.*',
          'gh.settlement.*',
          'gh.transfer_checklist.*',
          'menu.gh.replacement',
        ],
        documentTypes: ['gh.replacement'],
        entities: ['group_housing.settlement'],
        forms: ['gh_settlement.default'],
        views: ['gh_settlement.list'],
        printTemplates: ['gh_settlement_statement'],
        reports: [...FEATURE_REPORTS.replacement],
        dashboardWidgets: widgetsOf(FEATURE_REPORTS.replacement),
        automations: FEATURE_AUTOMATIONS.replacement,
        messageTemplates: FEATURE_MESSAGE_TEMPLATES.replacement,
        menus: ['gh.replacement'],
        jobs: [DEFAULTER_JOB],
        routes: ['/group-housing/replacement*', '/group-housing/replacements*'],
      },
    ),
    feature(
      'allocation',
      'Lottery & allocation',
      'লটারি ও বরাদ্দ',
      {
        en: 'Entitlement check, verifiable lottery, allocation, handover and project closure.',
        bn: 'প্রাপ্যতা যাচাই, যাচাইযোগ্য লটারি, বরাদ্দ, হস্তান্তর ও প্রকল্প সমাপ্তি।',
      },
      {
        permissions: ['gh.lottery.*', 'gh.allocation.*', 'gh.closure.*', 'menu.gh.allocation'],
        documentTypes: ['gh.lottery'],
        entities: ['group_housing.allocation'],
        forms: ['gh_allocation.default'],
        views: ['gh_allocation.list'],
        printTemplates: ['gh_allotment_letter'],
        reports: [...FEATURE_REPORTS.allocation],
        dashboardWidgets: widgetsOf(FEATURE_REPORTS.allocation),
        automations: FEATURE_AUTOMATIONS.allocation,
        messageTemplates: FEATURE_MESSAGE_TEMPLATES.allocation,
        menus: ['gh.allocation'],
        routes: [
          '/group-housing/allocation*',
          '/group-housing/draws*',
          '/group-housing/allocations*',
        ],
      },
    ),
    feature(
      'portal',
      'Member portal',
      'সদস্য পোর্টাল',
      {
        en: 'Members follow their installments, apartment and project progress.',
        bn: 'সদস্যরা নিজেদের কিস্তি, ফ্ল্যাট ও প্রকল্পের অগ্রগতি দেখেন।',
      },
      {
        permissions: ['gh.portal.*'],
        messageTemplates: ['gh.portal_invitation'],
        routes: ['/group-housing/portal*'],
      },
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
    ...entityPermissions('gh.unit_sale', { en: 'land unit sales', bn: 'জমির ইউনিট বিক্রয়' }, [
      'read',
      'create',
      act('collect', 'Receive land unit payments', 'জমির ইউনিটের টাকা গ্রহণ'),
      act('cancel', 'Cancel land unit sales and receipts', 'জমির ইউনিট বিক্রয় ও রসিদ বাতিল', {
        risk: 'high',
      }),
    ]),
    ...entityPermissions('gh.project', { en: 'group projects', bn: 'গ্রুপ প্রকল্প' }, CRUD_ACTIONS),
    ...entityPermissions(
      'gh.roster',
      { en: 'project rosters', bn: 'প্রকল্পের তালিকা' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('gh.committee', { en: 'committees', bn: 'কমিটি' }, CRUD_ACTIONS),
    ...entityPermissions('gh.plan', { en: 'project plans', bn: 'প্রকল্প পরিকল্পনা' }, [
      'read',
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
      'read',
      'create',
      'cancel',
    ]),
    ...entityPermissions('gh.reconcile', { en: 'fund reconciliation', bn: 'তহবিল মিলানো' }, [
      act('run', 'Run fund reconciliation', 'তহবিল মিলানো চালানো'),
    ]),
    ...entityPermissions('gh.replacement', { en: 'member replacements', bn: 'সদস্য প্রতিস্থাপন' }, [
      ...CRUD_ACTIONS,
      act('submit', 'Submit member replacements', 'সদস্য প্রতিস্থাপন জমা'),
      act('approve', 'Approve member replacements', 'সদস্য প্রতিস্থাপন অনুমোদন', { risk: 'high' }),
    ]),
    ...entityPermissions('gh.settlement', { en: 'settlements', bn: 'নিষ্পত্তি' }, CRUD_ACTIONS),
    ...entityPermissions(
      'gh.transfer_checklist',
      { en: 'transfer checklists', bn: 'হস্তান্তর চেকলিস্ট' },
      [act('complete', 'Complete transfer checklists', 'হস্তান্তর চেকলিস্ট সম্পন্ন')],
    ),
    ...entityPermissions('gh.lottery', { en: 'lotteries', bn: 'লটারি' }, [
      'read',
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
      { key: 'gh.unit_sales', label: { en: 'Land unit sales', bn: 'জমির ইউনিট বিক্রয়' } },
      { key: 'gh.projects', label: { en: 'Group projects', bn: 'গ্রুপ প্রকল্প' } },
      { key: 'gh.unassigned', label: { en: 'Unassigned', bn: 'প্রকল্পবিহীন' } },
      { key: 'gh.committees', label: { en: 'Committees', bn: 'কমিটি' } },
      { key: 'gh.planning', label: { en: 'Planning', bn: 'পরিকল্পনা' } },
      { key: 'gh.funding', label: { en: 'Joint accounts', bn: 'যৌথ হিসাব' } },
      { key: 'gh.execution', label: { en: 'Task board', bn: 'কাজের বোর্ড' } },
      { key: 'gh.replacement', label: { en: 'Defaults & replacement', bn: 'খেলাপি ও প্রতিস্থাপন' } },
      { key: 'gh.allocation', label: { en: 'Lottery & allocation', bn: 'লটারি ও বরাদ্দ' } },
      { key: 'gh.overview', label: { en: 'Group housing overview', bn: 'গ্রুপ হাউজিং সারসংক্ষেপ' } },
      { key: 'gh.reports', label: { en: 'Group housing reports', bn: 'গ্রুপ হাউজিং রিপোর্ট' } },
    ]),
  ],
  // The portal invitation (P5b-12): SMS / e-mail through the client's providers.
  messageTemplates: [
    // Default automations' messages (§16, P5b-13).
    ...noticeMessageTemplates,
    {
      key: 'gh.portal_invitation',
      label: { en: 'Member portal invitation', bn: 'সদস্য পোর্টালের আমন্ত্রণ' },
      variables: [
        { name: 'memberName', label: { en: 'Member', bn: 'সদস্য' }, example: 'Rahim Uddin' },
        { name: 'username', label: { en: 'Username', bn: 'ইউজারনেম' }, example: 'mem-00042' },
        {
          name: 'link',
          label: { en: 'Invitation link', bn: 'আমন্ত্রণ লিংক' },
          example: 'https://erp.example.com/portal/invite?token=…',
        },
        { name: 'days', label: { en: 'Valid for (days)', bn: 'মেয়াদ (দিন)' }, example: '7' },
      ],
      defaults: {
        sms: {
          en: {
            body: 'Dear {{memberName}}, follow your installments and apartment online. Set your password within {{days}} days: {{link}} (username {{username}})',
          },
          bn: {
            body: 'প্রিয় {{memberName}}, অনলাইনে আপনার কিস্তি ও ফ্ল্যাটের খবর দেখুন। {{days}} দিনের মধ্যে পাসওয়ার্ড দিন: {{link}} (ইউজারনেম {{username}})',
          },
        },
        email: {
          en: {
            subject: 'Your member portal invitation',
            body: 'Dear {{memberName}},\n\nYou can now follow your installments, payments, apartment and the project online. Set your password within {{days}} days:\n{{link}}\n\nYour username: {{username}}',
          },
          bn: {
            subject: 'সদস্য পোর্টালের আমন্ত্রণ',
            body: 'প্রিয় {{memberName}},\n\nএখন অনলাইনে আপনার কিস্তি, পরিশোধ, ফ্ল্যাট ও প্রকল্পের খবর দেখতে পারবেন। {{days}} দিনের মধ্যে পাসওয়ার্ড দিন:\n{{link}}\n\nআপনার ইউজারনেম: {{username}}',
          },
        },
      },
    },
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
    {
      key: 'gh.unit_sale',
      label: { en: 'Land unit sale', bn: 'জমির ইউনিট বিক্রয়' },
      prefix: 'LUS',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'gh.replacement',
      label: { en: 'Member replacement', bn: 'সদস্য প্রতিস্থাপন' },
      prefix: 'RP',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'gh.lottery',
      label: { en: 'Lottery draw', bn: 'লটারি ড্র' },
      prefix: 'LD',
      defaultFormat: '{PREFIX}-{FY}-{####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'gh.deposit',
      label: { en: 'Member deposit receipt', bn: 'সদস্যের জমার রসিদ' },
      prefix: 'DP',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: 'gh.unit_sale_receipt',
      label: { en: 'Land unit money receipt', bn: 'জমির ইউনিটের মানি রিসিট' },
      prefix: 'LR',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
  ],
  // Company-book accounts of land unit sales (company template 1125, 4105, 1144, 5102).
  accountMappings: [
    {
      key: 'gh.land_receivable',
      label: { en: 'Land unit receivable', bn: 'জমির ইউনিটের প্রাপ্য' },
      accountType: 'asset',
    },
    {
      key: 'gh.land_sales',
      label: { en: 'Land unit sales', bn: 'জমির ইউনিট বিক্রয়' },
      accountType: 'income',
    },
    {
      key: 'gh.land_inventory',
      label: { en: 'Land held for sale', bn: 'বিক্রয়যোগ্য জমি' },
      accountType: 'asset',
    },
    {
      key: 'gh.land_cost',
      label: { en: 'Cost of land sold', bn: 'বিক্রীত জমির খরচ' },
      accountType: 'expense',
    },
    // Joint account (fund book, template project_joint_account) and the company's 5106.
    {
      key: 'gh.member_deposits',
      label: { en: 'Member deposits (joint account)', bn: 'সদস্যদের জমা (যৌথ হিসাব)' },
      accountType: 'liability',
    },
    {
      key: 'gh.member_receivable',
      label: { en: 'Member installments receivable', bn: 'সদস্যদের প্রাপ্য কিস্তি' },
      accountType: 'asset',
    },
    {
      key: 'gh.construction_wip',
      label: { en: 'Construction WIP — other', bn: 'চলমান নির্মাণ — অন্যান্য' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_piling',
      label: { en: 'Construction WIP — piling', bn: 'চলমান নির্মাণ — পাইলিং' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_structure',
      label: { en: 'Construction WIP — structure', bn: 'চলমান নির্মাণ — কাঠামো' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_finishing',
      label: { en: 'Construction WIP — finishing', bn: 'চলমান নির্মাণ — ফিনিশিং' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_lift_generator',
      label: { en: 'Construction WIP — lift and generator', bn: 'চলমান নির্মাণ — লিফট ও জেনারেটর' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_amenities',
      label: { en: 'Construction WIP — amenities', bn: 'চলমান নির্মাণ — সুযোগ-সুবিধা' },
      accountType: 'asset',
    },
    {
      key: 'gh.wip_design',
      label: { en: 'Construction WIP — design and approval', bn: 'চলমান নির্মাণ — নকশা ও অনুমোদন' },
      accountType: 'asset',
    },
    {
      key: 'gh.contractor_payable',
      label: {
        en: 'Supplier and contractor payables (joint account)',
        bn: 'সরবরাহকারী ও ঠিকাদারের পাওনা (যৌথ হিসাব)',
      },
      accountType: 'liability',
    },
    {
      key: 'gh.refund_payable',
      label: { en: 'Refunds payable to members', bn: 'সদস্যদের ফেরতযোগ্য' },
      accountType: 'liability',
    },
    {
      key: 'gh.forfeiture_income',
      label: { en: 'Forfeitures from replaced members', bn: 'বাজেয়াপ্ত অর্থ' },
      accountType: 'income',
    },
    {
      key: 'gh.contingency_reserve',
      label: { en: 'Contingency reserve', bn: 'আকস্মিক ব্যয় সংরক্ষণ' },
      accountType: 'equity',
    },
    {
      key: 'gh.project_support',
      label: { en: 'Group project support (company)', bn: 'গ্রুপ প্রকল্পে সহায়তা (কোম্পানি)' },
      accountType: 'expense',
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
    {
      key: 'gh.PortalAccess',
      label: {
        en: 'Member portal access (invite, disable)',
        bn: 'সদস্য পোর্টালে প্রবেশ (আমন্ত্রণ, বন্ধ)',
      },
      entity: 'group_housing.member',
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
    {
      key: HOOK_KEYS.committeeRegister,
      label: {
        en: 'Register the committee: needs seats; stamps the date',
        bn: 'কমিটি নিবন্ধন: পদ পূরণ আবশ্যক; তারিখ লিপিবদ্ধ',
      },
      entity: 'group_housing.committee',
    },
  ],
  metadata: {
    entities: [...entities, ...projectEntities, ...allocEntities, deposit],
    forms: [...forms, ...projectForms, ...allocForms, depositForm],
    views: [...views, ...projectViews, ...allocViews, depositView],
    workflows: [decisionWorkflow, committeeWorkflow],
    printTemplates: [
      unitSaleReceiptTemplate,
      settlementStatementTemplate,
      allotmentLetterTemplate,
      depositReceiptTemplate,
    ],
    translations: [...projectTranslations, ...allocTranslations, ...depositTranslations],
    reports: ghReports,
    dashboards: [companyDashboard],
    settings: noticeSettings,
    automations: [
      ...fundingAutomations,
      ...replacementAutomations,
      ...executionAutomations,
      ...allocationAutomations,
    ],
    menus: [
      {
        key: 'gh',
        label: { en: 'Group housing', bn: 'গ্রুপ হাউজিং' },
        items: [
          {
            key: 'gh.overview',
            label: { en: 'Overview', bn: 'সারসংক্ষেপ' },
            icon: 'dashboard',
            path: '/group-housing/overview',
          },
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
          {
            key: 'gh.unit_sales',
            label: { en: 'Land unit sales', bn: 'জমির ইউনিট বিক্রয়' },
            icon: 'money-receipt',
            path: '/group-housing/unit-sales',
          },
          {
            key: 'gh.projects',
            label: { en: 'Group projects', bn: 'গ্রুপ প্রকল্প' },
            icon: 'project',
            path: '/group-housing/projects',
          },
          {
            key: 'gh.unassigned',
            label: { en: 'Unassigned', bn: 'প্রকল্পবিহীন' },
            icon: 'alert',
            path: '/group-housing/unassigned',
          },
          {
            key: 'gh.committees',
            label: { en: 'Committees', bn: 'কমিটি' },
            icon: 'agent',
            path: '/e/group_housing/committee',
          },
          {
            key: 'gh.planning',
            label: { en: 'Planning', bn: 'পরিকল্পনা' },
            icon: 'report',
            path: '/group-housing/planning',
          },
          {
            key: 'gh.funding',
            label: { en: 'Joint accounts', bn: 'যৌথ হিসাব' },
            icon: 'bank',
            path: '/group-housing/funding',
          },
          {
            key: 'gh.execution',
            label: { en: 'Task board', bn: 'কাজের বোর্ড' },
            icon: 'construction',
            path: '/group-housing/execution',
          },
          {
            key: 'gh.replacement',
            label: { en: 'Defaults & replacement', bn: 'খেলাপি ও প্রতিস্থাপন' },
            icon: 'agent',
            path: '/group-housing/replacement',
          },
          {
            key: 'gh.allocation',
            label: { en: 'Lottery & allocation', bn: 'লটারি ও বরাদ্দ' },
            icon: 'key',
            path: '/group-housing/allocation',
          },
          {
            key: 'gh.reports',
            label: { en: 'Reports', bn: 'রিপোর্ট' },
            icon: 'report',
            path: '/group-housing/reports',
          },
        ],
        order: 320,
      },
    ],
  },
});
