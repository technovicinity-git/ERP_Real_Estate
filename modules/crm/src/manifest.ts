// crm manifest — only its menu key so far; the CRM permission list is written with its build
// phase (09 §2.1).
import { defineModule, menuPermissions } from '@nexus/core-metadata';

export const manifest = defineModule({
  key: 'crm',
  permissionPrefix: 'crm',
  label: { en: 'CRM', bn: 'সিআরএম' },
  dependsOn: ['core_admin'],
  permissions: [...menuPermissions([{ key: 'crm.leads', label: { en: 'Leads', bn: 'লিড' } }])],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    menus: [
      {
        key: 'crm',
        label: {
          en: 'CRM',
          bn: 'সিআরএম',
        },
        items: [
          {
            key: 'crm.leads',
            label: {
              en: 'Leads',
              bn: 'লিড',
            },
            icon: 'agent',
            path: '/crm/leads',
          },
        ],
        order: 300,
      },
    ],
  },
});
