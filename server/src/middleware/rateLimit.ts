import type { RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { createClient, type RedisClientType } from 'redis';
import type { AppConfig } from '../config.js';

export interface RateLimitSubsystem {
  storeType: 'memory' | 'redis';
  apiLimiter: RequestHandler;
  authLimiter: RequestHandler;
  close: () => Promise<void>;
}

/**
 * Builds API and Auth rate limiters backed either by a shared Redis store
 * (required for multi-instance production) or Express in-memory store (local dev/tests).
 */
export function createRateLimitSubsystem(
  config: AppConfig,
  disableRateLimit = false,
): RateLimitSubsystem {
  if (disableRateLimit) {
    const noop: RequestHandler = (_req, _res, next) => next();
    return {
      storeType: 'memory',
      apiLimiter: noop,
      authLimiter: noop,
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
