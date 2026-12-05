import { Router } from 'express';
import { z } from 'zod';
import { userRoleSchema } from '@samadhan/shared';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function createAdminRouter(store: SamadhanStore) {
  const router = Router();

  router.get(
    '/organizations',
    requireRole('super_admin', 'organization_admin'),
    (req: AuthenticatedRequest, res) => {
      res.json({ organizations: store.listOrganizations(req.user!) });
    },
  );

  router.get(
    '/members',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    (req: AuthenticatedRequest, res) => {
      res.json({
        members: store.listUsersForOrganization(req.user!.organizationId, req.user!.role),
      });
    },
  );

  router.patch(
    '/members/:id',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(
      z.object({
        role: userRoleSchema.optional(),
        assignedAreas: z.array(z.string().trim().min(1)).optional(),
        isActive: z.boolean().optional(),
      }),
    ),
    (req: AuthenticatedRequest, res, next) => {
      try {
        if (
          req.user!.role === 'sales_manager' &&
          (req.body.role !== undefined || req.body.isActive !== undefined)
        ) {
          res.status(403).json({
            error: 'Sales Managers can assign territories but only Organization Admins or Super Admins can change roles or account activation.',
          });
          return;
        }
        const updated = store.updateMemberRoleAndAreas(
          req.user!.organizationId,
          String(req.params.id),
          req.body,
          req.user!,
        );
        if (!updated) {
          res.status(404).json({ error: 'Member not found.' });
          return;
        }
        res.json({ member: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/audit-logs',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    (req: AuthenticatedRequest, res) => {
      res.json({
        logs: store.listActivityLogs(req.user!.organizationId, req.user!.role),
      });
    },
  );

  return router;
}
