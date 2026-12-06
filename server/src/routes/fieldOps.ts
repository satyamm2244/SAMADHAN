import { Router } from 'express';
import { createVisitSchema, updateVisitSchema } from '@samadhan/shared';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export function createFieldOpsRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get('/agents', async (req: AuthenticatedRequest, res, next) => {
    try {
      const agents = await repo.listAgentsForOrganization(req.user!.organizationId);
      res.json({ agents });
    } catch (err) {
      next(err);
    }
  });

  router.get('/visits', async (req: AuthenticatedRequest, res, next) => {
    try {
      const visits = await repo.listVisits(req.user!.organizationId, req.user!);
      res.json({ visits });
    } catch (err) {
      next(err);
    }
  });

  router.post('/visits', validateBody(createVisitSchema), async (req: AuthenticatedRequest, res, next) => {
    try {
      const visit = await repo.createVisit(req.user!.organizationId, req.body, req.user!);
      res.status(201).json({ visit });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/visits/:id',
    validateBody(updateVisitSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const visit = await repo.updateVisit(
          req.user!.organizationId,
          String(req.params.id),
          req.body,
          req.user!,
        );
        if (!visit) {
          res.status(404).json({ error: 'Visit record not found.' });
          return;
        }
        res.json({ visit });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
