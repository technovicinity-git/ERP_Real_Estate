// Helpers over EFFECTIVE metadata (P2-04): the permissions it implies, entity lookups, the
// runtime version check of a package, and labels for derived keys.
import type { EntityDefinition, FieldDefinition } from './entity.js';
import type { I18nText } from './i18n-text.js';
import type { EffectiveMetadata } from './merge.js';
import type { DerivedPermission } from './permissions.js';

/** Custom things (overlay-made) belong to the always-on core module for licensing purposes. */
export const CUSTOM_OWNER_MODULE = 'core_admin';

const prefixed = (prefix: { en: string; bn: string }, label: I18nText): I18nText => ({
  en: `${prefix.en}: ${label.en}`,
  bn: `${prefix.bn}: ${label.bn ?? label.en}`,
});

const CUSTOM_ENTITY_ACTIONS: {
  action: string;
  en: string;
  bn: string;
  risk: 'low' | 'medium' | 'high';
}[] = [
  { action: 'read', en: 'View', bn: 'দেখা', risk: 'low' },
  { action: 'create', en: 'Create', bn: 'তৈরি', risk: 'low' },
  { action: 'update', en: 'Edit', bn: 'সম্পাদনা', risk: 'low' },
  { action: 'delete', en: 'Delete', bn: 'মুছে ফেলা', risk: 'high' },
  { action: 'export', en: 'Export', bn: 'এক্সপোর্ট', risk: 'medium' },
  { action: 'import', en: 'Import', bn: 'ইমপোর্ট', risk: 'medium' },
  { action: 'print', en: 'Print', bn: 'প্রিন্ট', risk: 'low' },
];

/**
 * Permission keys the metadata implies (09 §2.1): CRUD of custom entities, `report.<key>`,
 * `dashboard.<key>`, `print.<key>`, the `form.`/`view.` keys forms and views name,
 * `wf.<workflow>.<transition>` and `menu.<key>` of overlay-made menu items. Each keeps its
 * owner, so it disappears with the feature that owns the object.
 */
export function metadataPermissions(md: EffectiveMetadata): DerivedPermission[] {
  const out: DerivedPermission[] = [];
  const ownerOf = (kind: string, key: string) =>
    md.owners[`${kind}:${key}`] ?? { module: CUSTOM_OWNER_MODULE, feature: null };
  const push = (kind: string, key: string, permission: DerivedPermission['permission']) => {
    const owner = ownerOf(kind, key);
    out.push({ permission, module: owner.module, feature: owner.feature });
  };

  for (const e of md.entities.filter((x) => x.isCustom)) {
    for (const a of CUSTOM_ENTITY_ACTIONS) {
      push('entities', e.key, {
        key: `${e.permissionsKey}.${a.action}`,
        label: {
          en: `${a.en} ${e.labelPlural.en}`,
          bn: `${e.labelPlural.bn ?? e.labelPlural.en} ${a.bn}`,
        },
        entityLabel: e.labelPlural,
        risk: a.risk,
        supportsScope: true,
      });
    }
  }
  for (const r of md.reports) {
    push('reports', r.key, {
      key: `report.${r.key}`,
      label: prefixed({ en: 'Report', bn: 'রিপোর্ট' }, r.label),
      supportsScope: false,
    });
  }
  for (const d of md.dashboards) {
    push('dashboards', d.key, {
      key: `dashboard.${d.key}`,
      label: prefixed({ en: 'Dashboard', bn: 'ড্যাশবোর্ড' }, d.label),
      supportsScope: false,
    });
  }
  for (const p of md.printTemplates) {
    push('printTemplates', p.key, {
      key: `print.${p.key}`,
      label: prefixed({ en: 'Print', bn: 'প্রিন্ট' }, p.label),
      supportsScope: false,
    });
  }
  for (const f of md.forms) {
    if (f.permission) {
      push('forms', f.key, {
        key: f.permission,
        label: { en: `Form: ${f.key}`, bn: `ফর্ম: ${f.key}` },
        supportsScope: false,
      });
    }
  }
  for (const v of md.views) {
    if (v.permission) {
      push('views', v.key, {
        key: v.permission,
        label: { en: `View: ${v.key}`, bn: `ভিউ: ${v.key}` },
        supportsScope: false,
      });
    }
  }
  const declared = new Set(out.map((d) => d.permission.key));
  for (const w of md.workflows) {
    // Approval levels made in Studio name permission keys: they become grantable keys.
    for (const t of w.transitions) {
      for (const [i, step] of (t.approval?.steps ?? []).entries()) {
        for (const a of [...step.approvers, ...(step.escalateTo ? [step.escalateTo] : [])]) {
          if (a.type !== 'permission' || declared.has(a.value)) continue;
          declared.add(a.value);
          push('workflows', w.key, {
            key: a.value,
            label: {
              en: `Approve: ${t.label.en} (step ${i + 1})`,
              bn: `অনুমোদন: ${t.label.bn ?? t.label.en} (ধাপ ${i + 1})`,
            },
            risk: 'medium',
            supportsScope: true,
            supportsLimit: true,
          });
        }
      }
    }
    for (const t of w.transitions) {
      push('workflows', w.key, {
        key: `wf.${w.key}.${t.key}`,
        label: prefixed({ en: 'Workflow', bn: 'ওয়ার্কফ্লো' }, t.label),
        risk: t.approval ? 'medium' : 'low',
        supportsScope: true,
        supportsLimit: true,
      });
    }
  }
  // `setting.<module>`: change that module's settings and feature flags (09 §2.1).
  const settingModules = new Set(
    [...md.settings.map((x) => x.key), ...md.featureFlags.map((x) => x.key)].map(
      (k) => k.split('.')[0]!,
    ),
  );
  for (const module of settingModules) {
    out.push({
      permission: {
        key: `setting.${module}`,
        label: { en: `Settings: ${module}`, bn: `সেটিংস: ${module}` },
        risk: 'medium',
        supportsScope: false,
      },
      module,
      feature: null,
    });
  }
  for (const g of md.menu.groups) {
    for (const item of g.items) {
      push('menus', item.key, {
        key: `menu.${item.key}`,
        label: prefixed({ en: 'Menu', bn: 'মেনু' }, item.label),
        supportsScope: false,
      });
    }
  }
  return out;
}

export function findEntity(
  md: Pick<EffectiveMetadata, 'entities'>,
  key: string,
): EntityDefinition | undefined {
  return md.entities.find((e) => e.key === key);
}

export function findField(entity: EntityDefinition, key: string): FieldDefinition | undefined {
  return entity.fields.find((f) => f.key === key);
}

// ------------------------------------------------------------------ semver

const parse = (v: string) =>
  v.split('.').map((n) => Number.parseInt(n, 10)) as [number, number, number];
const compare = (a: string, b: string) => {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
};

/** Does runtime `version` satisfy `range` (`>=1.2.0 <2.0.0`, `^1.4.0`, `~1.4.0`, `1.2.3`)? */
export function satisfiesRange(version: string, range: string): boolean {
  return range
    .trim()
    .split(/\s+/)
    .every((comparator) => {
      const m = /^(\^|~|>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(comparator);
      if (!m) return false;
      const [, op = '=', target] = m;
      const c = compare(version, target!);
      const [major, minor] = parse(target!);
      switch (op) {
        case '>=':
          return c >= 0;
        case '<=':
          return c <= 0;
        case '>':
          return c > 0;
        case '<':
          return c < 0;
        case '^':
          return c >= 0 && parse(version)[0] === major;
        case '~':
          return c >= 0 && parse(version)[0] === major && parse(version)[1] === minor;
        default:
          return c === 0;
      }
    });
}
