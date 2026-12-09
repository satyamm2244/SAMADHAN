import dotenv from 'dotenv';
import path from 'node:path';
import type { IntegrationStatus } from '@samadhan/shared';
import {
  DEFAULT_OVERPASS_URL,
  normalizeAndValidateOverpassUrl,
} from './integrations/discovery/osmOverpassAdapter.js';
import { isValidSenderEmail } from './integrations/email/resendAdapter.js';

function normalizeEnvValue(raw: string | undefined): string {
  let cleaned = (raw ?? '').trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2)
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

export interface AppConfig {
  port: number;
  nodeEnv: string;
  corsOrigins: string[];
  trustProxy: boolean | number;
  jwtSecret: string;
  rateLimitWindowMs: number;
  rateLimitMax: number;
  rateLimitStore: 'memory' | 'redis';
  redisUrl: string;
  allowInMemoryRateLimit: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  openaiApiKey: string;
  openaiModel: string;
  enableGooglePlaces?: boolean;
  googlePlacesApiKey: string;
  enableOsmDiscovery?: boolean;
  overpassApiUrl?: string;
  overpassFallbackUrl?: string;
  nominatimApiUrl?: string;
  osmUserAgent?: string;
  osmMaxRadiusKm?: number;
  osmCacheTtlMs?: number;
  osmRateLimitWindowMs?: number;
  osmRateLimitMax?: number;
  licensedDirectoryApiKey: string;
  licensedDirectoryBaseUrl: string;
  emailProvider: 'resend' | 'ses' | 'none';
  emailFromAddress: string;
  emailFromName: string;
  resendApiKey: string;
  awsRegion: string;
  awsAccessKeyId: string;
  awsSecretAccessKey: string;
  enableGoogleMaps?: boolean;
  googleMapsApiKey: string;
  mapboxAccessToken: string;
  routesOptimizationProvider: string;
}

export function loadConfig(): AppConfig {
  const rawCors = process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173';
  const nodeEnv = process.env.NODE_ENV || 'development';
  const devFallbackSecret = 'samadhan-local-dev-secret-change-before-production-deployment';
  const jwtSecret = process.env.JWT_SECRET || devFallbackSecret;

  if (
    nodeEnv === 'production' &&
    (!process.env.JWT_SECRET || jwtSecret === devFallbackSecret || jwtSecret.length < 32)
  ) {
    throw new Error(
      'FATAL: JWT_SECRET must be set to a strong (>=32 chars) random secret in production.',
    );
  }

  const corsOrigins = rawCors.split(',').map((s) => s.trim()).filter(Boolean);
  if (nodeEnv === 'production' && (!process.env.CORS_ORIGIN || corsOrigins.includes('*'))) {
    throw new Error(
      'FATAL: CORS_ORIGIN must be explicitly set to allowed origin URL(s) (never "*") in production.',
    );
  }

  const redisUrl = (process.env.REDIS_URL || '').trim();
  const allowInMemoryRateLimit = process.env.ALLOW_IN_MEMORY_RATE_LIMIT === 'true';
  const storeEnv = (process.env.RATE_LIMIT_STORE || '').toLowerCase();
  let rateLimitStore: 'memory' | 'redis' =
    storeEnv === 'redis'
      ? 'redis'
      : storeEnv === 'memory'
        ? 'memory'
        : nodeEnv === 'production'
          ? 'redis'
          : 'memory';

  if (rateLimitStore === 'redis' && !redisUrl) {
    if (allowInMemoryRateLimit && storeEnv !== 'redis') {
      rateLimitStore = 'memory';
      console.warn(
        '[SAMADHAN Warning] Running with in-memory rate limiting (ALLOW_IN_MEMORY_RATE_LIMIT=true). Not suitable for multi-instance production.',
      );
    } else {
      throw new Error(
        'FATAL: Shared Redis rate-limit store is required when RATE_LIMIT_STORE=redis or NODE_ENV=production. Set REDIS_URL, or set ALLOW_IN_MEMORY_RATE_LIMIT=true for single-instance staging only.',
      );
    }
  }

  const rawTrustProxy = (process.env.TRUST_PROXY || '').trim().toLowerCase();
  const trustProxy: boolean | number =
    rawTrustProxy === 'false'
      ? false
      : rawTrustProxy === 'true'
        ? true
        : rawTrustProxy
          ? Number(rawTrustProxy) || 1
          : nodeEnv === 'production'
            ? 1
            : false;

  const emailProviderRaw = normalizeEnvValue(process.env.EMAIL_PROVIDER).toLowerCase();
  if (
    emailProviderRaw &&
    emailProviderRaw !== 'resend' &&
    emailProviderRaw !== 'ses' &&
    emailProviderRaw !== 'none'
  ) {
    throw new Error(
      'Invalid EMAIL_PROVIDER: must be one of "resend", "ses", or "none".',
    );
  }
  const emailProvider =
    emailProviderRaw === 'resend' || emailProviderRaw === 'ses' ? emailProviderRaw : 'none';
  const emailFromAddress = normalizeEnvValue(process.env.EMAIL_FROM_ADDRESS);
  const emailFromName = normalizeEnvValue(process.env.EMAIL_FROM_NAME) || 'SAMADHAN Outreach';
  const resendApiKey = normalizeEnvValue(process.env.RESEND_API_KEY);

  if (emailProvider !== 'none' && emailFromAddress && !isValidSenderEmail(emailFromAddress)) {
    throw new Error(
      'Invalid EMAIL_FROM_ADDRESS: must be a bare valid email address (e.g. outreach@yourdomain.com).',
    );
  }

  return {
    port: Number(process.env.PORT || 4000),
    nodeEnv,
    corsOrigins,
    trustProxy,
    jwtSecret,
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 500),
    rateLimitStore,
    redisUrl,
    allowInMemoryRateLimit,
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    openaiApiKey: process.env.OPENAI_API_KEY || '',
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    enableGooglePlaces: process.env.ENABLE_GOOGLE_PLACES === 'true',
    googlePlacesApiKey: process.env.GOOGLE_PLACES_API_KEY || '',
    enableOsmDiscovery: process.env.ENABLE_OSM_DISCOVERY !== 'false',
    overpassApiUrl: normalizeAndValidateOverpassUrl(
      process.env.OVERPASS_API_URL,
      DEFAULT_OVERPASS_URL,
      'OVERPASS_API_URL',
    ),
    overpassFallbackUrl: normalizeAndValidateOverpassUrl(
      process.env.OVERPASS_FALLBACK_URL,
      '',
      'OVERPASS_FALLBACK_URL',
    ),
    nominatimApiUrl: (process.env.NOMINATIM_API_URL || '').trim(),
    osmUserAgent: (process.env.OSM_USER_AGENT || 'SAMADHAN-Discovery/1.0 (+https://samadhan.local)').trim(),
    osmMaxRadiusKm: Number(process.env.OSM_MAX_RADIUS_KM || 15),
    osmCacheTtlMs: Number(process.env.OSM_CACHE_TTL_MS || 15 * 60 * 1000),
    osmRateLimitWindowMs: Number(process.env.OSM_RATE_LIMIT_WINDOW_MS || 60_000),
    osmRateLimitMax: Number(process.env.OSM_RATE_LIMIT_MAX || 12),
    licensedDirectoryApiKey: process.env.LICENSED_DIRECTORY_API_KEY || '',
    licensedDirectoryBaseUrl: process.env.LICENSED_DIRECTORY_BASE_URL || '',
    emailProvider,
    emailFromAddress,
    emailFromName,
    resendApiKey,
    awsRegion: process.env.AWS_REGION || '',
    awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || '',
    awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || '',
    enableGoogleMaps: process.env.VITE_ENABLE_GOOGLE_MAPS === 'true',
    googleMapsApiKey: process.env.VITE_GOOGLE_MAPS_API_KEY || '',
    mapboxAccessToken: process.env.VITE_MAPBOX_ACCESS_TOKEN || '',
    routesOptimizationProvider: process.env.ROUTES_OPTIMIZATION_PROVIDER || 'none',
  };
}

function isValidGooglePlacesApiKey(key: string): boolean {
  const trimmed = (key || '').trim();
  if (trimmed.length < 10) return false;
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('placeholder') ||
    lower.includes('replace-with') ||
    lower.includes('your_') ||
    lower.includes('your-')
  ) {
    return false;
  }
  return true;
}

export function getIntegrationStatus(cfg: AppConfig): IntegrationStatus {
  const supabaseConfigured = Boolean(cfg.supabaseUrl && cfg.supabaseServiceRoleKey);
  const openaiConfigured = Boolean(cfg.openaiApiKey);
  const googlePlacesConfigured =
    Boolean(cfg.enableGooglePlaces) && isValidGooglePlacesApiKey(cfg.googlePlacesApiKey);
  const osmDiscoveryConfigured = cfg.enableOsmDiscovery !== false;
  const licensedDirectoryConfigured = Boolean(
    cfg.licensedDirectoryApiKey && cfg.licensedDirectoryBaseUrl,
  );
  const hasValidSenderEmail = isValidSenderEmail(cfg.emailFromAddress);
  const emailConfigured =
    (cfg.emailProvider === 'resend' && Boolean(cfg.resendApiKey.trim() && hasValidSenderEmail)) ||
    (cfg.emailProvider === 'ses' &&
      Boolean(
        cfg.awsRegion &&
          cfg.awsAccessKeyId &&
          cfg.awsSecretAccessKey &&
          hasValidSenderEmail,
      ));

  const activeAdapters: string[] = ['Manual / Field Verification'];
  if (osmDiscoveryConfigured) activeAdapters.push('OpenStreetMap (Overpass API)');
  if (googlePlacesConfigured) activeAdapters.push('Google Places API');
  if (licensedDirectoryConfigured) activeAdapters.push('Licensed Commercial Directory');

  return {
    database: {
      mode: supabaseConfigured ? 'supabase' : 'local_sandbox',
      configured: supabaseConfigured,
      label: supabaseConfigured
        ? 'Connected to Supabase PostgreSQL'
        : 'Local Persistent Sandbox (Sample + Local Records)',
    },
    ai: {
      configured: openaiConfigured,
      provider: openaiConfigured ? 'openai' : 'none',
      model: openaiConfigured ? cfg.openaiModel : undefined,
    },
    discovery: {
      googlePlacesConfigured,
      osmDiscoveryConfigured,
      osmAttribution: '© OpenStreetMap contributors (ODbL-1.0)',
      licensedDirectoryConfigured,
      activeAdapters,
      coverageNote:
        'Discovery reflects indexed records from configured providers and verified field submissions. Community and directory sources are non-exhaustive.',
    },
    maps: {
      googleMapsConfigured: Boolean(cfg.enableGoogleMaps && cfg.googleMapsApiKey),
      mapboxConfigured: Boolean(cfg.mapboxAccessToken),
      routeOptimizationAvailable: cfg.routesOptimizationProvider !== 'none',
      defaultMapProvider:
        cfg.enableGoogleMaps && cfg.googleMapsApiKey
          ? 'Google Maps'
          : cfg.mapboxAccessToken
            ? 'Mapbox'
            : 'OpenStreetMap (Leaflet)',
    },
    email: {
      configured: emailConfigured,
      provider: emailConfigured ? cfg.emailProvider : 'none',
      fromAddress: emailConfigured ? cfg.emailFromAddress : undefined,
    },
  };
}
