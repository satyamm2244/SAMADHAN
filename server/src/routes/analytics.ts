import { Router } from 'express';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';

export function createAnalyticsRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get(
    '/',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const report = await repo.getAnalyticsReport(req.user!.organizationId);
        res.json(report);
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
