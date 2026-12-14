// Vendor console API (docs/07 §5, P3-02/P3-02b/P3-04). Every route is guarded by a permission key.
import {
  AlertSchema,
  CatalogPriceInputSchema,
  CatalogResponseSchema,
  ClientInputSchema,
  ClientListQuerySchema,
  ClientListResponseSchema,
  ClientResponseSchema,
  ClientUpdateSchema,
  InstanceActivityResponseSchema,
  InstanceInputSchema,
  InstanceListResponseSchema,
  InstanceResponseSchema,
  InstanceSchema,
  InstanceUpdateSchema,
  IssueLicenseRequestSchema,
  IssueLicenseResponseSchema,
  IssueRegistryTokenRequestSchema,
  IssueRegistryTokenResponseSchema,
  LicenseListResponseSchema,
  LicenseResponseSchema,
  RegistryTokenListResponseSchema,
  RegistryTokenResponseSchema,
  RevokeLicenseRequestSchema,
  RevokeRegistryTokenRequestSchema,
  SelectionImpactRequestSchema,
  SelectionImpactResponseSchema,
  SigningKeysResponseSchema,
  SubscriptionInputSchema,
  SubscriptionListResponseSchema,
  SubscriptionResponseSchema,
  SubscriptionUpdateSchema,
} from '@nexus/control-contracts';
import { Router } from 'express';
import { z } from 'zod';

import { actorOf } from '../audit.js';
import { requireAnyPermission, requirePermission } from '../auth/http.js';
import type { CatalogService } from '../catalog/service.js';
import type { ClientService } from '../clients/service.js';
import type { LicenseService } from '../licensing/service.js';
import { validated } from '../middleware/validate.js';
import type { MonitoringService } from '../monitoring/service.js';
import type { RegistryTokenService } from '../registry/service.js';
import type { ReleaseService } from '../releases/service.js';
import type { Signer } from '../signing/keyring.js';
import type { StudioService } from '../studio/service.js';
import type { SupportService } from '../support/service.js';
import { monitoringRoutes } from './monitoring.js';
import { studioRoutes } from './studio.js';
import { supportRoutes } from './support.js';

const Id = z.object({ id: z.uuid() });
const Key = z.object({ key: z.string().regex(/^[a-z][a-z0-9_.]*$/) });
const VersionQuery = z.object({ version: z.coerce.number().int().min(1) });

export interface ConsoleServices {
  studio: StudioService;
  clients: ClientService;
  catalog: CatalogService;
  licenses: LicenseService;
  signer: Signer;
  /** Release registry and monitoring (P3-14). */
  releases?: ReleaseService;
  monitoring?: MonitoringService;
  /** Pull tokens of the image registry (P9-04). */
  registry?: RegistryTokenService;
  /** Feedback forwarded by installations (P9-13). */
  support?: SupportService;
}

export function consoleRoutes(s: ConsoleServices): Router {
  const r = Router();
  r.use(studioRoutes(s.studio));
  if (s.releases && s.monitoring) r.use(monitoringRoutes(s.releases, s.monitoring));
  if (s.support) r.use(supportRoutes(s.support));

  // ------------------------------------------------------------------ clients
  r.get(
    '/clients',
    requirePermission('cp.client.read'),
    validated({ query: ClientListQuerySchema }, async ({ query }, _req, res) => {
      res.json(ClientListResponseSchema.parse(await s.clients.list(query)));
    }),
  );
  r.post(
    '/clients',
    requirePermission('cp.client.write'),
    validated({ body: ClientInputSchema }, async ({ body }, req, res) => {
      res
        .status(201)
        .json(ClientResponseSchema.parse({ client: await s.clients.create(body, actorOf(req)) }));
    }),
  );
  r.get(
    '/clients/:id',
    requirePermission('cp.client.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(ClientResponseSchema.parse({ client: await s.clients.get(params.id) }));
    }),
  );
  r.patch(
    '/clients/:id',
    requirePermission('cp.client.write'),
    validated({ params: Id, body: ClientUpdateSchema }, async ({ params, body }, req, res) => {
      const { version, ...rest } = body;
      res.json(
        ClientResponseSchema.parse({
          client: await s.clients.update(params.id, version, rest, actorOf(req)),
        }),
      );
    }),
  );
  r.delete(
    '/clients/:id',
    requirePermission('cp.client.write'),
    validated({ params: Id, query: VersionQuery }, async ({ params, query }, req, res) => {
      await s.clients.remove(params.id, query.version, actorOf(req));
      res.status(204).end();
    }),
  );

  // ---------------------------------------------------------------- instances
  r.get(
    '/clients/:id/instances',
    requirePermission('cp.instance.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(InstanceListResponseSchema.parse({ data: await s.clients.instances(params.id) }));
    }),
  );
  r.post(
    '/clients/:id/instances',
    requirePermission('cp.instance.write'),
    validated({ params: Id, body: InstanceInputSchema }, async ({ params, body }, req, res) => {
      res.status(201).json({
        instance: InstanceSchema.parse(
          await s.clients.createInstance(params.id, body, actorOf(req)),
        ),
      });
    }),
  );
  r.get(
    '/instances/:id',
    requirePermission('cp.instance.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(InstanceResponseSchema.parse(await s.clients.instance(params.id)));
    }),
  );
  r.patch(
    '/instances/:id',
    requirePermission('cp.instance.write'),
    validated({ params: Id, body: InstanceUpdateSchema }, async ({ params, body }, req, res) => {
      const { version, ...rest } = body;
      res.json({
        instance: InstanceSchema.parse(
          await s.clients.updateInstance(params.id, version, rest, actorOf(req)),
        ),
      });
    }),
  );

  // ------------------------------------------------------------------ catalog
  r.get('/catalog', requirePermission('cp.catalog.read'), async (_req, res) => {
    res.json(CatalogResponseSchema.parse(await s.catalog.catalog()));
  });
  r.put(
    '/catalog/:key',
    requirePermission('cp.catalog.write'),
    validated(
      { params: Key, body: CatalogPriceInputSchema },
      async ({ params, body }, req, res) => {
        res.json(
          CatalogResponseSchema.parse(await s.catalog.setPrice(params.key, body, actorOf(req))),
        );
      },
    ),
  );
  r.post(
    '/catalog/impact',
    requirePermission('cp.catalog.read'),
    validated({ body: SelectionImpactRequestSchema }, ({ body }, _req, res) => {
      res.json(SelectionImpactResponseSchema.parse(s.catalog.impact(body.remove)));
    }),
  );

  // ------------------------------------------------------------ subscriptions
  r.get(
    '/clients/:id/subscriptions',
    requirePermission('cp.subscription.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(
        SubscriptionListResponseSchema.parse({ data: await s.catalog.subscriptions(params.id) }),
      );
    }),
  );
  r.post(
    '/clients/:id/subscriptions',
    requirePermission('cp.subscription.write'),
    validated({ params: Id, body: SubscriptionInputSchema }, async ({ params, body }, req, res) => {
      res.status(201).json(
        SubscriptionResponseSchema.parse({
          subscription: await s.catalog.create(params.id, body, actorOf(req)),
        }),
      );
    }),
  );
  r.get(
    '/subscriptions/:id',
    requirePermission('cp.subscription.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(SubscriptionResponseSchema.parse({ subscription: await s.catalog.get(params.id) }));
    }),
  );
  r.put(
    '/subscriptions/:id',
    requirePermission('cp.subscription.write'),
    validated(
      { params: Id, body: SubscriptionUpdateSchema },
      async ({ params, body }, req, res) => {
        res.json(
          SubscriptionResponseSchema.parse({
            subscription: await s.catalog.update(
              params.id,
              body.version,
              body.subscription,
              actorOf(req),
            ),
          }),
        );
      },
    ),
  );

  // ------------------------------------------------------------------ licenses
  r.get(
    '/instances/:id/licenses',
    requirePermission('cp.license.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(LicenseListResponseSchema.parse({ data: await s.licenses.list(params.id) }));
    }),
  );
  r.post(
    '/instances/:id/licenses',
    requirePermission('cp.license.issue'),
    validated(
      { params: Id, body: IssueLicenseRequestSchema },
      async ({ params, body }, req, res) => {
        res
          .status(201)
          .json(
            IssueLicenseResponseSchema.parse(await s.licenses.issue(params.id, body, actorOf(req))),
          );
      },
    ),
  );
  r.post(
    '/licenses/:id/renew',
    requirePermission('cp.license.issue'),
    validated(
      { params: Id, body: z.object({ expiresOn: z.iso.date().optional() }) },
      async ({ params, body }, req, res) => {
        res
          .status(201)
          .json(
            IssueLicenseResponseSchema.parse(await s.licenses.renew(params.id, body, actorOf(req))),
          );
      },
    ),
  );
  r.post(
    '/licenses/:id/revoke',
    requirePermission('cp.license.revoke'),
    validated(
      { params: Id, body: RevokeLicenseRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          LicenseResponseSchema.parse({
            license: await s.licenses.revoke(params.id, body.reason, actorOf(req)),
          }),
        );
      },
    ),
  );
  r.post(
    '/licenses/:id/allow-reactivation',
    requirePermission('cp.license.issue'),
    validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        LicenseResponseSchema.parse({
          license: await s.licenses.allowReactivation(params.id, actorOf(req)),
        }),
      );
    }),
  );
  r.get(
    '/instances/:id/activity',
    requirePermission('cp.license.read'),
    validated({ params: Id }, async ({ params }, _req, res) => {
      res.json(InstanceActivityResponseSchema.parse(await s.licenses.activity(params.id)));
    }),
  );
  // ---------------------------------------------------------- registry access
  if (s.registry) {
    const registry = s.registry;
    r.get(
      '/instances/:id/registry-tokens',
      requirePermission('cp.instance.read'),
      validated({ params: Id }, async ({ params }, _req, res) => {
        res.json(RegistryTokenListResponseSchema.parse({ data: await registry.list(params.id) }));
      }),
    );
    r.post(
      '/instances/:id/registry-tokens',
      requirePermission('cp.instance.write'),
      validated(
        { params: Id, body: IssueRegistryTokenRequestSchema },
        async ({ params, body }, req, res) => {
          res
            .status(201)
            .json(
              IssueRegistryTokenResponseSchema.parse(
                await registry.issue(params.id, body.label, actorOf(req)),
              ),
            );
        },
      ),
    );
    r.get('/registry-tokens', requirePermission('cp.release.write'), async (_req, res) => {
      res.json(RegistryTokenListResponseSchema.parse({ data: await registry.list(null) }));
    });
    r.post(
      '/registry-tokens',
      requirePermission('cp.release.write'),
      validated({ body: IssueRegistryTokenRequestSchema }, async ({ body }, req, res) => {
        res
          .status(201)
          .json(
            IssueRegistryTokenResponseSchema.parse(
              await registry.issue(null, body.label, actorOf(req)),
            ),
          );
      }),
    );
    r.post(
      '/registry-tokens/:id/revoke',
      requireAnyPermission(['cp.instance.write', 'cp.release.write']),
      validated(
        { params: Id, body: RevokeRegistryTokenRequestSchema },
        async ({ params, body }, req, res) => {
          res.json(
            RegistryTokenResponseSchema.parse({
              registryToken: await registry.revoke(params.id, body.reason, actorOf(req), (kind) =>
                req.vendor!.permissions.has(
                  kind === 'publisher' ? 'cp.release.write' : 'cp.instance.write',
                ),
              ),
            }),
          );
        },
      ),
    );
  }

  r.get('/alerts', requirePermission('cp.monitoring.read'), async (_req, res) => {
    res.json({ data: z.array(AlertSchema).parse(await s.licenses.openAlerts()) });
  });
  r.post(
    '/alerts/:id/resolve',
    requirePermission('cp.monitoring.read'),
    validated({ params: Id }, async ({ params }, req, res) => {
      res.json({
        alert: AlertSchema.parse(await s.licenses.resolveAlert(params.id, actorOf(req))),
      });
    }),
  );

  // ------------------------------------------------------------- signing keys
  r.get('/signing/keys', requirePermission('cp.license.read'), (_req, res) => {
    res.json(SigningKeysResponseSchema.parse({ keys: s.signer.keys() }));
  });

  return r;
}
