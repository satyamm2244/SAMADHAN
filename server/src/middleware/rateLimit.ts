import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { createClient, type RedisClientType } from 'redis';
import type { AppConfig } from '../config.js';

export interface RateLimitSubsystem {
  storeType: 'memory' | 'redis';
  apiLimiter: RequestHandler;
  authLimiter: RequestHandler;
  osmDiscoveryLimiter: RequestHandler;
  close: () => Promise<void>;
}

/**
 * Builds API, Auth, and OSM discovery rate limiters backed either by a shared Redis store
 * (required for multi-instance production) or Express in-memory store (local dev/tests).
 */
export function createRateLimitSubsystem(
  config: AppConfig,
  disableRateLimit = false,
): RateLimitSubsystem {
  const osmWindowMs = config.osmRateLimitWindowMs ?? 60_000;
  const osmMax = config.osmRateLimitMax ?? 12;

  const osmKeyGenerator = (req: Parameters<RequestHandler>[0]) => {
    const authReq = req as { user?: { organizationId?: string; id?: string } };
    if (authReq.user?.organizationId && authReq.user?.id) {
      return `org:${authReq.user.organizationId}:usr:${authReq.user.id}`;
    }
    return 'unauthenticated';
  };

  if (disableRateLimit) {
    const noop: RequestHandler = (_req, _res, next) => next();
    return {
      storeType: 'memory',
      apiLimiter: noop,
      authLimiter: noop,
      osmDiscoveryLimiter: noop,
      close: async () => {},
    };
  }

  if (config.rateLimitStore === 'redis') {
    if (!config.redisUrl) {
      throw new Error(
        'FATAL: REDIS_URL is required when rateLimitStore is set to "redis".',
      );
    }

    const client: RedisClientType = createClient({
      url: config.redisUrl,
      socket: {
        reconnectStrategy: (retries) => Math.min(retries * 200, 3000),
      },
    });

    client.on('error', (err: Error) => {
      // Log message only; never log REDIS_URL credentials
      console.error('[SAMADHAN Redis RateLimit Error]', err.message);
    });

    void client.connect().catch((err: unknown) => {
      console.error(
        '[SAMADHAN Redis Connect Failed]',
        err instanceof Error ? err.message : 'Unknown error',
      );
    });

    const apiStore = new RedisStore({
      sendCommand: (...args: string[]) => client.sendCommand(args),
      prefix: 'samadhan:rl:api:',
    });
    const authStore = new RedisStore({
      sendCommand: (...args: string[]) => client.sendCommand(args),
      prefix: 'samadhan:rl:auth:',
    });
    const osmStore = new RedisStore({
      sendCommand: (...args: string[]) => client.sendCommand(args),
      prefix: 'samadhan:rl:osm:',
    });

    return {
      storeType: 'redis',
      apiLimiter: rateLimit({
        windowMs: config.rateLimitWindowMs,
        max: config.rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        store: apiStore,
        message: { error: 'Too many requests. Please slow down and try again shortly.' },
      }),
      authLimiter: rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 60,
        standardHeaders: true,
        legacyHeaders: false,
        store: authStore,
        message: { error: 'Too many authentication attempts. Please try again later.' },
      }),
      osmDiscoveryLimiter: rateLimit({
        windowMs: osmWindowMs,
        max: osmMax,
        standardHeaders: true,
        legacyHeaders: false,
        store: osmStore,
        keyGenerator: osmKeyGenerator,
        message: {
          error:
            'Too many OpenStreetMap discovery requests. Please wait before querying Overpass API again.',
          code: 'OSM_RATE_LIMITED',
        },
      }),
      close: async () => {
        if (client.isOpen) {
          await client.quit();
        }
      },
    };
  }

  return {
    storeType: 'memory',
    apiLimiter: rateLimit({
      windowMs: config.rateLimitWindowMs,
      max: config.rateLimitMax,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many requests. Please slow down and try again shortly.' },
    }),
    authLimiter: rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many authentication attempts. Please try again later.' },
    }),
    osmDiscoveryLimiter: rateLimit({
      windowMs: osmWindowMs,
      max: osmMax,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: osmKeyGenerator,
      message: {
        error:
          'Too many OpenStreetMap discovery requests. Please wait before querying Overpass API again.',
        code: 'OSM_RATE_LIMITED',
      },
    }),
    close: async () => {},
  };
}

export function createApiRateLimiter(config: AppConfig) {
  return createRateLimitSubsystem(config).apiLimiter;
}

export function createAuthRateLimiter(config?: AppConfig) {
  if (config) {
    return createRateLimitSubsystem(config).authLimiter;
  }
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });
}
