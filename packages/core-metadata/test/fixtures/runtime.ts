// A coherent module + overlay (P2-04): unlike samples.ts (one of every type, shape only), every
// reference here resolves, so merge/validation tests start from valid metadata and break one
// thing at a time.
import {
  defineModule,
  type EntityDefinitionInput,
  type OverlayPackage,
  OverlayPackageSchema,
} from '../../src/index.js';
import { siteVisitEntity, unitEntity } from './samples.js';

const t = (en: string, bn: string) => ({ en, bn });

const projectEntity = {
  key: 'real_estate.project',
  module: 'real_estate',
  table: 're_projects',
  label: t('Project', 'প্রকল্প'),
  labelPlural: t('Projects', 'প্রকল্পসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name'],
  permissionsKey: 're.project',
  fields: [
    { key: 'code', type: 'text', label: t('Code', 'কোড'), storage: 'column', required: true },
    { key: 'name', type: 'text', label: t('Name', 'নাম'), storage: 'column', required: true },
  ],
} satisfies EntityDefinitionInput;

const unitWithoutWorkflow: EntityDefinitionInput = { ...unitEntity };
delete unitWithoutWorkflow.workflow;

export const realEstate = defineModule({
  key: 'real_estate',
  permissionPrefix: 're',
  label: t('Real estate', 'রিয়েল এস্টেট'),
  routePrefix: '/real-estate',
  features: [
    {
      key: 'real_estate.rental',
      label: t('Rental', 'ভাড়া'),
      owns: { menus: ['re.leases'], settings: ['real_estate.rental.*'] },
    },
  ],
  permissions: [
    { key: 're.unit.read', label: t('View units', 'ইউনিট দেখা') },
    { key: 're.unit.write', label: t('Edit units', 'ইউনিট সম্পাদনা') },
    { key: 'menu.re.units', label: t('Units', 'ইউনিট') },
    { key: 'menu.re.leases', label: t('Leases', 'লিজ') },
  ],
  metadata: {
    entities: [projectEntity, unitWithoutWorkflow],
    forms: [
      {
        key: 'unit.default',
        entity: 'real_estate.unit',
        mode: ['create', 'edit', 'view'],
        layout: {
          tabs: [
            {
              key: 'main',
              label: t('Unit', 'ইউনিট'),
              sections: [
                {
                  key: 'basic',
                  columns: 2,
                  items: [
                    { field: 'code' },
                    { field: 'project_id' },
                    { field: 'unit_type' },
                    { field: 'area_sft' },
                    { field: 'rate_per_sft' },
                    { field: 'price' },
                    { field: 'monthly_rent' },
                  ],
                },
              ],
            },
          ],
        },
      },
    ],
    views: [
      {
        key: 'unit.list',
        entity: 'real_estate.unit',
        type: 'table',
        columns: [{ field: 'code' }, { field: 'project_id' }, { field: 'price' }],
        quickFilters: ['unit_type'],
        sort: [{ field: 'code', dir: 'asc' }],
      },
    ],
    reports: [
      {
        key: 're.units_by_type',
        label: t('Units by type', 'ধরন অনুযায়ী ইউনিট'),
        category: 'inventory',
        source: { entity: 'real_estate.unit' },
        columns: [
          { key: 'type', expr: 'unit_type', label: t('Type', 'ধরন') },
          { key: 'units', expr: 'count(*)', label: t('Units', 'ইউনিট'), format: 'number' },
        ],
        groupBy: ['unit_type'],
      },
    ],
    menus: [
      {
        key: 're',
        label: t('Real estate', 'রিয়েল এস্টেট'),
        items: [
          { key: 're.units', label: t('Units', 'ইউনিট'), path: '/e/real_estate/unit' },
          { key: 're.leases', label: t('Leases', 'লিজ'), path: '/real-estate/leases' },
        ],
      },
    ],
    settings: [
      {
        key: 'real_estate.late_fee_grace_days',
        type: 'int',
        label: t('Grace days', 'ছাড়ের দিন'),
        default: 7,
        min: 0,
        max: 60,
      },
      {
        key: 'real_estate.rental.deposit_months',
        type: 'int',
        label: t('Deposit (months)', 'জামানত (মাস)'),
        default: 2,
      },
    ],
  },
});

export const RE_LICENSE = { modules: ['real_estate'], features: ['real_estate.rental'] };

export const validOverlay: OverlayPackage = OverlayPackageSchema.parse({
  packageVersion: 3,
  requiresRuntime: '>=1.0.0 <2.0.0',
  operations: [
    {
      op: 'addField',
      entity: 'real_estate.unit',
      field: {
        key: 'corner_plot',
        type: 'boolean',
        storage: 'cf',
        indexed: true,
        label: t('Corner plot', 'কোণার প্লট'),
      },
    },
    { op: 'patchField', entity: 'real_estate.unit', field: 'facing', patch: { required: true } },
    { op: 'hideField', entity: 'real_estate.unit', field: 'unit_type' },
    { op: 'reorderFields', entity: 'real_estate.unit', order: ['code', 'facing'] },
    { op: 'addEntity', entity: siteVisitEntity },
    { op: 'archiveField', entity: 'x.site_visit', field: 'phone' },
    {
      op: 'putView',
      view: {
        key: 'site_visit.list',
        entity: 'x.site_visit',
        type: 'table',
        columns: [{ field: 'visitor' }],
      },
    },
    {
      op: 'putDashboard',
      dashboard: {
        key: 'mgmt.units',
        label: t('Units', 'ইউনিট'),
        widgets: [
          {
            key: 'by_type',
            type: 'chart',
            title: t('By type', 'ধরন অনুযায়ী'),
            report: 're.units_by_type',
            layout: { x: 0, y: 0, w: 6, h: 4 },
          },
        ],
      },
    },
    { op: 'hideMenuItem', key: 're.leases' },
    { op: 'setSetting', key: 'real_estate.late_fee_grace_days', value: 10 },
    {
      op: 'putTranslation',
      translation: { locale: 'bn', key: 'real_estate.unit.field.facing', text: 'মুখোমুখি' },
    },
  ],
});
