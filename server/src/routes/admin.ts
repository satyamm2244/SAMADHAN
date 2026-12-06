import { Router } from 'express';
import { z } from 'zod';
import { userRoleSchema } from '@samadhan/shared';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function createAdminRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get(
    '/organizations',
    requireRole('super_admin', 'organization_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        res.json({ organizations: await repo.listOrganizations(req.user!) });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/members',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        res.json({
          members: await repo.listUsersForOrganization(
            req.user!.organizationId,
            req.user!.role,
          ),
        });
      } catch (err) {
        next(err);
      }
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
    async (req: AuthenticatedRequest, res, next) => {
      try {
        if (
          req.user!.role === 'sales_manager' &&
          (req.body.role !== undefined || req.body.isActive !== undefined)
        ) {
          res.status(403).json({
            error:
              'Sales Managers can assign territories but only Organization Admins or Super Admins can change roles or account activation.',
          });
          return;
        }
        const updated = await repo.updateMemberRoleAndAreas(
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
    async (req: AuthenticatedRequest, res, next) => {
      try {
        res.json({
          logs: await repo.listActivityLogs(req.user!.organizationId, req.user!.role),
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
