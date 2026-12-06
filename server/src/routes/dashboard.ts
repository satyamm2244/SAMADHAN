import { Router } from 'express';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';

export function createDashboardRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.user!;
      const summary = await repo.getDashboardSummary(user.organizationId, user);
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
