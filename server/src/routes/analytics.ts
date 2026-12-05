import { Router } from 'express';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';

export function createAnalyticsRouter(store: SamadhanStore) {
  const router = Router();

  router.get(
    '/',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    (req: AuthenticatedRequest, res) => {
      const report = store.getAnalyticsReport(req.user!.organizationId);
      res.json(report);
    },
  );

  return router;
}
