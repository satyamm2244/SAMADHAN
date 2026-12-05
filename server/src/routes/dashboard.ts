import { Router } from 'express';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';

export function createDashboardRouter(store: SamadhanStore) {
  const router = Router();

  router.get('/', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const summary = store.getDashboardSummary(user.organizationId, user);
    res.json(summary);
  });

  return router;
}
