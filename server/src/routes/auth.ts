import { Router, type RequestHandler } from 'express';
import { loginSchema, registerSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import {
  signAuthToken,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { createAuthRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter(
  repo: SamadhanRepository,
  config: AppConfig,
  requireAuth: ReturnType<typeof import('../middleware/auth.js').createAuthMiddleware>,
  disableRateLimit = false,
  customAuthLimiter?: RequestHandler,
) {
  const router = Router();
  const authLimiter: RequestHandler = disableRateLimit
    ? (_req, _res, next) => next()
    : customAuthLimiter || createAuthRateLimiter();

  router.post(
    '/register',
    authLimiter,
    validateBody(registerSchema),
    async (req, res, next) => {
      try {
        const result = await repo.registerUser(req.body);
        const token = result.token || signAuthToken(result.user, config.jwtSecret);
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
    async (req, res, next) => {
      try {
        const { email, password } = req.body as { email: string; password: string };
        const authResult = await repo.authenticateWithPassword(email, password);
        if (!authResult) {
          res.status(401).json({ error: 'Invalid email or password.' });
          return;
        }

        const token = authResult.token || signAuthToken(authResult.user, config.jwtSecret);
        res.json({ token, user: authResult.user });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
