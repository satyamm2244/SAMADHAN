import { Router } from 'express';
import { loginSchema, registerSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import { verifyPassword } from '../db/seedData.js';
import { sanitizeUser, type SamadhanStore } from '../db/store.js';
import {
  signAuthToken,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { createAuthRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter(
  store: SamadhanStore,
  config: AppConfig,
  requireAuth: ReturnType<typeof import('../middleware/auth.js').createAuthMiddleware>,
  disableRateLimit = false,
) {
  const router = Router();
  const authLimiter = disableRateLimit
    ? (_req: unknown, _res: unknown, next: () => void) => next()
    : createAuthRateLimiter();

  router.post(
    '/register',
    authLimiter,
    validateBody(registerSchema),
    (req, res, next) => {
      try {
        const result = store.registerUser(req.body);
        const token = signAuthToken(result.user, config.jwtSecret);
        res.status(201).json({
          token,
          user: result.user,
          organization: result.organization,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/login',
    authLimiter,
    validateBody(loginSchema),
    (req, res) => {
      const { email, password } = req.body as { email: string; password: string };
      const user = store.findUserByEmail(email);
      if (!user || !user.isActive) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const valid = verifyPassword(password, user.passwordHash, user.passwordSalt);
      if (!valid) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const profile = sanitizeUser(user);
      const token = signAuthToken(profile, config.jwtSecret);
      res.json({ token, user: profile });
    },
  );

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
