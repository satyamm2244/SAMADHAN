import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { loadConfig, getIntegrationStatus, type AppConfig } from './config.js';
import { LocalJsonRepository } from './db/localJsonRepository.js';
import type { SamadhanRepository } from './db/repository.js';
import type { StoreOptions } from './db/store.js';
import { createSupabaseAdminClient, createSupabaseAnonClient } from './db/supabase.js';
import { SupabasePostgresRepository } from './db/supabasePostgresRepository.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createRateLimitSubsystem } from './middleware/rateLimit.js';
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
  repository?: SamadhanRepository;
  disableRateLimit?: boolean;
}

export function createApp(options: CreateAppOptions = {}) {
  const config = options.config || loadConfig();
  const supabaseAdmin = createSupabaseAdminClient(config);
  const supabaseAnon = createSupabaseAnonClient(config);

  if (
    config.nodeEnv === 'production' &&
    !options.repository &&
    (!supabaseAdmin || !supabaseAnon)
  ) {
    throw new Error(
      'FATAL: SUPABASE_URL, SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY are required in production. Refusing to fall back to JSON storage.',
    );
  }

  let repository: SamadhanRepository;
  if (options.repository) {
    repository = options.repository;
  } else if (options.storeOptions !== undefined) {
    repository = new LocalJsonRepository(options.storeOptions);
  } else if (supabaseAdmin) {
    repository = new SupabasePostgresRepository(supabaseAdmin, supabaseAnon);
  } else {
    repository = new LocalJsonRepository();
  }

  const rateLimitSubsystem = createRateLimitSubsystem(config, options.disableRateLimit);
  const requireAuth = createAuthMiddleware(repository, config, supabaseAdmin);

  const app = express();

  if (config.trustProxy !== false) {
    app.set('trust proxy', config.trustProxy);
  }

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
    app.use('/api', rateLimitSubsystem.apiLimiter);
  }

  app.get('/api/health', (_req, res) => {
    const status = getIntegrationStatus(config);
    res.json({
      status: 'ok',
      service: 'samadhan-api',
      timestamp: new Date().toISOString(),
      databaseMode: repository.mode,
      configuredMode: status.database.mode,
      rateLimitStore: rateLimitSubsystem.storeType,
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    if (repository.mode === 'supabase' && supabaseAdmin) {
      const { error } = await supabaseAdmin.from('roles').select('key').limit(1);
      if (error) {
        res.status(503).json({
          status: 'degraded',
          databaseConnected: false,
          timestamp: new Date().toISOString(),
        });
        return;
      }
    }
    res.json({
      status: 'ready',
      databaseMode: repository.mode,
      databaseConnected: true,
      rateLimitStore: rateLimitSubsystem.storeType,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/public/unsubscribe', async (req, res, next) => {
    try {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const verified = verifyUnsubscribeToken(token, config.jwtSecret);
      if (!verified) {
        res.status(400).json({ error: 'Invalid or expired unsubscribe token.' });
        return;
      }
      await repository.addUnsubscribe(
        verified.orgId,
        verified.email,
        'One-click email opt-out link',
      );
      res.json({
        unsubscribed: true,
        email: verified.email,
        message: 'You have been unsubscribed from future outreach emails from this organization.',
      });
    } catch (err) {
      next(err);
    }
  });

  app.use(
    '/api/auth',
    createAuthRouter(
      repository,
      config,
      requireAuth,
      options.disableRateLimit,
      rateLimitSubsystem.authLimiter,
    ),
  );
  app.use('/api/integrations', requireAuth, createIntegrationsRouter(config));
  app.use('/api/dashboard', requireAuth, createDashboardRouter(repository));
  app.use(
    '/api/businesses',
    requireAuth,
    createBusinessesRouter(repository, config, rateLimitSubsystem.osmDiscoveryLimiter),
  );
  app.use('/api/radar', requireAuth, createRadarRouter(repository, config));
  app.use('/api/leads', requireAuth, createLeadsRouter(repository));
  app.use('/api/field-ops', requireAuth, createFieldOpsRouter(repository));
  app.use('/api/routes', requireAuth, createRoutesRouter(repository, config));
  app.use('/api/campaigns', requireAuth, createCampaignsRouter(repository, config));
  app.use('/api/notifications', requireAuth, createNotificationsRouter(repository));
  app.use('/api/analytics', requireAuth, createAnalyticsRouter(repository));
  app.use('/api/admin', requireAuth, createAdminRouter(repository));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(errorHandler);

  return {
    app,
    repository,
    config,
    supabaseAdmin,
    supabaseAnon,
    close: rateLimitSubsystem.close,
  };
}
