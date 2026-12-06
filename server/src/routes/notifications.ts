import { Router } from 'express';
import type { SamadhanRepository } from '../db/repository.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';

export function createNotificationsRouter(repo: SamadhanRepository) {
  const router = Router();

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const notifications = await repo.listNotifications(
        req.user!.organizationId,
        req.user!.id,
      );
      const unreadCount = notifications.filter((n) => !n.isRead).length;
      res.json({ notifications, unreadCount });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id/read', async (req: AuthenticatedRequest, res, next) => {
    try {
      const updated = await repo.markNotificationRead(
        req.user!.organizationId,
        req.user!.id,
        String(req.params.id),
      );
      if (!updated) {
        res.status(404).json({ error: 'Notification not found.' });
        return;
      }
      res.json({ notification: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post('/read-all', async (req: AuthenticatedRequest, res, next) => {
    try {
      const count = await repo.markAllNotificationsRead(
        req.user!.organizationId,
        req.user!.id,
      );
      res.json({ markedCount: count });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
