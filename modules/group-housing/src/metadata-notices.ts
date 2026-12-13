// Default automations and their messages (08-MODULES/group-housing.md §16, P5b-13). Metadata, so
// our team changes them per client in Studio (wording, timing, turning one off) without code.
//   - Members: SMS and e-mail N days before an installment is due (setting
//     `group_housing.reminder_days_before`, default 5; an installment is due on the last day of its
//     month), a weekly overdue SMS (Saturdays), the lottery result by SMS (the portal shows it on
//     the Apartment page) and "your apartment can be handed over" by SMS.
//   - Office (in-app, to the holders of a permission key): a member flagged as defaulter →
//     replacement approvers (the committee's office side); a task funded or blocked by funds → the
//     project manager (else those who fund tasks); a reconciliation difference → those who
//     reconcile joint accounts.
// Reminders read the roster facts (`NoticeService.rosterFacts`); the event automations read the
// event's own values. SMS / e-mail go through the client's providers; without one configured they
// are logged as failed in the message log, nothing else breaks. Times are Asia/Dhaka.
import type {
  AutomationInput,
  MessageTemplateDeclaration,
  SettingDefinition,
} from '@nexus/core-metadata';

import {
  defaulterFlagged,
  handoverReady,
  lotteryPublished,
  reconciliationDifference,
  taskBlocked,
  taskFunded,
} from './events.js';
import {
  DEFAULTER_TEMPLATE,
  DUE_REMINDER_TEMPLATE,
  HANDOVER_TEMPLATE,
  LOTTERY_TEMPLATE,
  OVERDUE_REMINDER_TEMPLATE,
  RECONCILIATION_TEMPLATE,
  TASK_BLOCKED_TEMPLATE,
  TASK_FUNDED_TEMPLATE,
} from './notice-service.js';

const t = (en: string, bn: string) => ({ en, bn });
const v = (name: string, en: string, bn: string, example: string) => ({
  name,
  label: t(en, bn),
  example,
});

export const REMINDER_DAYS_SETTING = 'group_housing.reminder_days_before';

export const noticeSettings: SettingDefinition[] = [
  {
    key: REMINDER_DAYS_SETTING,
    type: 'int',
    label: t(
      'Remind members before an installment is due (days)',
      'কিস্তির নির্ধারিত তারিখের আগে সদস্যকে মনে করানো (দিন)',
    ),
    help: t(
      'An installment is due on the last day of its month; the SMS and e-mail go this many days before.',
      'কিস্তি মাসের শেষ দিনে প্রদেয়; এত দিন আগে এসএমএস ও ই-মেইল যায়।',
    ),
    default: 5,
    min: 1,
    max: 25,
    vendorLocked: false,
    group: 'reminders',
  },
];

const member = v('memberName', 'Member', 'সদস্য', 'Rahim Uddin');
const project = v('projectName', 'Project', 'প্রকল্প', 'Green Valley Group Project');
const company = v('companyName', 'Company', 'কোম্পানি', 'Nexus Developers Ltd.');
const taskName = v('taskName', 'Task', 'কাজ', 'Piling, block A');

export const noticeMessageTemplates: MessageTemplateDeclaration[] = [
  {
    key: DUE_REMINDER_TEMPLATE,
    label: t('Installment due reminder (member)', 'কিস্তির তারিখ মনে করানো (সদস্য)'),
    variables: [
      member,
      v('nextDueAmount', 'Amount due', 'প্রদেয় টাকা', '25000'),
      v('nextDueDate', 'Due date', 'নির্ধারিত তারিখ', '2026-12-31'),
      v('memberNo', 'Member no.', 'সদস্য নং', 'MEM-00042'),
      project,
      company,
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{memberName}}, your installment of {{nextDueAmount|money}} for {{projectName}} is due by {{nextDueDate|date}}. Please ignore if already paid. {{companyName}}',
        },
        bn: {
          body: 'প্রিয় {{memberName}}, {{projectName}}-এর {{nextDueAmount|money}} কিস্তি {{nextDueDate|date}} তারিখের মধ্যে প্রদেয়। ইতিমধ্যে পরিশোধ করে থাকলে উপেক্ষা করুন। {{companyName}}',
        },
      },
      email: {
        en: {
          subject: 'Installment due by {{nextDueDate|date}} — {{projectName}}',
          body: 'Dear {{memberName}},\n\nYour installment of {{nextDueAmount|money}} for {{projectName}} (member {{memberNo}}) is due by {{nextDueDate|date}}. You can follow your installments and receipts in the member portal.\n\nPlease ignore this if you have paid already.\n\n{{companyName}}',
        },
        bn: {
          subject: 'কিস্তি {{nextDueDate|date}} তারিখের মধ্যে প্রদেয় — {{projectName}}',
          body: 'প্রিয় {{memberName}},\n\n{{projectName}}-এর (সদস্য {{memberNo}}) {{nextDueAmount|money}} কিস্তি {{nextDueDate|date}} তারিখের মধ্যে প্রদেয়। সদস্য পোর্টালে আপনার কিস্তি ও রসিদ দেখতে পারবেন।\n\nইতিমধ্যে পরিশোধ করে থাকলে উপেক্ষা করুন।\n\n{{companyName}}',
        },
      },
    },
  },
  {
    key: OVERDUE_REMINDER_TEMPLATE,
    label: t('Overdue installments (member)', 'বকেয়া কিস্তি (সদস্য)'),
    variables: [
      member,
      v('overdueAmount', 'Overdue amount', 'বকেয়া টাকা', '50000'),
      v('overdueMonths', 'Months overdue', 'বকেয়া মাস', '2'),
      project,
      company,
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{memberName}}, {{overdueAmount|money}} ({{overdueMonths}} months) for {{projectName}} is overdue. Please pay into the joint account at the earliest. {{companyName}}',
        },
        bn: {
          body: 'প্রিয় {{memberName}}, {{projectName}}-এর {{overdueAmount|money}} ({{overdueMonths}} মাস) বকেয়া। দ্রুত যৌথ হিসাবে জমা দিন। {{companyName}}',
        },
      },
    },
  },
  {
    key: DEFAULTER_TEMPLATE,
    label: t('Member flagged as defaulter (office)', 'সদস্য খেলাপি চিহ্নিত (অফিস)'),
    variables: [
      member,
      v('memberNo', 'Member no.', 'সদস্য নং', 'MEM-00042'),
      v('overdueAmount', 'Overdue amount', 'বকেয়া টাকা', '75000'),
      v('overdueMonths', 'Months overdue', 'বকেয়া মাস', '3'),
      project,
    ],
    defaults: {
      in_app: {
        en: {
          subject: 'Defaulter: {{memberName}} ({{projectName}})',
          body: '{{memberNo}} {{memberName}} owes {{overdueAmount|money}} over {{overdueMonths}} months. Open Defaults & replacement to follow up with the committee.',
        },
        bn: {
          subject: 'খেলাপি: {{memberName}} ({{projectName}})',
          body: '{{memberNo}} {{memberName}}-এর {{overdueMonths}} মাসে {{overdueAmount|money}} বকেয়া। কমিটির সাথে পরবর্তী পদক্ষেপের জন্য খেলাপি ও প্রতিস্থাপন খুলুন।',
        },
      },
    },
  },
  {
    key: TASK_FUNDED_TEMPLATE,
    label: t('Task funded (project manager)', 'কাজে অর্থ বরাদ্দ (প্রকল্প ব্যবস্থাপক)'),
    variables: [
      taskName,
      project,
      v('amount', 'Amount committed', 'বরাদ্দ টাকা', '1200000'),
      v('available', 'Available before', 'আগে প্রাপ্য', '3500000'),
    ],
    defaults: {
      in_app: {
        en: {
          subject: 'Funded: {{taskName}} ({{projectName}})',
          body: '{{amount|money}} of the joint account is committed to {{taskName}}. The task can start.',
        },
        bn: {
          subject: 'অর্থ বরাদ্দ: {{taskName}} ({{projectName}})',
          body: 'যৌথ হিসাবের {{amount|money}} {{taskName}}-এর জন্য বরাদ্দ। কাজ শুরু করা যাবে।',
        },
      },
    },
  },
  {
    key: TASK_BLOCKED_TEMPLATE,
    label: t('Task blocked by funds (project manager)', 'অর্থের অভাবে কাজ আটকে (প্রকল্প ব্যবস্থাপক)'),
    variables: [
      taskName,
      project,
      v('plannedStart', 'Planned start', 'পরিকল্পিত শুরু', '2026-12-15'),
      v('amount', 'Cost to fund', 'প্রয়োজনীয় টাকা', '1200000'),
      v('available', 'Available', 'প্রাপ্য', '800000'),
      v('shortfall', 'Short by', 'ঘাটতি', '400000'),
    ],
    defaults: {
      in_app: {
        en: {
          subject: 'Not enough funds: {{taskName}} ({{projectName}})',
          body: '{{taskName}} is planned to start on {{plannedStart|date}} but the joint account has {{available|money}} of {{amount|money}} — short by {{shortfall|money}}. Collect installments or adjust the plan.',
        },
        bn: {
          subject: 'অর্থ অপর্যাপ্ত: {{taskName}} ({{projectName}})',
          body: '{{taskName}} {{plannedStart|date}} তারিখে শুরুর কথা, কিন্তু যৌথ হিসাবে {{amount|money}}-এর মধ্যে আছে {{available|money}} — ঘাটতি {{shortfall|money}}। কিস্তি আদায় করুন বা পরিকল্পনা বদলান।',
        },
      },
    },
  },
  {
    key: RECONCILIATION_TEMPLATE,
    label: t('Reconciliation difference (accountant)', 'মিলকরণে পার্থক্য (হিসাবরক্ষক)'),
    variables: [
      project,
      v('cashDifference', 'Cash and bank difference', 'নগদ ও ব্যাংকের পার্থক্য', '1500'),
      v('depositsDifference', 'Member deposits difference', 'সদস্যদের জমার পার্থক্য', '0'),
      v('items', 'Items to look at', 'দেখার মতো এন্ট্রি', '2'),
    ],
    defaults: {
      in_app: {
        en: {
          subject: 'Reconciliation difference: {{projectName}}',
          body: 'The joint account does not reconcile: cash and bank {{cashDifference|money}}, member deposits {{depositsDifference|money}}, {{items}} items to look at. Open Joint accounts ▸ Reconciliation.',
        },
        bn: {
          subject: 'মিলকরণে পার্থক্য: {{projectName}}',
          body: 'যৌথ হিসাব মিলছে না: নগদ ও ব্যাংক {{cashDifference|money}}, সদস্যদের জমা {{depositsDifference|money}}, দেখার মতো {{items}}টি এন্ট্রি। যৌথ হিসাব ▸ মিলকরণ খুলুন।',
        },
      },
    },
  },
  {
    key: LOTTERY_TEMPLATE,
    label: t('Lottery result (member)', 'লটারির ফল (সদস্য)'),
    variables: [
      member,
      project,
      v('unitCode', 'Apartment', 'ফ্ল্যাট', 'A-5'),
      v('aptType', 'Apartment type', 'ফ্ল্যাটের ধরন', 'Type A'),
      v('drawNo', 'Draw no.', 'ড্র নং', 'LD-2026-27-0001'),
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{memberName}}, in the {{projectName}} lottery ({{drawNo}}) you were allotted apartment {{unitCode}} ({{aptType}}). See the details and the verification in your member portal.',
        },
        bn: {
          body: 'প্রিয় {{memberName}}, {{projectName}}-এর লটারিতে ({{drawNo}}) আপনি {{unitCode}} ({{aptType}}) ফ্ল্যাট পেয়েছেন। বিস্তারিত ও যাচাই সদস্য পোর্টালে দেখুন।',
        },
      },
    },
  },
  {
    key: HANDOVER_TEMPLATE,
    label: t('Apartment ready for handover (member)', 'ফ্ল্যাট হস্তান্তরের জন্য প্রস্তুত (সদস্য)'),
    variables: [member, project, v('unitCode', 'Apartment', 'ফ্ল্যাট', 'A-5')],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{memberName}}, your apartment {{unitCode}} in {{projectName}} can now be handed over. Please contact the office to fix a date.',
        },
        bn: {
          body: 'প্রিয় {{memberName}}, {{projectName}}-এ আপনার {{unitCode}} ফ্ল্যাট এখন হস্তান্তর করা যাবে। তারিখ ঠিক করতে অফিসে যোগাযোগ করুন।',
        },
      },
    },
  },
];

const ACTIVE_ROSTER = { field: 'status', op: 'in', value: ['active', 'defaulter'] } as const;
const present = (field: string) => ({ '!!': [{ var: field }] });

/** Owned by the funding feature (members' installments and the joint account). */
export const fundingAutomations: AutomationInput[] = [
  {
    key: 'gh.installment_reminder_sms',
    label: t('SMS before an installment is due', 'কিস্তির তারিখের আগে এসএমএস'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * *',
      entity: 'group_housing.roster',
      filter: ACTIVE_ROSTER,
    },
    condition: {
      and: [
        present('facts.memberPhone'),
        { '==': [{ var: 'facts.daysToNextDue' }, { var: `settings.${REMINDER_DAYS_SETTING}` }] },
      ],
    },
    actions: [
      { type: 'send_sms', template: DUE_REMINDER_TEMPLATE, to: { var: 'facts.memberPhone' } },
    ],
  },
  {
    key: 'gh.installment_reminder_email',
    label: t('E-mail before an installment is due', 'কিস্তির তারিখের আগে ই-মেইল'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * *',
      entity: 'group_housing.roster',
      filter: ACTIVE_ROSTER,
    },
    condition: {
      and: [
        present('facts.memberEmail'),
        { '==': [{ var: 'facts.daysToNextDue' }, { var: `settings.${REMINDER_DAYS_SETTING}` }] },
      ],
    },
    actions: [
      { type: 'send_email', template: DUE_REMINDER_TEMPLATE, to: { var: 'facts.memberEmail' } },
    ],
  },
  {
    key: 'gh.overdue_reminder',
    label: t('Weekly overdue SMS', 'সাপ্তাহিক বকেয়া এসএমএস'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * 6',
      entity: 'group_housing.roster',
      filter: ACTIVE_ROSTER,
    },
    condition: {
      and: [present('facts.memberPhone'), { '>': [{ var: 'facts.overdueMonths' }, 0] }],
    },
    actions: [
      { type: 'send_sms', template: OVERDUE_REMINDER_TEMPLATE, to: { var: 'facts.memberPhone' } },
    ],
  },
  {
    key: 'gh.reconciliation_notice',
    label: t(
      'Tell the accountants about a reconciliation difference',
      'মিলকরণে পার্থক্য হলে হিসাবরক্ষককে জানানো',
    ),
    enabled: true,
    trigger: { type: 'event', event: reconciliationDifference.type },
    actions: [
      { type: 'notify', users: { var: 'event.notifyUserIds' }, template: RECONCILIATION_TEMPLATE },
    ],
  },
];

/** Owned by the replacement feature. */
export const replacementAutomations: AutomationInput[] = [
  {
    key: 'gh.defaulter_notice',
    label: t(
      'Tell the replacement approvers about a new defaulter',
      'নতুন খেলাপির খবর প্রতিস্থাপন অনুমোদনকারীদের',
    ),
    enabled: true,
    trigger: { type: 'event', event: defaulterFlagged.type },
    actions: [
      { type: 'notify', users: { var: 'event.notifyUserIds' }, template: DEFAULTER_TEMPLATE },
    ],
  },
];

/** Owned by the execution feature. */
export const executionAutomations: AutomationInput[] = [
  {
    key: 'gh.task_funded_notice',
    label: t(
      'Tell the project manager a task is funded',
      'কাজে অর্থ বরাদ্দ হলে প্রকল্প ব্যবস্থাপককে জানানো',
    ),
    enabled: true,
    trigger: { type: 'event', event: taskFunded.type },
    actions: [
      { type: 'notify', users: { var: 'event.notifyUserIds' }, template: TASK_FUNDED_TEMPLATE },
    ],
  },
  {
    key: 'gh.task_blocked_notice',
    label: t(
      'Tell the project manager a task is blocked by funds',
      'অর্থের অভাবে কাজ আটকালে প্রকল্প ব্যবস্থাপককে জানানো',
    ),
    enabled: true,
    trigger: { type: 'event', event: taskBlocked.type },
    actions: [
      { type: 'notify', users: { var: 'event.notifyUserIds' }, template: TASK_BLOCKED_TEMPLATE },
    ],
  },
];

/** Owned by the allocation feature. */
export const allocationAutomations: AutomationInput[] = [
  {
    key: 'gh.lottery_result_sms',
    label: t('SMS each member their lottery result', 'প্রত্যেক সদস্যকে লটারির ফল এসএমএস'),
    enabled: true,
    trigger: { type: 'event', event: lotteryPublished.type },
    condition: present('event.memberPhone'),
    actions: [{ type: 'send_sms', template: LOTTERY_TEMPLATE, to: { var: 'event.memberPhone' } }],
  },
  {
    key: 'gh.handover_ready_sms',
    label: t(
      'SMS the member when the apartment can be handed over',
      'ফ্ল্যাট হস্তান্তরযোগ্য হলে সদস্যকে এসএমএস',
    ),
    enabled: true,
    trigger: { type: 'event', event: handoverReady.type },
    condition: present('event.memberPhone'),
    actions: [{ type: 'send_sms', template: HANDOVER_TEMPLATE, to: { var: 'event.memberPhone' } }],
  },
];

export const FEATURE_AUTOMATIONS = {
  funding: fundingAutomations.map((a) => a.key),
  replacement: replacementAutomations.map((a) => a.key),
  execution: executionAutomations.map((a) => a.key),
  allocation: allocationAutomations.map((a) => a.key),
};

export const FEATURE_MESSAGE_TEMPLATES = {
  funding: [DUE_REMINDER_TEMPLATE, OVERDUE_REMINDER_TEMPLATE, RECONCILIATION_TEMPLATE],
  replacement: [DEFAULTER_TEMPLATE],
  execution: [TASK_FUNDED_TEMPLATE, TASK_BLOCKED_TEMPLATE],
  allocation: [LOTTERY_TEMPLATE, HANDOVER_TEMPLATE],
};
