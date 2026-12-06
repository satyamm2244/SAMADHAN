import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserProfile } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
}

interface JwtPayload {
  sub: string;
  orgId: string;
  role: string;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const pad = 4 - (input.length % 4 || 4);
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad === 4 ? 0 : pad);
  return Buffer.from(normalized, 'base64').toString('utf8');
}

export function signAuthToken(user: UserProfile, secret: string, ttlSeconds = 86400): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      orgId: user.organizationId,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    } satisfies JwtPayload),
  );
  const signature = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${signature}`;
}

export function verifyAuthToken(token: string, secret: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );

  const a = Buffer.from(signature);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as JwtPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createAuthMiddleware(
  repo: SamadhanRepository,
  config: AppConfig,
  supabase: SupabaseClient | null,
) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication token is required' });
        return;
      }

      const token = authHeader.slice('Bearer '.length).trim();

      const localPayload = verifyAuthToken(token, config.jwtSecret);
      if (localPayload) {
        const user = await repo.findUserById(localPayload.sub);
        if (!user || !user.isActive) {
          res.status(401).json({ error: 'Invalid or deactivated account' });
          return;
        }
        req.user = user;
        next();
        return;
      }

      if (supabase) {
        try {
          const { data, error } = await supabase.auth.getUser(token);
          if (!error && data.user) {
            const user =
              (await repo.findUserById(data.user.id)) ||
              (data.user.email ? await repo.findUserByEmail(data.user.email) : null);
            if (user && user.isActive) {
              req.user = user;
              next();
              return;
            }
          }
        } catch {
          // Fall through to 401
        }
      }

      res.status(401).json({ error: 'Invalid or expired authentication token' });
    } catch (err) {
      next(err);
    }
  };
}
