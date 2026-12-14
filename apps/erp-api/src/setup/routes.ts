// Setup routes (P9-10): the company profile of the request's company (X-Company-Id) —
// `core.company.read` / `core.company.update` — and the setup checklist, which needs the menu
// key of its screen; each step is shown only to users who can open the step's screen.
import {
  CompanyProfileSchema,
  SetupChecklistResponseSchema,
  UpdateCompanyProfileRequestSchema,
} from '@nexus/contracts';
import { Router } from 'express';

import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import type { SetupService } from './service.js';

export function setupRoutes(setup: SetupService): Router {
  const r = Router();

  r.get('/admin/company', requirePermission('core.company.read'), async (req, res) => {
    res.json(CompanyProfileSchema.parse(await setup.company(req)));
  });

  r.put(
    '/admin/company',
    requirePermission('core.company.update'),
    validated({ body: UpdateCompanyProfileRequestSchema }, async ({ body }, _ctx, req, res) => {
      res.json(CompanyProfileSchema.parse(await setup.updateCompany(req, body)));
    }),
  );

  r.get('/setup/checklist', requirePermission('menu.admin.setup'), async (req, res) => {
    res.json(SetupChecklistResponseSchema.parse(await setup.checklist(req)));
  });

  return r;
}
