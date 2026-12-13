import { describe, expect, it } from 'vitest';

import { defineModule, type ModuleManifestInput } from '../../src/module-manifest.js';
import { allFeaturesEnabled, buildPermissionCatalog } from '../../src/permissions.js';

const label = (en: string) => ({ en, bn: en });

const RE: ModuleManifestInput = {
  key: 'real_estate',
  permissionPrefix: 're',
  label: label('Real estate'),
  features: [
    {
      key: 'real_estate.rental',
      label: label('Rental'),
      owns: { permissions: ['re.lease.*', 'menu.re.leases'] },
    },
  ],
  permissions: [
    { key: 're.unit.read', label: label('View units') },
    { key: 're.unit.block', label: label('Block units'), risk: 'medium' },
    { key: 're.lease.read', label: label('View leases') },
    { key: 're.lease.create', label: label('Create leases') },
    { key: 're.lease.export', label: label('Export leases') },
    { key: 'menu.re.units', label: label('Units menu') },
    { key: 'menu.re.leases', label: label('Leases menu') },
  ],
};
const CORE: ModuleManifestInput = {
  key: 'core_admin',
  permissionPrefix: 'core',
  label: label('Administration'),
  alwaysOn: true,
  permissions: [
    { key: 'core.user.read', label: label('View users') },
    { key: 'system.package.apply', label: label('Apply packages'), risk: 'high' },
  ],
};

const manifests = () => [defineModule(CORE), defineModule(RE)];
const keys = (c: ReturnType<typeof buildPermissionCatalog>) => c.entries.map((e) => e.key);

describe('defineModule', () => {
  it('applies defaults and accepts module, resource and vendor-locked keys', () => {
    const m = defineModule(RE);
    expect(m.permissions[0]).toMatchObject({
      risk: 'low',
      supportsScope: true,
      supportsLimit: false,
      portal: false,
    });
    expect(m.alwaysOn).toBe(false);
  });

  it('rejects a key with another module prefix, duplicates, and owns-globs that match nothing', () => {
    const bad = (patch: Partial<ModuleManifestInput>) => () => defineModule({ ...RE, ...patch });
    expect(
      bad({ permissions: [{ key: 'acc.voucher.post', label: label('x') }], features: [] }),
    ).toThrow(/must start with "re\."/);
    expect(
      bad({
        features: [],
        permissions: [
          { key: 're.unit.read', label: label('a') },
          { key: 're.unit.read', label: label('b') },
        ],
      }),
    ).toThrow(/duplicate/);
    expect(
      bad({
        features: [
          {
            key: 'real_estate.agents',
            label: label('Agents'),
            owns: { permissions: ['re.agent.*'] },
          },
        ],
      }),
    ).toThrow(/matches no permission/);
    expect(
      bad({ features: [{ key: 'crm.leads', label: label('x'), owns: { permissions: [] } }] }),
    ).toThrow(/must start with "real_estate\."/);
  });

  it('rejects malformed keys', () => {
    expect(() =>
      defineModule({ ...RE, features: [], permissions: [{ key: 're.Unit', label: label('x') }] }),
    ).toThrow();
  });
});

describe('buildPermissionCatalog', () => {
  it('all features on: every declared key, with module, owning feature and vendor lock', () => {
    const catalog = buildPermissionCatalog(manifests(), allFeaturesEnabled(manifests()));
    expect(keys(catalog)).toHaveLength(9);
    expect(catalog.get('re.lease.create')).toMatchObject({
      module: 'real_estate',
      feature: 'real_estate.rental',
      vendorLocked: false,
    });
    expect(catalog.get('re.unit.read')?.feature).toBeNull();
    expect(catalog.get('system.package.apply')?.vendorLocked).toBe(true);
  });

  it('a deselected feature removes its permissions (and menu keys) completely', () => {
    const catalog = buildPermissionCatalog(manifests(), {
      modules: ['real_estate'],
      features: [],
    });
    expect(keys(catalog)).toEqual([
      'core.user.read',
      'system.package.apply',
      're.unit.read',
      're.unit.block',
      'menu.re.units',
    ]);
  });

  it('a deselected module is absent; always-on modules stay without being listed', () => {
    const catalog = buildPermissionCatalog(manifests(), { modules: [], features: [] });
    expect(keys(catalog)).toEqual(['core.user.read', 'system.package.apply']);
  });

  it('readonly data mode keeps read/export/print and the menus to reach it; hidden keeps nothing', () => {
    const readonly = buildPermissionCatalog(manifests(), {
      modules: ['real_estate'],
      features: [],
      dataModes: { 'real_estate.rental': 'readonly' },
    });
    expect(keys(readonly)).toContain('re.lease.read');
    expect(keys(readonly)).toContain('re.lease.export');
    expect(keys(readonly)).not.toContain('re.lease.create');
    expect(keys(readonly)).toContain('menu.re.leases'); // the read-only data stays reachable

    const moduleReadonly = buildPermissionCatalog(manifests(), {
      modules: [],
      features: [],
      dataModes: { real_estate: 'readonly' },
    });
    expect(keys(moduleReadonly)).toEqual([
      'core.user.read',
      'system.package.apply',
      're.unit.read',
      're.lease.read',
      're.lease.export',
      'menu.re.units',
      'menu.re.leases',
    ]);
  });

  it('two modules declaring the same key is an error', () => {
    const copy = defineModule({ ...RE, key: 'real_estate_copy', features: [] });
    expect(() =>
      buildPermissionCatalog([...manifests(), copy], {
        modules: ['real_estate', 'real_estate_copy'],
        features: ['real_estate.rental'],
      }),
    ).toThrow(/declared by two modules/);
  });
});

describe('document types (P1-09)', () => {
  const doc = (key: string, prefix: string) => ({
    key,
    label: label(key),
    prefix,
    defaultFormat: '{PREFIX}-{FY}-{#####}',
    defaultReset: 'fiscal_yearly' as const,
  });
  const WITH_DOCS: ModuleManifestInput = {
    ...RE,
    features: [
      {
        key: 'real_estate.rental',
        label: label('Rental'),
        owns: { permissions: ['re.lease.*', 'menu.re.leases'], documentTypes: ['re.lease'] },
      },
    ],
    documentTypes: [doc('re.money_receipt', 'MR'), doc('re.lease', 'LS')],
  };

  it('are validated: module prefix, duplicates, owned types must be declared', () => {
    expect(() => defineModule({ ...WITH_DOCS, documentTypes: [doc('acc.journal', 'JV')] })).toThrow(
      /must start with "re."/,
    );
    expect(() =>
      defineModule({ ...WITH_DOCS, documentTypes: [doc('re.x', 'X'), doc('re.x', 'Y')] }),
    ).toThrow(/duplicate document type/);
    expect(() =>
      defineModule({ ...WITH_DOCS, documentTypes: [doc('re.money_receipt', 'MR')] }),
    ).toThrow(/owns document type "re.lease"/);
    expect(() =>
      defineModule({ ...WITH_DOCS, documentTypes: [doc('re.money_receipt', 'mr')] }),
    ).toThrow();
  });

  it('a deselected or read-only feature/module issues no new numbered documents', () => {
    const manifests = [defineModule(CORE), defineModule(WITH_DOCS)];
    const keys = (enabled: Parameters<typeof buildPermissionCatalog>[1]) =>
      buildPermissionCatalog(manifests, enabled).documentTypes.map((d) => d.key);
    expect(keys(allFeaturesEnabled(manifests))).toEqual(['re.money_receipt', 're.lease']);
    expect(keys({ modules: ['real_estate'], features: [] })).toEqual(['re.money_receipt']);
    expect(
      keys({
        modules: ['real_estate'],
        features: ['real_estate.rental'],
        dataModes: { 'real_estate.rental': 'readonly' },
      }),
    ).toEqual(['re.money_receipt']);
    expect(keys({ modules: [], features: [], dataModes: { real_estate: 'readonly' } })).toEqual([]);
    const lease = buildPermissionCatalog(manifests, allFeaturesEnabled(manifests)).documentTypes[1];
    expect(lease).toMatchObject({ module: 'real_estate', feature: 'real_estate.rental' });
  });
});

describe('message templates (P1-10)', () => {
  const tpl = (key: string) => ({
    key,
    label: label(key),
    variables: [{ name: 'name', label: label('Name'), example: 'Rahim' }],
    defaults: { sms: { en: { body: 'Hi {{name}}' }, bn: { body: 'প্রিয় {{name}}' } } },
  });
  const WITH_TEMPLATES: ModuleManifestInput = {
    ...RE,
    features: [
      {
        key: 'real_estate.rental',
        label: label('Rental'),
        owns: { permissions: ['re.lease.*', 'menu.re.leases'], messageTemplates: ['re.rent_due'] },
      },
    ],
    messageTemplates: [tpl('re.collection_receipt'), tpl('re.rent_due')],
  };

  it('are validated: prefix, duplicates, owned keys, at least one channel', () => {
    expect(() => defineModule({ ...WITH_TEMPLATES, messageTemplates: [tpl('acc.x')] })).toThrow(
      /must start with "re."/,
    );
    expect(() =>
      defineModule({ ...WITH_TEMPLATES, messageTemplates: [tpl('re.a'), tpl('re.a')] }),
    ).toThrow(/duplicate message template/);
    expect(() =>
      defineModule({ ...WITH_TEMPLATES, messageTemplates: [tpl('re.collection_receipt')] }),
    ).toThrow(/owns message template "re.rent_due"/);
    expect(() =>
      defineModule({ ...WITH_TEMPLATES, messageTemplates: [{ ...tpl('re.a'), defaults: {} }] }),
    ).toThrow();
  });

  it("a deselected feature's templates are absent", () => {
    const manifests = [defineModule(CORE), defineModule(WITH_TEMPLATES)];
    const keys = (enabled: Parameters<typeof buildPermissionCatalog>[1]) =>
      buildPermissionCatalog(manifests, enabled).messageTemplates.map((t) => t.key);
    expect(keys(allFeaturesEnabled(manifests))).toEqual(['re.collection_receipt', 're.rent_due']);
    expect(keys({ modules: ['real_estate'], features: [] })).toEqual(['re.collection_receipt']);
  });
});
