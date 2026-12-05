import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { loadConfig, getIntegrationStatus, type AppConfig } from './config.js';
import { SamadhanStore, type StoreOptions } from './db/store.js';
import { createSupabaseAdminClient } from './db/supabase.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createApiRateLimiter } from './middleware/rateLimit.js';
import { createAdminRouter } from './routes/admin.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createAuthRouter } from './routes/auth.js';
import { createBusinessesRouter } from './routes/businesses.js';
import { createCampaignsRouter, verifyUnsubscribeToken } from './routes/campaigns.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { createFieldOpsRouter } from './routes/fieldOps.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createLeadsRouter } from './routes/leads.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createRadarRouter } from './routes/radar.js';
import { createRoutesRouter } from './routes/routes.js';

export interface CreateAppOptions {
  config?: AppConfig;
  storeOptions?: StoreOptions;
  disableRateLimit?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const config = options.config || loadConfig();
  const store = new SamadhanStore(options.storeOptions);
  const supabase = createSupabaseAdminClient(config);
  const requireAuth = createAuthMiddleware(store, config, supabase);

  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes(origin) || config.nodeEnv === 'test') {
          callback(null, true);
          return;
        }
        callback(new Error('CORS origin not permitted'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  if (!options.disableRateLimit) {
    app.use('/api', createApiRateLimiter(config));
  }

  app.get('/api/health', (_req, res) => {
    const status = getIntegrationStatus(config);
    res.json({
      status: 'ok',
      service: 'samadhan-api',
      timestamp: new Date().toISOString(),
      databaseMode: status.database.mode,
    });
  });

  app.get('/api/public/unsubscribe', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const verified = verifyUnsubscribeToken(token, config.jwtSecret);
    if (!verified) {
      res.status(400).json({ error: 'Invalid or expired unsubscribe token.' });
      return;
    }
    store.addUnsubscribe(verified.orgId, verified.email, 'One-click email opt-out link');
    res.json({
      unsubscribed: true,
      email: verified.email,
      message: 'You have been unsubscribed from future outreach emails from this organization.',
    });
  });

  app.use('/api/auth', createAuthRouter(store, config, requireAuth, options.disableRateLimit));
  app.use('/api/integrations', requireAuth, createIntegrationsRouter(config));
  app.use('/api/dashboard', requireAuth, createDashboardRouter(store));
  app.use('/api/businesses', requireAuth, createBusinessesRouter(store));
  app.use('/api/radar', requireAuth, createRadarRouter(store, config));
  app.use('/api/leads', requireAuth, createLeadsRouter(store));
  app.use('/api/field-ops', requireAuth, createFieldOpsRouter(store));
  app.use('/api/routes', requireAuth, createRoutesRouter(store, config));
  app.use('/api/campaigns', requireAuth, createCampaignsRouter(store, config));
  app.use('/api/notifications', requireAuth, createNotificationsRouter(store));
  app.use('/api/analytics', requireAuth, createAnalyticsRouter(store));
  app.use('/api/admin', requireAuth, createAdminRouter(store));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(errorHandler);

  return { app, store, config };
}
