import { Router } from 'express';
import { z } from 'zod';
import { createRoutePlanSchema, visitStatusSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';

export function createRoutesRouter(repo: SamadhanRepository, config: AppConfig) {
  const router = Router();
  const optimizationAvailable = config.routesOptimizationProvider !== 'none';

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const plans = await repo.listRoutePlans(req.user!.organizationId, req.user!);
      res.json({
        plans,
        optimizationAvailable,
        optimizationLimitationNote: optimizationAvailable
          ? 'Automated multi-stop optimization is enabled.'
          : 'Automated route optimization is unavailable without a configured Google Routes or Mapbox Optimization API key. Stops follow your manual sequence.',
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', validateBody(createRoutePlanSchema), async (req: AuthenticatedRequest, res, next) => {
    try {
      const plan = await repo.createRoutePlan(
        req.user!.organizationId,
        {
          ...req.body,
          optimizationAvailable,
        },
        req.user!,
      );
      res.status(201).json({ plan });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/:id/stops/:stopId',
    validateBody(z.object({ visitStatus: visitStatusSchema })),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const updated = await repo.updateRouteStop(
          req.user!.organizationId,
          String(req.params.id),
          String(req.params.stopId),
          req.body.visitStatus,
          req.user!,
        );
        if (!updated) {
          res.status(404).json({ error: 'Route plan or stop not found.' });
          return;
        }
        res.json({ plan: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:id/reorder',
    validateBody(z.object({ stopIds: z.array(z.string().min(1)).min(1) })),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const updated = await repo.reorderRouteStops(
          req.user!.organizationId,
          String(req.params.id),
          req.body.stopIds,
          req.user!,
        );
        if (!updated) {
          res.status(404).json({ error: 'Route plan not found.' });
          return;
        }
        res.json({ plan: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
