import { Router } from 'express';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';

export function createNotificationsRouter(store: SamadhanStore) {
  const router = Router();

  router.get('/', (req: AuthenticatedRequest, res) => {
    const notifications = store.listNotifications(req.user!.organizationId, req.user!.id);
    const unreadCount = notifications.filter((n) => !n.isRead).length;
    res.json({ notifications, unreadCount });
  });

  router.patch('/:id/read', (req: AuthenticatedRequest, res) => {
    const updated = store.markNotificationRead(
      req.user!.organizationId,
      req.user!.id,
      String(req.params.id),
    );
    if (!updated) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    res.json({ notification: updated });
  });

  router.post('/read-all', (req: AuthenticatedRequest, res) => {
    const count = store.markAllNotificationsRead(req.user!.organizationId, req.user!.id);
    res.json({ markedCount: count });
  });

  return router;
}
