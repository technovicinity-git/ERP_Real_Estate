// reports manifest (docs/08-MODULES/reports-bd-payments.md, 09 §2.1): always on. Individual
// reports and dashboards are resource permissions (`report.<key>`, `dashboard.<key>`) that
// come from report metadata (P2-15/P2-16).
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

export const manifest = defineModule({
  key: 'reports',
  permissionPrefix: 'rpt',
  label: { en: 'Reports', bn: 'রিপোর্ট' },
  alwaysOn: true,
  dependsOn: ['core_admin'],
  permissions: [
    ...entityPermissions(
      'rpt.report',
      { en: 'report definitions', bn: 'রিপোর্ট সংজ্ঞা' },
      CRUD_ACTIONS,
    ),
    ...entityPermissions('rpt.schedule', { en: 'scheduled reports', bn: 'নির্ধারিত রিপোর্ট' }, [
      'read',
      'create',
      'update',
      'delete',
    ]),
    ...menuPermissions([
      { key: 'rpt.all', label: { en: 'All reports', bn: 'সব রিপোর্ট' } },
      { key: 'rpt.collections', label: { en: 'Collection report', bn: 'আদায় রিপোর্ট' } },
    ]),
  ],
  // Menu groups (served by /meta/bootstrap, P2-11; visible per `menu.<item>`).
  metadata: {
    menus: [
      {
        key: 'rpt',
        label: {
          en: 'Reports',
          bn: 'রিপোর্ট',
        },
        items: [
          {
            key: 'rpt.all',
            label: { en: 'All reports', bn: 'সব রিপোর্ট' },
            icon: 'report',
            path: '/reports',
          },
          {
            key: 'rpt.collections',
            label: {
              en: 'Collection report',
              bn: 'আদায় রিপোর্ট',
            },
            icon: 'report',
            path: '/reports/collections',
          },
        ],
        order: 800,
      },
    ],
  },
});
