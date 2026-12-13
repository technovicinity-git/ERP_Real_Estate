// Metadata API (docs/07 §4.2, P2-08): what the web app renders from — the menu, entity
// definitions, the form and views for the user, translations — always cut to the user: menus
// by `menu.<key>`, entities by their read key, hidden fields removed, forms by `form.<key>` and
// record conditions, views by `view.<key>`. Saved views are personal (this user only).
import { createHash } from 'node:crypto';

import { AppError, type SavedViewDefinition } from '@nexus/contracts';
import {
  can as canKey,
  type EffectivePermissions,
  fieldAccess,
  fieldLevel,
} from '@nexus/core-auth';
import {
  type EntityDefinition,
  pickForm,
  resolveText,
  visibleMenu,
  visibleViews,
} from '@nexus/core-metadata';
import { type Database, userViews, withTenant } from '@nexus/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import type { MetadataStore } from '../metadata/store.js';
import type { SettingsService } from '../settings/settings-service.js';

type Level = 'read' | 'mask' | 'edit';

export class MetaService {
  constructor(
    private readonly deps: {
      db: Database;
      metadata: MetadataStore;
      entities: EntityService;
      settings: SettingsService;
    },
  ) {}

  /** ETag parts: metadata version + who asks (permissions) + language. */
  async etag(req: Request, extra = ''): Promise<string> {
    const loaded = await this.deps.metadata.get(req.ctx.tenantId!);
    const access = await req.ctx.access();
    const h = createHash('sha256')
      .update(loaded.hash)
      .update(JSON.stringify(access ?? null))
      .update(req.ctx.locale)
      .update(extra)
      .digest('base64url')
      .slice(0, 32);
    return `W/"${h}"`;
  }

  private async session(req: Request) {
    const tenantId = req.ctx.tenantId;
    if (!tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const loaded = await this.deps.metadata.get(tenantId);
    const access = await req.ctx.access();
    const can = (key: string) =>
      access ? canKey(access, key, { ignoreLimits: true }).allowed : false;
    return { loaded, md: loaded.metadata, access, can };
  }

  private translations(
    md: { translations: { locale: string; key: string; text: string }[] },
    locale: string,
  ) {
    return Object.fromEntries(
      md.translations.filter((t) => t.locale === locale).map((t) => [t.key, t.text]),
    );
  }

  async bootstrap(req: Request) {
    const { loaded, md, can } = await this.session(req);
    const models = await this.deps.entities.models(req.ctx.tenantId!);
    const translations = this.translations(md, req.ctx.locale);
    const relabel = (key: string, label: { en: string; bn?: string | undefined }) => {
      const text = translations[key];
      return text ? { ...label, [req.ctx.locale]: text } : label;
    };
    const menu = visibleMenu(md.menu, can);
    const entities = md.entities
      .filter((e) => e.kind !== 'child')
      .map((e) => ({ e, model: models.get(e.key) }))
      .filter(({ model }) => can(model.permissionKeys('read')[0]!))
      .map(({ e, model }) => {
        const readonly = models.isReadonly(e.key);
        const any = (action: Parameters<typeof model.permissionKeys>[0]) =>
          !readonly && model.permissionKeys(action).some(can);
        return {
          key: e.key,
          label: relabel(`${e.key}.label`, e.label),
          labelPlural: relabel(`${e.key}.labelPlural`, e.labelPlural),
          isCustom: e.isCustom,
          readonly,
          can: {
            create: any('create'),
            update: any('update'),
            delete: any('delete'),
            export: model.permissionKeys('export').some(can),
            import: any('import') && any('create') && e.hooks.length === 0,
          },
        };
      });
    const modules = this.deps.metadata.modules;
    return {
      version: loaded.hash,
      packageVersion: loaded.packageVersion,
      menu: {
        ...menu,
        groups: menu.groups.map((g) => ({
          ...g,
          label: relabel(`menu.${g.key}`, g.label),
          items: g.items.map((i) => ({ ...i, label: relabel(`menu.${i.key}`, i.label) })),
        })),
      },
      entities,
      featureFlags: await this.deps.settings.flags(req.ctx.tenantId!),
      modules: modules.loaded.map((m) => ({
        key: m.key,
        label: m.label,
        mode: modules.moduleMode(m.key) as 'active' | 'readonly',
      })),
      translations,
    };
  }

  /** Effective entity definition for the user: hidden fields removed, access per field. */
  async entity(req: Request, key: string) {
    const { md, access, can } = await this.session(req);
    const models = await this.deps.entities.models(req.ctx.tenantId!);
    const model = models.get(key);
    const readable = model.permissionKeys('read').some(can);
    if (!readable) throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    const readonly = models.isReadonly(key);
    const cut = (e: EntityDefinition) => {
      const levels: Record<string, Level> = {};
      const fields = e.fields.filter((f) => {
        const level = levelOf(access, e, f.storage === 'cf' ? `cf.${f.key}` : f.key);
        if (level === 'hidden') return false;
        levels[f.key] = readonly && level === 'edit' ? 'read' : level;
        return true;
      });
      return { entity: { ...e, fields }, levels };
    };
    const { entity, levels } = cut(model.def);
    const children: Record<string, unknown> = {};
    for (const f of entity.fields) {
      if (f.type === 'table' && f.table) {
        const child = md.entities.find((c) => c.key === f.table!.entity);
        if (child) children[f.key] = cut(child).entity;
      }
    }
    const any = (action: Parameters<typeof model.permissionKeys>[0]) =>
      model.permissionKeys(action).some(can);
    const workflow = model.def.workflow
      ? (md.workflows.find((w) => w.key === model.def.workflow) ?? null)
      : null;
    return {
      entity: entity as unknown as Record<string, unknown>,
      fieldAccess: levels,
      readonly,
      can: {
        read: true,
        create: !readonly && any('create'),
        update: !readonly && any('update'),
        delete: !readonly && any('delete'),
        export: any('export'),
        import: !readonly && any('import') && any('create') && model.def.hooks.length === 0,
      },
      children: children as Record<string, Record<string, unknown>>,
      workflow: workflow as unknown as Record<string, unknown> | null,
    };
  }

  async form(req: Request, entityKey: string, mode: 'create' | 'edit' | 'view', recordId?: string) {
    const { md, can } = await this.session(req);
    const meta = await this.entity(req, entityKey); // read check + visible fields
    const entity = meta.entity as unknown as EntityDefinition;
    const record = recordId
      ? (await this.deps.entities.get(req, entityKey, recordId, { includeChildren: false })).data
      : null;
    const form = pickForm(md.forms, entity, mode, can, record);
    const generated = !md.forms.some((f) => f.key === form.key);
    const visible = new Set(entity.fields.map((f) => f.key));
    // Items of fields the user can't see disappear (sections/tabs left empty go too).
    const tabs = form.layout.tabs
      .map((tab) => ({
        ...tab,
        sections: tab.sections
          .map((s) => ({
            ...s,
            items: s.items.filter((i) =>
              'field' in i
                ? visible.has(i.field)
                : 'childTable' in i
                  ? visible.has(i.childTable)
                  : true,
            ),
          }))
          .filter((s) => s.items.length > 0),
      }))
      .filter((tab) => tab.sections.length > 0);
    const actions = form.actions.filter((a) => !a.permission || can(a.permission));
    return {
      form: { ...form, layout: { tabs }, actions } as unknown as Record<string, unknown>,
      generated,
    };
  }

  async views(req: Request, entityKey: string) {
    const { md, can } = await this.session(req);
    const meta = await this.entity(req, entityKey);
    const entity = meta.entity as unknown as EntityDefinition;
    const views = visibleViews(md.views, entity, can).map((v) => {
      const visible = (field: string) => {
        const first = field.split('.')[0]!;
        return first === 'cf'
          ? entity.fields.some((f) => f.key === field.slice(3))
          : ['id', 'created_at', 'updated_at'].includes(first) ||
              entity.fields.some((f) => f.key === first);
      };
      return {
        ...v,
        columns: v.columns.filter((c) => visible(c.field)),
        quickFilters: v.quickFilters.filter(visible),
        sort: v.sort.filter((s) => visible(s.field)),
      };
    });
    return {
      views: views as unknown as Record<string, unknown>[],
      saved: await this.savedViews(req, entityKey),
    };
  }

  async translationsFor(req: Request, locale: 'en' | 'bn') {
    const { md } = await this.session(req);
    return { locale, translations: this.translations(md, locale) };
  }

  // ---------------------------------------------------------------- saved views

  private async savedViews(req: Request, entity: string) {
    const userId = req.ctx.user!.id;
    const rows = await withTenant({ db: this.deps.db, tenantId: req.ctx.tenantId! }, (tx) =>
      tx
        .select()
        .from(userViews)
        .where(and(eq(userViews.userId, userId), eq(userViews.entity, entity)))
        .orderBy(asc(userViews.name)),
    );
    return rows.map(viewOut);
  }

  async createView(
    req: Request,
    input: { entity: string; name: string; definition: SavedViewDefinition; isDefault: boolean },
  ) {
    await this.entity(req, input.entity); // must be readable
    const userId = req.ctx.user!.id;
    const row = await withTenant({ db: this.deps.db, tenantId: req.ctx.tenantId! }, async (tx) => {
      if (input.isDefault) {
        await tx
          .update(userViews)
          .set({ isDefault: false })
          .where(and(eq(userViews.userId, userId), eq(userViews.entity, input.entity)));
      }
      const count = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from user_views where user_id = ${userId}::uuid and entity = ${input.entity}`,
      );
      if ((count.rows[0]?.n ?? 0) >= 50)
        throw new AppError('BUSINESS_RULE', 'At most 50 saved views per list', {
          rule: 'too_many_views',
        });
      try {
        const [created] = await tx
          .insert(userViews)
          .values({
            tenantId: req.ctx.tenantId!,
            userId,
            entity: input.entity,
            name: input.name,
            definition: input.definition,
            isDefault: input.isDefault,
          })
          .returning();
        return created!;
      } catch (error) {
        if (
          (error as { cause?: { code?: string }; code?: string }).cause?.code === '23505' ||
          (error as { code?: string }).code === '23505'
        ) {
          throw new AppError('DUPLICATE', 'You already have a view with this name', {
            details: [{ path: 'name', code: 'duplicate', message: 'Already in use' }],
          });
        }
        throw error;
      }
    });
    return viewOut(row);
  }

  async updateView(
    req: Request,
    id: string,
    input: {
      version: number;
      name?: string | undefined;
      definition?: SavedViewDefinition | undefined;
      isDefault?: boolean | undefined;
    },
  ) {
    const userId = req.ctx.user!.id;
    const row = await withTenant({ db: this.deps.db, tenantId: req.ctx.tenantId! }, async (tx) => {
      const [current] = await tx
        .select()
        .from(userViews)
        .where(and(eq(userViews.id, id), eq(userViews.userId, userId)))
        .for('update');
      if (!current) throw new AppError('NOT_FOUND', 'View not found');
      if (current.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', 'This view changed in another tab', {
          details: [
            { path: 'version', code: 'stale', message: `currentVersion=${current.version}` },
          ],
        });
      }
      if (input.isDefault) {
        await tx
          .update(userViews)
          .set({ isDefault: false })
          .where(and(eq(userViews.userId, userId), eq(userViews.entity, current.entity)));
      }
      const [updated] = await tx
        .update(userViews)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.definition !== undefined ? { definition: input.definition } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(userViews.id, id))
        .returning();
      return updated!;
    });
    return viewOut(row);
  }

  async deleteView(req: Request, id: string) {
    const userId = req.ctx.user!.id;
    const deleted = await withTenant({ db: this.deps.db, tenantId: req.ctx.tenantId! }, (tx) =>
      tx
        .delete(userViews)
        .where(and(eq(userViews.id, id), eq(userViews.userId, userId)))
        .returning({ id: userViews.id }),
    );
    if (!deleted.length) throw new AppError('NOT_FOUND', 'View not found');
  }

  label(text: { en: string; bn?: string | undefined }, req: Request) {
    return resolveText(text, req.ctx.locale);
  }
}

function levelOf(
  access: EffectivePermissions | null,
  e: EntityDefinition,
  field: string,
): Level | 'hidden' {
  if (!access) return 'hidden';
  return fieldLevel(fieldAccess(access, e.permissionsKey), field);
}

function viewOut(row: typeof userViews.$inferSelect) {
  return {
    id: row.id,
    entity: row.entity,
    name: row.name,
    definition: row.definition as SavedViewDefinition,
    isDefault: row.isDefault,
    version: row.version,
  };
}
