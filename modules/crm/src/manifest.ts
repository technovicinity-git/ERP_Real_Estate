// crm manifest (docs/08-MODULES/crm.md, 09 §2.1). P5-05: leads with phone dedupe, activities, site
// visits, the pipeline kanban and follow-ups, lead → customer conversion and web lead capture
// with API keys (`POST /api/v1/public/crm/leads`). A confirmed booking wins its lead (event).
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import {
  activity,
  captureKey,
  forms,
  lead,
  lostReason,
  siteVisit,
  source,
  views,
} from './metadata.js';

export const manifest = defineModule({
  key: 'crm',
  permissionPrefix: 'crm',
  label: { en: 'CRM', bn: 'সিআরএম' },
  // Leads are about projects and end in bookings (lookups into real_estate).
  dependsOn: ['core_admin', 'real_estate'],
  routePrefix: '/crm',
  features: [
    {
      key: 'crm.web_capture',
      label: { en: 'Web lead capture', bn: 'ওয়েব থেকে লিড সংগ্রহ' },
      description: {
        en: 'Website and Facebook forms post enquiries with an API key; same phone → same lead.',
        bn: 'ওয়েবসাইট ও ফেসবুক ফর্ম API কী দিয়ে অনুসন্ধান পাঠায়; একই ফোন → একই লিড।',
      },
      owns: {
        permissions: ['crm.capture_key.*', 'menu.crm.capture_keys'],
        entities: ['crm.capture_key'],
        forms: ['capture_key.default'],
        views: ['capture_key.list'],
        menus: ['crm.capture_keys'],
      },
    },
  ],
  permissions: [
    ...entityPermissions('crm.lead', { en: 'leads', bn: 'লিড' }, [
      ...CRUD_ACTIONS,
      { action: 'convert', label: { en: 'Convert leads to customers', bn: 'লিডকে গ্রাহকে রূপান্তর' } },
    ]),
    ...entityPermissions(
      'crm.source',
      { en: 'lead sources and lost reasons', bn: 'লিডের উৎস ও হারানোর কারণ' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('crm.capture_key', { en: 'lead capture keys', bn: 'লিড সংগ্রহের কী' }, [
      'read',
      {
        action: 'create',
        label: { en: 'Create lead capture keys', bn: 'লিড সংগ্রহের কী তৈরি' },
        risk: 'medium',
      },
      'update',
    ]),
    ...menuPermissions([
      { key: 'crm.leads', label: { en: 'Leads', bn: 'লিড' } },
      { key: 'crm.sources', label: { en: 'Lead sources', bn: 'লিডের উৎস' } },
      { key: 'crm.lost_reasons', label: { en: 'Lost reasons', bn: 'হারানোর কারণ' } },
      { key: 'crm.capture_keys', label: { en: 'Lead capture keys', bn: 'লিড সংগ্রহের কী' } },
    ]),
  ],
  metadata: {
    entities: [lead, activity, siteVisit, source, lostReason, captureKey],
    forms,
    views,
    menus: [
      {
        key: 'crm',
        label: { en: 'CRM', bn: 'সিআরএম' },
        items: [
          {
            key: 'crm.leads',
            label: { en: 'Leads', bn: 'লিড' },
            icon: 'agent',
            path: '/crm/leads',
          },
          {
            key: 'crm.sources',
            label: { en: 'Lead sources', bn: 'লিডের উৎস' },
            icon: 'filter',
            path: '/e/crm/source',
          },
          {
            key: 'crm.lost_reasons',
            label: { en: 'Lost reasons', bn: 'হারানোর কারণ' },
            icon: 'info',
            path: '/e/crm/lost_reason',
          },
          {
            key: 'crm.capture_keys',
            label: { en: 'Lead capture keys', bn: 'লিড সংগ্রহের কী' },
            icon: 'key',
            path: '/crm/capture-keys',
          },
        ],
        order: 300,
      },
    ],
  },
});
