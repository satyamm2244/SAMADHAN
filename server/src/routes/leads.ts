import { Router } from 'express';
import {
  bulkLeadUpdateSchema,
  saveLeadSchema,
  updateLeadSchema,
  type LeadStatus,
} from '@samadhan/shared';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function createLeadsRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const sortByRaw = req.query.sortBy;
      const sortBy =
        sortByRaw === 'createdAt' ||
        sortByRaw === 'businessName' ||
        sortByRaw === 'followUpDate'
          ? sortByRaw
          : 'updatedAt';

      const leads = await repo.listLeads(user.organizationId, user, {
        status:
          typeof req.query.status === 'string' && req.query.status
            ? (req.query.status as LeadStatus)
            : undefined,
        assignedAgentId:
          typeof req.query.assignedAgentId === 'string' && req.query.assignedAgentId
            ? req.query.assignedAgentId
            : undefined,
        search: typeof req.query.q === 'string' ? req.query.q : undefined,
        sortBy,
      });

      res.json({ leads });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', validateBody(saveLeadSchema), async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      if (user.role === 'field_agent' && req.body.assignedAgentId && req.body.assignedAgentId !== user.id) {
        res.status(403).json({ error: 'Field agents cannot assign leads to other agents.' });
        return;
      }
      const lead = await repo.saveLead(user.organizationId, req.body, user);
      res.status(201).json({ lead });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', validateBody(updateLeadSchema), async (req: AuthenticatedRequest, res, next) => {
    try {
      const updated = await repo.updateLead(
        req.user!.organizationId,
        String(req.params.id),
        req.body,
        req.user!,
      );
      if (!updated) {
        res.status(404).json({ error: 'Lead not found.' });
        return;
      }
      res.json({ lead: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/bulk',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(bulkLeadUpdateSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const updated = await repo.bulkUpdateLeads(req.user!.organizationId, req.body, req.user!);
        res.json({ updatedCount: updated.length, leads: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
