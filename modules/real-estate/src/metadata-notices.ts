// Default automations and their messages (P5-17; real-estate §9). Metadata, so our team changes
// them per client in Studio (wording, timing, turning one off) without code. Their variables come
// from the module's automation context (`NoticeService.automationContext`): customer name and
// phone, project, unit, amounts due, approvers.
//   - SMS N days before a due date (setting `real_estate.reminder_days_before`, default 3) and on
//     the due date; a weekly overdue reminder (Saturdays, the first day of the working week);
//   - SMS thank-you on every money receipt (receipt number and amount);
//   - in-app notice to the approvers when a booking waits for approval;
//   - in-app notice to the salesperson when a customer hold expires;
//   - (rental) weekly SMS to tenants with rent past due.
// All run at 10:00 Asia/Dhaka. SMS go through the client's SMS provider; without one configured
// they are logged as failed in the message log, nothing else breaks.
import type {
  AutomationInput,
  MessageTemplateDeclaration,
  SettingDefinition,
} from '@nexus/core-metadata';

import {
  BOOKING_APPROVAL_TEMPLATE,
  DUE_REMINDER_TEMPLATE,
  HOLD_EXPIRED_TEMPLATE,
  OVERDUE_REMINDER_TEMPLATE,
  RENT_REMINDER_TEMPLATE,
} from './notice-service.js';

const t = (en: string, bn: string) => ({ en, bn });
const v = (name: string, en: string, bn: string, example: string) => ({
  name,
  label: t(en, bn),
  example,
});

export const REMINDER_DAYS_SETTING = 'real_estate.reminder_days_before';

export const noticeSettings: SettingDefinition[] = [
  {
    key: REMINDER_DAYS_SETTING,
    type: 'int',
    label: t(
      'Remind customers before a due date (days)',
      'নির্ধারিত তারিখের আগে গ্রাহককে মনে করানো (দিন)',
    ),
    help: t(
      'An SMS goes this many days before each installment, and again on the day.',
      'প্রতিটি কিস্তির এত দিন আগে এবং নির্ধারিত দিনে একটি এসএমএস যায়।',
    ),
    default: 3,
    min: 1,
    max: 30,
    vendorLocked: false,
    group: 'reminders',
  },
];

const customer = v('customerName', 'Customer', 'গ্রাহক', 'Rahim Uddin');
const project = v('projectName', 'Project', 'প্রকল্প', 'Lake View Residence');
const unit = v('unitNo', 'Unit', 'ইউনিট', 'A-5');
const company = v('companyName', 'Company', 'কোম্পানি', 'Nexus Developers Ltd.');
const saleNo = v('saleNo', 'Sale no.', 'বিক্রয় নং', 'SA-2026-27-00012');

export const noticeMessageTemplates: MessageTemplateDeclaration[] = [
  {
    key: DUE_REMINDER_TEMPLATE,
    label: t('Installment due reminder', 'কিস্তির তারিখ মনে করানো'),
    variables: [
      customer,
      v('nextDueAmount', 'Amount due', 'প্রদেয় টাকা', '250000'),
      v('nextDueDate', 'Due date', 'নির্ধারিত তারিখ', '2026-12-10'),
      project,
      unit,
      saleNo,
      company,
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{customerName}}, your installment of {{nextDueAmount|money}} for {{projectName}} {{unitNo}} is due on {{nextDueDate|date}}. Please ignore if already paid. {{companyName}}',
        },
        bn: {
          body: 'প্রিয় {{customerName}}, {{projectName}} {{unitNo}}-এর {{nextDueAmount|money}} কিস্তি {{nextDueDate|date}} তারিখে প্রদেয়। ইতিমধ্যে পরিশোধ করে থাকলে উপেক্ষা করুন। {{companyName}}',
        },
      },
    },
  },
  {
    key: OVERDUE_REMINDER_TEMPLATE,
    label: t('Overdue reminder', 'বকেয়া মনে করানো'),
    variables: [
      customer,
      v('overdueAmount', 'Overdue amount', 'বকেয়া টাকা', '500000'),
      v('overdueCount', 'Overdue installments', 'বকেয়া কিস্তি', '2'),
      project,
      unit,
      saleNo,
      company,
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{customerName}}, {{overdueAmount|money}} for {{projectName}} {{unitNo}} is overdue. Please pay at the earliest to avoid late fees. {{companyName}}',
        },
        bn: {
          body: 'প্রিয় {{customerName}}, {{projectName}} {{unitNo}}-এর {{overdueAmount|money}} বকেয়া রয়েছে। বিলম্ব ফি এড়াতে দ্রুত পরিশোধ করুন। {{companyName}}',
        },
      },
    },
  },
  {
    key: RENT_REMINDER_TEMPLATE,
    label: t('Rent overdue reminder', 'বকেয়া ভাড়া মনে করানো'),
    variables: [
      v('tenantName', 'Tenant', 'ভাড়াটিয়া', 'Karim Traders'),
      v('rentOverdue', 'Rent overdue', 'বকেয়া ভাড়া', '45000'),
      v('leaseNo', 'Lease no.', 'লিজ নং', 'LS-2026-27-00003'),
      project,
      unit,
      company,
    ],
    defaults: {
      sms: {
        en: {
          body: 'Dear {{tenantName}}, rent of {{rentOverdue|money}} for {{projectName}} {{unitNo}} is past due. Please pay at the earliest. {{companyName}}',
        },
        bn: {
          body: 'প্রিয় {{tenantName}}, {{projectName}} {{unitNo}}-এর {{rentOverdue|money}} ভাড়া বকেয়া। দ্রুত পরিশোধ করুন। {{companyName}}',
        },
      },
    },
  },
  {
    key: BOOKING_APPROVAL_TEMPLATE,
    label: t('Booking waiting for approval', 'অনুমোদনের অপেক্ষায় বুকিং'),
    variables: [customer, project, unit, v('discountAmount', 'Discount', 'ছাড়', '150000')],
    defaults: {
      in_app: {
        en: {
          subject: 'Booking waiting for your approval',
          body: '{{customerName}} — {{projectName}} {{unitNo}}, discount {{discountAmount|money}}. Open the Approvals inbox to decide.',
        },
        bn: {
          subject: 'আপনার অনুমোদনের অপেক্ষায় বুকিং',
          body: '{{customerName}} — {{projectName}} {{unitNo}}, ছাড় {{discountAmount|money}}। সিদ্ধান্ত দিতে অনুমোদন তালিকা খুলুন।',
        },
      },
    },
  },
  {
    key: HOLD_EXPIRED_TEMPLATE,
    label: t('Unit hold expired', 'ইউনিট হোল্ডের মেয়াদ শেষ'),
    variables: [customer, project, unit],
    defaults: {
      in_app: {
        en: {
          subject: 'Hold expired: {{projectName}} {{unitNo}}',
          body: 'The hold for {{customerName}} ran out and the unit is back on offer.',
        },
        bn: {
          subject: 'হোল্ডের মেয়াদ শেষ: {{projectName}} {{unitNo}}',
          body: '{{customerName}}-এর হোল্ডের মেয়াদ শেষ, ইউনিটটি আবার বিক্রয়ের জন্য উন্মুক্ত।',
        },
      },
    },
  },
];

const ACTIVE_SALES = { field: 'status', op: 'eq', value: 'active' } as const;
const hasPhone = (field: string) => ({ '!!': [{ var: field }] });

export const noticeAutomations: AutomationInput[] = [
  {
    key: 're.due_reminder_before',
    label: t('SMS before an installment is due', 'কিস্তির তারিখের আগে এসএমএস'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * *',
      entity: 'real_estate.sale',
      filter: ACTIVE_SALES,
    },
    condition: {
      and: [
        hasPhone('facts.customerPhone'),
        { '==': [{ var: 'facts.daysToNextDue' }, { var: `settings.${REMINDER_DAYS_SETTING}` }] },
      ],
    },
    actions: [
      { type: 'send_sms', template: DUE_REMINDER_TEMPLATE, to: { var: 'facts.customerPhone' } },
    ],
  },
  {
    key: 're.due_reminder_today',
    label: t('SMS on the due date', 'নির্ধারিত তারিখে এসএমএস'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * *',
      entity: 'real_estate.sale',
      filter: ACTIVE_SALES,
    },
    condition: {
      and: [hasPhone('facts.customerPhone'), { '==': [{ var: 'facts.daysToNextDue' }, 0] }],
    },
    actions: [
      { type: 'send_sms', template: DUE_REMINDER_TEMPLATE, to: { var: 'facts.customerPhone' } },
    ],
  },
  {
    key: 're.overdue_reminder',
    label: t('Weekly overdue SMS', 'সাপ্তাহিক বকেয়া এসএমএস'),
    enabled: true,
    trigger: {
      type: 'schedule',
      cron: '0 10 * * 6',
      entity: 'real_estate.sale',
      filter: ACTIVE_SALES,
    },
    condition: {
      and: [hasPhone('facts.customerPhone'), { '>': [{ var: 'facts.overdueCount' }, 0] }],
    },
    actions: [
      { type: 'send_sms', template: OVERDUE_REMINDER_TEMPLATE, to: { var: 'facts.customerPhone' } },
    ],
  },
  {
    key: 're.collection_thanks',
    label: t('Thank-you SMS on a money receipt', 'মানি রিসিটে ধন্যবাদ এসএমএস'),
    enabled: true,
    trigger: { type: 'event', event: 'real_estate.collection.received' },
    condition: hasPhone('facts.customerPhone'),
    actions: [
      { type: 'send_sms', template: 're.collection_receipt', to: { var: 'facts.customerPhone' } },
    ],
  },
  {
    key: 're.booking_approval_notice',
    label: t('Tell approvers about a booking to approve', 'অনুমোদনকারীদের বুকিংয়ের খবর'),
    enabled: true,
    trigger: { type: 'event', event: 'core.workflow.submitted' },
    condition: { '==': [{ var: 'event.workflow' }, 'booking'] },
    actions: [
      { type: 'notify', users: { var: 'facts.approverIds' }, template: BOOKING_APPROVAL_TEMPLATE },
    ],
  },
  {
    key: 're.hold_expired_notice',
    label: t('Tell the salesperson a hold expired', 'হোল্ডের মেয়াদ শেষে বিক্রয়কর্মীকে জানানো'),
    enabled: true,
    trigger: { type: 'event', event: 'real_estate.hold.expired' },
    actions: [
      { type: 'notify', users: { var: 'facts.heldByIds' }, template: HOLD_EXPIRED_TEMPLATE },
    ],
  },
];

/** Owned by the rental feature. */
export const rentReminderAutomation: AutomationInput = {
  key: 're.rent_reminder',
  label: t('Weekly SMS for rent past due', 'বকেয়া ভাড়ার সাপ্তাহিক এসএমএস'),
  enabled: true,
  trigger: {
    type: 'schedule',
    cron: '0 10 * * 6',
    entity: 'real_estate.lease',
    filter: { field: 'status', op: 'eq', value: 'active' },
  },
  condition: {
    and: [hasPhone('facts.tenantPhone'), { '>': [{ var: 'facts.rentOverdueCount' }, 0] }],
  },
  actions: [
    { type: 'send_sms', template: RENT_REMINDER_TEMPLATE, to: { var: 'facts.tenantPhone' } },
  ],
};
