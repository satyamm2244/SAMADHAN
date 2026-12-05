import { Router } from 'express';
import { createVisitSchema, updateVisitSchema } from '@samadhan/shared';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export function createFieldOpsRouter(store: SamadhanStore) {
  const router = Router();

  router.get('/agents', (req: AuthenticatedRequest, res) => {
    const agents = store.listAgentsForOrganization(req.user!.organizationId);
    res.json({ agents });
  });

  router.get('/visits', (req: AuthenticatedRequest, res) => {
    const visits = store.listVisits(req.user!.organizationId, req.user!);
    res.json({ visits });
  });

  router.post('/visits', validateBody(createVisitSchema), (req: AuthenticatedRequest, res, next) => {
    try {
      const visit = store.createVisit(req.user!.organizationId, req.body, req.user!);
      res.status(201).json({ visit });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/visits/:id',
    validateBody(updateVisitSchema),
    (req: AuthenticatedRequest, res, next) => {
      try {
        const visit = store.updateVisit(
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
