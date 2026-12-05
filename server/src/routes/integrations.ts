import { Router } from 'express';
import { getIntegrationStatus, type AppConfig } from '../config.js';

export function createIntegrationsRouter(config: AppConfig) {
  const router = Router();

  router.get('/status', (_req, res) => {
    res.json(getIntegrationStatus(config));
  });

  return router;
}
