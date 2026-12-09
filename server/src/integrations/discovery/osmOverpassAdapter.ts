import {
  GEOGRAPHY_PRESETS,
  type OsmDiscoveryCandidate,
  type OsmElementType,
  type OsmMapBounds,
} from '@samadhan/shared';
import { haversineDistanceKm } from './duplicateDetector.js';
import type {
  DiscoveredBusinessCandidate,
  DiscoveryAdapterResult,
  DiscoveryQuery,
  DiscoverySourceAdapter,
} from './types.js';

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const OSM_LICENSE = 'ODbL-1.0' as const;
export const OSM_COVERAGE_DISCLOSURE =
  'OpenStreetMap data is community-contributed and may be incomplete or out of date in some areas. Absence from OSM results does not mean no businesses exist here.';

export const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const DEFAULT_USER_AGENT = 'SAMADHAN-Discovery/1.0 (+https://samadhan.local)';
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_RADIUS_KM = 15;
const MAX_BOUNDS_SPAN_DEG = 0.35;

interface OsmTagSelector {
  key: 'amenity' | 'shop' | 'healthcare' | 'tourism' | 'office' | 'craft' | 'leisure';
  valueRegex: string;
}

const CATEGORY_TO_OSM_SELECTORS: Record<string, OsmTagSelector[]> = {
  'Hospitals & Clinics': [
    { key: 'amenity', valueRegex: '^(hospital|clinic|doctors|dentist)$' },
    { key: 'healthcare', valueRegex: '^(hospital|clinic|doctor|centre)$' },
  ],
  'Restaurants & Cafes': [
    { key: 'amenity', valueRegex: '^(restaurant|cafe|fast_food|ice_cream|food_court)$' },
    { key: 'shop', valueRegex: '^(bakery|coffee|tea|pastry)$' },
  ],
  'Grocery & Kirana Stores': [
    { key: 'shop', valueRegex: '^(supermarket|convenience|grocery|greengrocer|department_store)$' },
  ],
  'Shopping Malls': [{ key: 'shop', valueRegex: '^(mall|department_store)$' }],
  'Retail Shops': [{ key: 'shop', valueRegex: '^(general|variety_store|gift|books|stationery|hardware)$' }],
  'Medical Stores & Pharmacies': [
    { key: 'amenity', valueRegex: '^(pharmacy)$' },
    { key: 'shop', valueRegex: '^(chemist|medical_supply)$' },
  ],
  'Electronics Stores': [
    { key: 'shop', valueRegex: '^(electronics|computer|appliance|hifi)$' },
  ],
  'Mobile Shops': [{ key: 'shop', valueRegex: '^(mobile_phone|telecommunication)$' }],
  'Clothing Stores': [{ key: 'shop', valueRegex: '^(clothes|fashion|shoes|boutique|tailor)$' }],
  'Hotels & Hospitality': [
    { key: 'tourism', valueRegex: '^(hotel|guest_house|hostel|motel|resort)$' },
  ],
  'Schools & Colleges': [
    { key: 'amenity', valueRegex: '^(school|college|university|kindergarten|training)$' },
  ],
  'Offices & Corporate': [{ key: 'office', valueRegex: '^(company|it|consulting|financial|coworking|estate_agent|lawyer|accountant)$' }],
  'Automobile Dealerships': [{ key: 'shop', valueRegex: '^(car|car_repair|motorcycle|tyres|car_parts)$' }],
  'Salons & Wellness': [
    { key: 'shop', valueRegex: '^(hairdresser|beauty|cosmetics|massage)$' },
    { key: 'leisure', valueRegex: '^(fitness_centre|spa)$' },
  ],
  'Wholesalers & Distributors': [{ key: 'shop', valueRegex: '^(wholesale|trade)$' }],
  'Warehouses & Logistics': [
    { key: 'office', valueRegex: '^(logistics|courier|moving_company)$' },
    { key: 'amenity', valueRegex: '^(post_office)$' },
  ],
  'Real Estate Businesses': [{ key: 'office', valueRegex: '^(estate_agent|property_management)$' }],
  'Startups & Tech': [{ key: 'office', valueRegex: '^(it|coworking|research|telecommunication)$' }],
};

const DEFAULT_COMMERCIAL_SELECTORS: OsmTagSelector[] = [
  { key: 'shop', valueRegex: '.+' },
  { key: 'amenity', valueRegex: '^(restaurant|cafe|fast_food|pharmacy|clinic|hospital|bank|fuel|school|college)$' },
  { key: 'office', valueRegex: '.+' },
  { key: 'tourism', valueRegex: '^(hotel|guest_house|hostel)$' },
];

interface OverpassElement {
  type: OsmElementType;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
  remark?: string;
}

export interface OsmDiscoverInput {
  organizationId: string;
  country?: string;
  state?: string;
  city?: string;
  locality?: string | null;
  categories?: string[];
  customQuery?: string;
  centerLat?: number | null;
  centerLng?: number | null;
  radiusKm?: number;
  bounds?: OsmMapBounds | null;
  limit?: number;
}

export interface OsmDiscoverResponse {
  ok: boolean;
  configured: boolean;
  errorCode?: string;
  statusMessage: string;
  attribution: string;
  license: typeof OSM_LICENSE;
  coverageDisclosure: string;
  cacheHit: boolean;
  fallbackUsed?: boolean;
  queryAreaDescription: string;
  candidates: OsmDiscoveryCandidate[];
}

export interface OsmOverpassAdapterOptions {
  enabled?: boolean;
  overpassApiUrl?: string;
  overpassFallbackUrl?: string;
  nominatimApiUrl?: string;
  userAgent?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxRadiusKm?: number;
  minRequestIntervalMs?: number;
}

interface CachedOsmEntry {
  expiresAt: number;
  candidates: OsmDiscoveryCandidate[];
  queryAreaDescription: string;
}

interface OsmErrorDiagnostics {
  category: string;
  causeCode?: string;
  errno?: number | string;
  syscall?: string;
  httpStatus?: number;
  sanitizedMessage?: string;
}

class OsmUpstreamError extends Error {
  public readonly diagnostics: OsmErrorDiagnostics;

  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable = true,
    diagnostics: Partial<OsmErrorDiagnostics> = {},
  ) {
    super(message);
    this.diagnostics = {
      category: diagnostics.category || code.toLowerCase(),
      ...(diagnostics.causeCode ? { causeCode: diagnostics.causeCode } : {}),
      ...(diagnostics.errno !== undefined ? { errno: diagnostics.errno } : {}),
      ...(diagnostics.syscall ? { syscall: diagnostics.syscall } : {}),
      ...(diagnostics.httpStatus !== undefined ? { httpStatus: diagnostics.httpStatus } : {}),
      ...(diagnostics.sanitizedMessage
        ? { sanitizedMessage: sanitizeErrorText(diagnostics.sanitizedMessage) }
        : {}),
    };
  }
}

function sanitizeErrorText(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s'")\]]+/gi, '[redacted-url]')
    .replace(/\b(Bearer|Basic)\s+[^\s]+/gi, '$1 [redacted]')
    .replace(
      /\b(token|api_?key|secret|password|key|authorization|x-api-key|cookie)\s*[:=]\s*[^&\s,;]+/gi,
      '$1=[redacted]',
    )
    .replace(/\[out:json\][\s\S]*/i, '[redacted-query]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

interface ExtractedCauseDetails {
  code?: string;
  errno?: number | string;
  syscall?: string;
  message?: string;
}

function extractErrorCauseDetails(err: unknown): ExtractedCauseDetails {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' ? { message: err } : {};
  }

  const visited = new Set<unknown>();
  const queue: unknown[] = [err];
  let code: string | undefined;
  let errno: number | string | undefined;
  let syscall: string | undefined;
  const messages: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    const record = current as {
      code?: unknown;
      errno?: unknown;
      syscall?: unknown;
      message?: unknown;
      cause?: unknown;
      errors?: unknown;
    };

    if (!code && typeof record.code === 'string' && record.code.trim()) {
      code = record.code.trim();
    }
    if (
      errno === undefined &&
      (typeof record.errno === 'number' || (typeof record.errno === 'string' && record.errno.trim()))
    ) {
      errno = record.errno;
    }
    if (!syscall && typeof record.syscall === 'string' && record.syscall.trim()) {
      syscall = record.syscall.trim();
    }
    if (typeof record.message === 'string' && record.message.trim()) {
      messages.push(record.message.trim());
    }

    if (record.cause) {
      queue.push(record.cause);
    }
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) {
        queue.push(nested);
      }
    }
  }

  return {
    code,
    errno,
    syscall,
    message: messages.length > 0 ? messages.join(' | ') : undefined,
  };
}

function classifyFetchError(
  err: unknown,
  timeoutMs: number,
  httpStatus?: number,
): OsmUpstreamError {
  const details = extractErrorCauseDetails(err);
  const causeCode = details.code?.toUpperCase();
  const isAbortOrTimeout =
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    causeCode === 'ABORT_ERR';

  if (
    isAbortOrTimeout ||
    causeCode === 'UND_ERR_CONNECT_TIMEOUT' ||
    causeCode === 'UND_ERR_BODY_TIMEOUT' ||
    causeCode === 'UND_ERR_HEADERS_TIMEOUT' ||
    causeCode === 'ETIMEDOUT'
  ) {
    const isConnectTimeout =
      causeCode === 'UND_ERR_CONNECT_TIMEOUT' ||
      causeCode === 'UND_ERR_HEADERS_TIMEOUT' ||
      causeCode === 'ETIMEDOUT';
    const isBodyTimeout = causeCode === 'UND_ERR_BODY_TIMEOUT';
    return new OsmUpstreamError(
      'OSM_TIMEOUT',
      isBodyTimeout
        ? 'Overpass API response stream timed out before completing. Try narrowing your radius or zooming in.'
        : isConnectTimeout
          ? 'Overpass API connection timed out. Try narrowing your radius or zooming in.'
          : `Overpass API request timed out after ${Math.round(timeoutMs / 1000)}s. Try narrowing your radius or zooming in.`,
      true,
      {
        category: isBodyTimeout
          ? 'body_timeout'
          : isConnectTimeout
            ? 'connect_timeout'
            : 'request_timeout',
        causeCode: details.code,
        errno: details.errno,
        syscall: details.syscall,
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        sanitizedMessage: details.message,
      },
    );
  }

  if (causeCode === 'ENOTFOUND' || causeCode === 'EAI_AGAIN') {
    return new OsmUpstreamError(
      'OSM_DNS_ERROR',
      'Overpass upstream DNS lookup failed. Wait a moment before retrying.',
      true,
      {
        category: 'dns_error',
        causeCode: details.code,
        errno: details.errno,
        syscall: details.syscall,
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        sanitizedMessage: details.message,
      },
    );
  }

  if (causeCode === 'ENETUNREACH' || causeCode === 'EHOSTUNREACH') {
    return new OsmUpstreamError(
      'OSM_NETWORK_UNREACHABLE',
      'Overpass upstream network is unreachable from this server. Try again shortly or configure OVERPASS_FALLBACK_URL.',
      true,
      {
        category: 'network_unreachable',
        causeCode: details.code,
        errno: details.errno,
        syscall: details.syscall,
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        sanitizedMessage: details.message,
      },
    );
  }

  if (
    causeCode === 'ECONNRESET' ||
    causeCode === 'ECONNREFUSED' ||
    causeCode === 'EPIPE' ||
    causeCode === 'UND_ERR_SOCKET'
  ) {
    return new OsmUpstreamError(
      'OSM_CONNECTION_FAILED',
      'Overpass upstream connection failed or was reset. Wait a moment before retrying.',
      true,
      {
        category: 'connection_failed',
        causeCode: details.code,
        errno: details.errno,
        syscall: details.syscall,
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        sanitizedMessage: details.message,
      },
    );
  }

  const isTlsError =
    Boolean(
      causeCode &&
        (causeCode.startsWith('ERR_TLS_') ||
          causeCode.startsWith('ERR_SSL_') ||
          causeCode.startsWith('ERR_CERT_') ||
          causeCode === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
          causeCode === 'CERT_HAS_EXPIRED' ||
          causeCode === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
          causeCode === 'SELF_SIGNED_CERT_IN_CHAIN'),
    ) || Boolean(details.message && /\b(tls|ssl|certificate|altnames?|self[- ]signed)\b/i.test(details.message));

  if (isTlsError) {
    return new OsmUpstreamError(
      'OSM_TLS_ERROR',
      'Overpass upstream TLS verification failed. Check upstream endpoint configuration.',
      true,
      {
        category: 'tls_error',
        causeCode: details.code,
        errno: details.errno,
        syscall: details.syscall,
        ...(httpStatus !== undefined ? { httpStatus } : {}),
        sanitizedMessage: details.message,
      },
    );
  }

  return new OsmUpstreamError(
    'OSM_UPSTREAM_ERROR',
    httpStatus !== undefined
      ? `Overpass upstream response stream failed (HTTP ${httpStatus}). Wait a moment before retrying.`
      : 'Overpass upstream network request failed. Wait a moment before retrying.',
    true,
    {
      category: httpStatus !== undefined ? 'response_stream_error' : 'network_error',
      causeCode: details.code,
      errno: details.errno,
      syscall: details.syscall,
      ...(httpStatus !== undefined ? { httpStatus } : {}),
      sanitizedMessage: details.message,
    },
  );
}

function logOverpassEndpointFailure(
  endpointUrl: string,
  err: unknown,
  fallbackAttempted: boolean,
  attempt: 'primary' | 'fallback',
): void {
  const endpointHost = getEndpointHostname(endpointUrl);
  const upstreamErr =
    err instanceof OsmUpstreamError
      ? err
      : new OsmUpstreamError('OSM_UPSTREAM_ERROR', 'Unexpected Overpass failure', true, {
          category: 'unexpected_error',
          sanitizedMessage: err instanceof Error ? err.message : String(err),
        });

  console.error('[SAMADHAN OSM Overpass Error]', {
    endpointHost,
    attempt,
    errorCategory: upstreamErr.diagnostics.category,
    errorCode: upstreamErr.code,
    causeCode: upstreamErr.diagnostics.causeCode ?? null,
    errno: upstreamErr.diagnostics.errno ?? null,
    syscall: upstreamErr.diagnostics.syscall ?? null,
    httpStatus: upstreamErr.diagnostics.httpStatus ?? null,
    fallbackAttempted,
    detail: upstreamErr.diagnostics.sanitizedMessage ?? sanitizeErrorText(upstreamErr.message),
  });
}

export function radiusToBoundingBox(
  centerLat: number,
  centerLng: number,
  radiusKm: number,
): OsmMapBounds {
  const latDelta = radiusKm / 111.32;
  const cosLat = Math.max(0.1, Math.cos((centerLat * Math.PI) / 180));
  const lngDelta = radiusKm / (111.32 * cosLat);
  return {
    south: Math.max(-90, centerLat - latDelta),
    west: Math.max(-180, centerLng - lngDelta),
    north: Math.min(90, centerLat + latDelta),
    east: Math.min(180, centerLng + lngDelta),
  };
}

function extractHtmlErrorMessage(rawText: string): string | null {
  const strongMatch = rawText.match(/<strong[^>]*>\s*Error\s*<\/strong>\s*:?\s*([^<]+)/i);
  if (strongMatch?.[1]?.trim()) {
    return strongMatch[1].replace(/\s+/g, ' ').trim().slice(0, 220);
  }
  const stripped = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped ? stripped.slice(0, 220) : null;
}

function isCapacityText(text: string): boolean {
  return /\b(at capacity|workers are busy|request queue is full|too busy|rate limit|overloaded|gateway timeout)\b/i.test(
    text,
  );
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Strips whitespace and accidental matching surrounding quotes, then validates HTTP(S) URL format.
 */
export function normalizeAndValidateOverpassUrl(
  raw: string | undefined,
  defaultValue: string,
  envName: string,
): string {
  let cleaned = (raw ?? '').trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned) return defaultValue;
  if (!isValidHttpUrl(cleaned)) {
    throw new Error(
      `Invalid ${envName}: must be a valid http:// or https:// URL without malformed syntax.`,
    );
  }
  return cleaned;
}

function getEndpointHostname(endpointUrl: string): string {
  try {
    return new URL(endpointUrl).hostname || 'unknown-host';
  } catch {
    return 'invalid-url';
  }
}

/**
 * Strictly sanitizes user-supplied keywords before placing them in an Overpass regex filter.
 * Strips all regex metacharacters, quotes, brackets, semicolons, and newlines to prevent Overpass QL injection.
 */
export function sanitizeOverpassKeyword(raw: string): string {
  return raw
    .replace(/[^a-zA-Z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

function quantizeCoord(n: number): string {
  return n.toFixed(3);
}

function formatOsmCategory(tags: Record<string, string>, requestedCategories: string[]): string {
  if (requestedCategories.length === 1) {
    return requestedCategories[0];
  }
  const rawType =
    tags.shop ||
    tags.amenity ||
    tags.healthcare ||
    tags.office ||
    tags.tourism ||
    tags.craft ||
    tags.leisure;

  if (!rawType) return 'Business POI';
  return rawType
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function extractOsmAddress(
  tags: Record<string, string>,
  fallbackContext: { locality?: string; city?: string; state?: string },
): string {
  if (tags['addr:full']?.trim()) {
    return tags['addr:full'].trim();
  }

  const streetPart = [tags['addr:housenumber'], tags['addr:street']]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' ');
  const localityPart = (
    tags['addr:suburb'] ||
    tags['addr:neighbourhood'] ||
    tags['addr:quarter'] ||
    fallbackContext.locality ||
    ''
  ).trim();
  const cityPart = (tags['addr:city'] || tags['addr:town'] || fallbackContext.city || '').trim();
  const statePart = (tags['addr:state'] || fallbackContext.state || '').trim();
  const postcodePart = (tags['addr:postcode'] || '').trim();

  const parts = [streetPart, localityPart, cityPart, statePart, postcodePart].filter(Boolean);
  if (parts.length > 0) {
    return parts.join(', ');
  }
  return 'Address not mapped in OpenStreetMap';
}

function pickCommercialTags(tags: Record<string, string>): Record<string, string> {
  const keys = [
    'amenity',
    'shop',
    'healthcare',
    'office',
    'tourism',
    'craft',
    'leisure',
    'opening_hours',
    'brand',
  ];
  const out: Record<string, string> = {};
  for (const k of keys) {
    if (tags[k]) out[k] = tags[k];
  }
  return out;
}

export class OsmOverpassAdapter implements DiscoverySourceAdapter {
  readonly key = 'openstreetmap';
  readonly name = 'OpenStreetMap (Overpass API)';

  private readonly enabled: boolean;
  private readonly overpassApiUrl: string;
  private readonly overpassFallbackUrl: string;
  private readonly nominatimApiUrl: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxRadiusKm: number;
  private readonly minRequestIntervalMs: number;

  private readonly responseCache = new Map<string, CachedOsmEntry>();
  private readonly geocodeCache = new Map<string, { lat: number; lng: number; expiresAt: number }>();
  private readonly inFlight = new Map<
    string,
    Promise<{ candidates: OsmDiscoveryCandidate[]; queryAreaDescription: string; fallbackUsed: boolean }>
  >();
  private lastUpstreamCallAt = 0;

  constructor(options: OsmOverpassAdapterOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.overpassApiUrl = normalizeAndValidateOverpassUrl(
      options.overpassApiUrl,
      DEFAULT_OVERPASS_URL,
      'OVERPASS_API_URL',
    );
    const validatedFallback = normalizeAndValidateOverpassUrl(
      options.overpassFallbackUrl,
      '',
      'OVERPASS_FALLBACK_URL',
    );
    this.overpassFallbackUrl =
      validatedFallback && validatedFallback !== this.overpassApiUrl ? validatedFallback : '';
    this.nominatimApiUrl = (options.nominatimApiUrl || '').trim();
    this.userAgent = (options.userAgent || DEFAULT_USER_AGENT).trim();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.maxRadiusKm = Math.min(25, Math.max(1, options.maxRadiusKm ?? MAX_RADIUS_KM));
    this.minRequestIntervalMs = options.minRequestIntervalMs ?? 500;
  }

  isConfigured(): boolean {
    return this.enabled && Boolean(this.overpassApiUrl);
  }

  clearCache(): void {
    this.responseCache.clear();
    this.geocodeCache.clear();
  }

  private async resolveGeographicArea(input: OsmDiscoverInput): Promise<{
    filterClause: string;
    description: string;
    cacheGeoKey: string;
    radiusFilter: { centerLat: number; centerLng: number; radiusKm: number } | null;
  } | null> {
    if (input.bounds) {
      const { south, west, north, east } = input.bounds;
      if (
        north <= south ||
        east <= west ||
        north - south > MAX_BOUNDS_SPAN_DEG ||
        east - west > MAX_BOUNDS_SPAN_DEG
      ) {
        throw new Error('OSM_BOUNDS_TOO_LARGE');
      }
      const s = south.toFixed(5);
      const w = west.toFixed(5);
      const n = north.toFixed(5);
      const e = east.toFixed(5);
      return {
        filterClause: `(${s},${w},${n},${e})`,
        description: `map bounds [${quantizeCoord(south)},${quantizeCoord(west)}..${quantizeCoord(north)},${quantizeCoord(east)}]`,
        cacheGeoKey: `bbox:${quantizeCoord(south)},${quantizeCoord(west)},${quantizeCoord(north)},${quantizeCoord(east)}`,
        radiusFilter: null,
      };
    }

    const radiusKm = Math.min(this.maxRadiusKm, Math.max(0.5, input.radiusKm ?? 3));
    const radiusMeters = Math.round(radiusKm * 1000);

    const buildRadiusArea = (lat: number, lng: number, label: string) => {
      const bbox = radiusToBoundingBox(lat, lng, radiusKm);
      return {
        filterClause: `(${bbox.south.toFixed(5)},${bbox.west.toFixed(5)},${bbox.north.toFixed(5)},${bbox.east.toFixed(5)})`,
        description: `${radiusKm} km around ${label}`,
        cacheGeoKey: `radius:${radiusMeters}:${quantizeCoord(lat)},${quantizeCoord(lng)}`,
        radiusFilter: { centerLat: lat, centerLng: lng, radiusKm },
      };
    };

    if (
      typeof input.centerLat === 'number' &&
      Number.isFinite(input.centerLat) &&
      typeof input.centerLng === 'number' &&
      Number.isFinite(input.centerLng)
    ) {
      return buildRadiusArea(
        input.centerLat,
        input.centerLng,
        `(${input.centerLat.toFixed(4)}, ${input.centerLng.toFixed(4)})`,
      );
    }

    const cityName = (input.city || '').trim();
    const preset = cityName
      ? GEOGRAPHY_PRESETS.find((g) => g.city.toLowerCase() === cityName.toLowerCase())
      : undefined;

    if (preset && !input.locality?.trim()) {
      return buildRadiusArea(preset.center.lat, preset.center.lng, preset.city);
    }

    const placeQuery = [input.locality, input.city, input.state, input.country]
      .map((s) => s?.trim())
      .filter(Boolean)
      .join(', ');

    if (placeQuery && this.nominatimApiUrl) {
      const geocoded = await this.geocodePlace(placeQuery);
      if (geocoded) {
        return buildRadiusArea(geocoded.lat, geocoded.lng, placeQuery);
      }
    }

    if (preset) {
      return buildRadiusArea(preset.center.lat, preset.center.lng, preset.city);
    }

    return null;
  }

  private async geocodePlace(placeQuery: string): Promise<{ lat: number; lng: number } | null> {
    const key = placeQuery.toLowerCase();
    const now = Date.now();
    const cached = this.geocodeCache.get(key);
    if (cached && cached.expiresAt > now) {
      return { lat: cached.lat, lng: cached.lng };
    }

    try {
      const url = new URL(this.nominatimApiUrl);
      url.searchParams.set('q', placeQuery);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('limit', '1');
      const res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(8_000),
        headers: {
          'User-Agent': this.userAgent,
          Accept: 'application/json',
        },
      });
      if (!res.ok) return null;
      const items = (await res.json()) as Array<{ lat?: string; lon?: string }>;
      const first = items[0];
      const lat = first?.lat ? Number(first.lat) : NaN;
      const lng = first?.lon ? Number(first.lon) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      this.geocodeCache.set(key, { lat, lng, expiresAt: now + 24 * 60 * 60 * 1000 });
      return { lat, lng };
    } catch {
      return null;
    }
  }

  buildOverpassQuery(
    filterClause: string,
    categories: string[],
    customQuery: string,
    limit: number,
  ): string {
    const sanitizedCustom = sanitizeOverpassKeyword(customQuery);
    const statements: string[] = [];

    if (sanitizedCustom.length >= 2) {
      const pattern = sanitizedCustom.replace(/\s+/g, '.*');
      statements.push(`nw["name"~"${pattern}",i]["shop"]${filterClause};`);
      statements.push(`nw["name"~"${pattern}",i]["amenity"]${filterClause};`);
      statements.push(`nw["name"~"${pattern}",i]["office"]${filterClause};`);
    }

    const selectors: OsmTagSelector[] = [];
    const customCategoryKeywords: string[] = [];

    for (const cat of categories.slice(0, 10)) {
      const mapped = CATEGORY_TO_OSM_SELECTORS[cat];
      if (mapped) {
        selectors.push(...mapped);
      } else {
        const kw = sanitizeOverpassKeyword(cat);
        if (kw.length >= 2) customCategoryKeywords.push(kw);
      }
    }

    for (const kw of customCategoryKeywords.slice(0, 3)) {
      const pattern = kw.replace(/\s+/g, '.*');
      statements.push(`nw["name"~"${pattern}",i]["shop"]${filterClause};`);
      statements.push(`nw["name"~"${pattern}",i]["amenity"]${filterClause};`);
    }

    if (selectors.length === 0 && statements.length === 0) {
      selectors.push(...DEFAULT_COMMERCIAL_SELECTORS);
    }

    // Group selectors by tag key to keep the Overpass union query compact
    const byKey = new Map<string, Set<string>>();
    for (const sel of selectors) {
      const set = byKey.get(sel.key) ?? new Set<string>();
      set.add(sel.valueRegex);
      byKey.set(sel.key, set);
    }

    for (const [key, patterns] of byKey.entries()) {
      const combined = Array.from(patterns)
        .map((p) => (p === '.+' ? '.+' : `(${p})`))
        .join('|');
      if (combined === '.+') {
        statements.push(`nw["${key}"]["name"]${filterClause};`);
      } else {
        statements.push(`nw["${key}"~"${combined}"]["name"]${filterClause};`);
      }
    }

    const safeLimit = Math.min(180, Math.max(1, Math.trunc(limit)));
    return [
      '[out:json][timeout:15][maxsize:10485760];',
      '(',
      ...statements.map((s) => `  ${s}`),
      ');',
      `out center tags ${safeLimit};`,
    ].join('\n');
  }

  private mapElementToCandidate(
    el: OverpassElement,
    input: OsmDiscoverInput,
  ): OsmDiscoveryCandidate | null {
    const tags = el.tags;
    if (!tags) return null;
    const name = (tags.name || tags['name:en'] || '').trim();
    if (!name) return null;

    const rawLat = el.type === 'node' ? el.lat : el.center?.lat;
    const rawLon = el.type === 'node' ? el.lon : el.center?.lon;
    const hasCoords =
      typeof rawLat === 'number' &&
      Number.isFinite(rawLat) &&
      typeof rawLon === 'number' &&
      Number.isFinite(rawLon);

    const osmIdentifier = `${el.type}/${el.id}`;
    const city = (tags['addr:city'] || tags['addr:town'] || input.city || '').trim();
    const state = (tags['addr:state'] || input.state || '').trim();
    const country = (tags['addr:country'] || input.country || 'India').trim();
    const locality = (
      tags['addr:suburb'] ||
      tags['addr:neighbourhood'] ||
      input.locality ||
      ''
    ).trim();

    return {
      osmType: el.type,
      osmId: el.id,
      osmIdentifier,
      name,
      category: formatOsmCategory(tags, input.categories ?? []),
      osmTags: pickCommercialTags(tags),
      address: extractOsmAddress(tags, { locality, city, state }),
      locality,
      city,
      state,
      country,
      postalCode: tags['addr:postcode']?.trim() || null,
      latitude: hasCoords ? rawLat! : null,
      longitude: hasCoords ? rawLon! : null,
      coordinatesVerified: hasCoords,
      phone: (tags.phone || tags['contact:phone'] || '').trim() || null,
      email: (tags.email || tags['contact:email'] || '').trim() || null,
      website: (tags.website || tags['contact:website'] || '').trim() || null,
      sourceReferenceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
      attribution: OSM_ATTRIBUTION,
      license: OSM_LICENSE,
      displayOnly: true,
    };
  }

  private setCache(key: string, entry: CachedOsmEntry): void {
    if (this.responseCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.responseCache.keys().next().value;
      if (oldestKey) this.responseCache.delete(oldestKey);
    }
    this.responseCache.set(key, entry);
  }

  private async fetchFromOverpassEndpoint(
    endpointUrl: string,
    overpassQl: string,
  ): Promise<OverpassResponse> {
    let response: Response;
    try {
      response = await fetch(endpointUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': this.userAgent,
        },
        body: new URLSearchParams({ data: overpassQl }).toString(),
      });
    } catch (err) {
      throw classifyFetchError(err, this.timeoutMs);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();

    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      throw new OsmUpstreamError(
        'OSM_RATE_LIMITED',
        retryAfter
          ? `Overpass API rate limit reached (HTTP 429). Wait ${retryAfter}s before retrying.`
          : 'Overpass API rate limit reached (HTTP 429). Wait briefly before retrying.',
        true,
        { category: 'rate_limited', httpStatus: 429 },
      );
    }

    if (response.status === 504) {
      throw new OsmUpstreamError(
        'OSM_TIMEOUT',
        'Overpass API server timed out (HTTP 504). Try narrowing your radius or zooming in.',
        true,
        { category: 'gateway_timeout', httpStatus: 504 },
      );
    }

    const isPermanentClientError = response.status >= 400 && response.status < 500;
    let rawText = '';
    try {
      rawText = await response.text();
    } catch (err) {
      if (isPermanentClientError) {
        // Preserve non-retryable 4xx classification even if reading its error body fails
        rawText = '';
      } else {
        throw classifyFetchError(err, this.timeoutMs, response.status);
      }
    }

    if (response.status === 502 || response.status === 503) {
      const busyDetail = isCapacityText(rawText)
        ? 'All query workers are busy or the server is at capacity.'
        : 'Upstream Overpass gateway is temporarily unavailable.';
      throw new OsmUpstreamError(
        'OSM_OVERPASS_BUSY',
        `Overpass API is temporarily busy (HTTP ${response.status}). ${busyDetail} Wait a moment before retrying or configure OVERPASS_FALLBACK_URL.`,
        true,
        { category: 'upstream_busy', httpStatus: response.status },
      );
    }

    if (!response.ok) {
      const extracted = contentType.includes('html') ? extractHtmlErrorMessage(rawText) : null;
      const sanitizedExtracted = extracted ? sanitizeErrorText(extracted) : null;
      throw new OsmUpstreamError(
        isPermanentClientError ? 'OSM_CLIENT_ERROR' : 'OSM_UPSTREAM_ERROR',
        sanitizedExtracted
          ? `Overpass API error (HTTP ${response.status}): ${sanitizedExtracted}`
          : `Overpass API error (HTTP ${response.status}).`,
        !isPermanentClientError,
        {
          category: isPermanentClientError ? 'client_error' : 'http_error',
          httpStatus: response.status,
          sanitizedMessage: sanitizedExtracted ?? undefined,
        },
      );
    }

    const looksHtml = contentType.includes('html') || /^\s*</.test(rawText);
    if (looksHtml) {
      const extracted = extractHtmlErrorMessage(rawText);
      const sanitizedExtracted = extracted ? sanitizeErrorText(extracted) : null;
      if (sanitizedExtracted && isCapacityText(sanitizedExtracted)) {
        throw new OsmUpstreamError(
          'OSM_OVERPASS_BUSY',
          `Overpass API is at capacity: ${sanitizedExtracted}. Wait before retrying.`,
          true,
          {
            category: 'upstream_busy',
            httpStatus: response.status,
            sanitizedMessage: sanitizedExtracted,
          },
        );
      }
      if (sanitizedExtracted && /timed out|timeout/i.test(sanitizedExtracted)) {
        throw new OsmUpstreamError(
          'OSM_TIMEOUT',
          `Overpass API timed out: ${sanitizedExtracted}`,
          true,
          {
            category: 'upstream_timeout',
            httpStatus: response.status,
            sanitizedMessage: sanitizedExtracted,
          },
        );
      }
      throw new OsmUpstreamError(
        'OSM_HTML_ERROR',
        sanitizedExtracted
          ? `Overpass API returned an HTML error response instead of JSON: ${sanitizedExtracted}`
          : 'Overpass API returned an unexpected HTML response instead of JSON.',
        true,
        {
          category: 'html_response',
          httpStatus: response.status,
          sanitizedMessage: sanitizedExtracted ?? undefined,
        },
      );
    }

    let payload: OverpassResponse;
    try {
      payload = JSON.parse(rawText) as OverpassResponse;
    } catch {
      throw new OsmUpstreamError(
        'OSM_INVALID_RESPONSE',
        'Overpass API returned a malformed or non-JSON payload.',
        true,
        { category: 'invalid_json', httpStatus: response.status },
      );
    }

    if (payload.remark && /error|timed out|timeout/i.test(payload.remark)) {
      const sanitizedRemark = sanitizeErrorText(payload.remark);
      const code = /timed out|timeout/i.test(sanitizedRemark)
        ? 'OSM_TIMEOUT'
        : isCapacityText(sanitizedRemark)
          ? 'OSM_OVERPASS_BUSY'
          : 'OSM_UPSTREAM_ERROR';
      const category =
        code === 'OSM_TIMEOUT'
          ? 'remark_timeout'
          : code === 'OSM_OVERPASS_BUSY'
            ? 'remark_busy'
            : 'remark_error';
      throw new OsmUpstreamError(code, `Overpass API remark: ${sanitizedRemark}`, true, {
        category,
        httpStatus: response.status,
        sanitizedMessage: sanitizedRemark,
      });
    }

    return payload;
  }

  private async executeOverpassWithOptionalFallback(overpassQl: string): Promise<{
    payload: OverpassResponse;
    fallbackUsed: boolean;
  }> {
    try {
      const payload = await this.fetchFromOverpassEndpoint(this.overpassApiUrl, overpassQl);
      return { payload, fallbackUsed: false };
    } catch (primaryErr) {
      const isRetryable =
        primaryErr instanceof OsmUpstreamError ? primaryErr.retryable : true;
      const shouldAttemptFallback = Boolean(this.overpassFallbackUrl) && isRetryable;
      logOverpassEndpointFailure(this.overpassApiUrl, primaryErr, shouldAttemptFallback, 'primary');

      if (!shouldAttemptFallback) {
        throw primaryErr;
      }

      // At most ONE controlled fallback attempt per request for transient/upstream failures
      try {
        const payload = await this.fetchFromOverpassEndpoint(this.overpassFallbackUrl, overpassQl);
        return { payload, fallbackUsed: true };
      } catch (fallbackErr) {
        logOverpassEndpointFailure(this.overpassFallbackUrl, fallbackErr, true, 'fallback');
        throw fallbackErr;
      }
    }
  }

  private mapErrorToResponse(err: unknown, areaDescription: string): OsmDiscoverResponse {
    if (err instanceof OsmUpstreamError) {
      return {
        ok: false,
        configured: true,
        errorCode: err.code,
        statusMessage: err.message,
        attribution: OSM_ATTRIBUTION,
        license: OSM_LICENSE,
        coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
        cacheHit: false,
        queryAreaDescription: areaDescription,
        candidates: [],
      };
    }
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      configured: true,
      errorCode: isTimeout ? 'OSM_TIMEOUT' : 'OSM_UPSTREAM_ERROR',
      statusMessage: isTimeout
        ? `Overpass API request timed out after ${Math.round(this.timeoutMs / 1000)}s.`
        : 'OpenStreetMap discovery request failed due to an unexpected upstream error.',
      attribution: OSM_ATTRIBUTION,
      license: OSM_LICENSE,
      coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
      cacheHit: false,
      queryAreaDescription: areaDescription,
      candidates: [],
    };
  }

  async discoverLive(input: OsmDiscoverInput): Promise<OsmDiscoverResponse> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        configured: false,
        errorCode: 'OSM_NOT_CONFIGURED',
        statusMessage: 'OpenStreetMap discovery is disabled by server configuration.',
        attribution: OSM_ATTRIBUTION,
        license: OSM_LICENSE,
        coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
        cacheHit: false,
        queryAreaDescription: '',
        candidates: [],
      };
    }

    let area: Awaited<ReturnType<OsmOverpassAdapter['resolveGeographicArea']>>;
    try {
      area = await this.resolveGeographicArea(input);
    } catch (err) {
      if (err instanceof Error && err.message === 'OSM_BOUNDS_TOO_LARGE') {
        return {
          ok: false,
          configured: true,
          errorCode: 'OSM_BOUNDS_TOO_LARGE',
          statusMessage:
            'Map bounds are too wide for a single Overpass query (max 0.35° span). Zoom in closer and retry.',
          attribution: OSM_ATTRIBUTION,
          license: OSM_LICENSE,
          coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
          cacheHit: false,
          queryAreaDescription: '',
          candidates: [],
        };
      }
      throw err;
    }

    if (!area) {
      return {
        ok: false,
        configured: true,
        errorCode: 'OSM_LOCATION_REQUIRED',
        statusMessage:
          'Specify a supported city, GPS coordinates, or map bounds to search OpenStreetMap.',
        attribution: OSM_ATTRIBUTION,
        license: OSM_LICENSE,
        coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
        cacheHit: false,
        queryAreaDescription: '',
        candidates: [],
      };
    }

    const categories = [...(input.categories ?? [])].sort();
    const customQuery = sanitizeOverpassKeyword(input.customQuery || '');
    const limit = Math.min(60, Math.max(1, input.limit ?? 30));
    const localityCtx = (input.locality || '').trim().toLowerCase();
    const cityCtx = (input.city || '').trim().toLowerCase();
    const stateCtx = (input.state || '').trim().toLowerCase();
    const countryCtx = (input.country || 'India').trim().toLowerCase();
    const cacheKey = `${area.cacheGeoKey}|ctx:${countryCtx}/${stateCtx}/${cityCtx}/${localityCtx}|cats:${categories.join(',')}|q:${customQuery}|limit:${limit}`;

    const cached = this.responseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: true,
        configured: true,
        statusMessage: `Loaded ${cached.candidates.length} OpenStreetMap POI(s) for ${cached.queryAreaDescription} (cached preview)`,
        attribution: OSM_ATTRIBUTION,
        license: OSM_LICENSE,
        coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
        cacheHit: true,
        fallbackUsed: false,
        queryAreaDescription: cached.queryAreaDescription,
        candidates: cached.candidates,
      };
    }

    const existingPromise = this.inFlight.get(cacheKey);
    if (existingPromise) {
      try {
        const coalesced = await existingPromise;
        return {
          ok: true,
          configured: true,
          statusMessage: `Fetched ${coalesced.candidates.length} OpenStreetMap POI(s) for ${coalesced.queryAreaDescription}`,
          attribution: OSM_ATTRIBUTION,
          license: OSM_LICENSE,
          coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
          cacheHit: false,
          fallbackUsed: coalesced.fallbackUsed,
          queryAreaDescription: coalesced.queryAreaDescription,
          candidates: coalesced.candidates,
        };
      } catch (err) {
        return this.mapErrorToResponse(err, area.description);
      }
    }

    // For radius searches against a square bounding box, request bounded headroom (<= 180)
    // so dense corner POIs don't crowd out in-radius results before Haversine filtering.
    const queryLimit = area.radiusFilter
      ? Math.min(180, Math.max(limit * 3, limit + 30))
      : limit;

    const overpassQl = this.buildOverpassQuery(
      area.filterClause,
      input.categories ?? [],
      customQuery,
      queryLimit,
    );

    const requestPromise = (async () => {
      const elapsedSinceLast = Date.now() - this.lastUpstreamCallAt;
      if (this.minRequestIntervalMs > 0 && elapsedSinceLast < this.minRequestIntervalMs) {
        await new Promise((r) => setTimeout(r, this.minRequestIntervalMs - elapsedSinceLast));
      }
      this.lastUpstreamCallAt = Date.now();

      const { payload, fallbackUsed } = await this.executeOverpassWithOptionalFallback(overpassQl);

      const seen = new Set<string>();
      const scoredCandidates: Array<{ candidate: OsmDiscoveryCandidate; distKm: number }> = [];
      for (const el of payload.elements ?? []) {
        const mapped = this.mapElementToCandidate(el, input);
        if (!mapped) continue;
        if (seen.has(mapped.osmIdentifier)) continue;

        let distKm = 0;
        if (area.radiusFilter) {
          if (
            !mapped.coordinatesVerified ||
            mapped.latitude == null ||
            mapped.longitude == null
          ) {
            continue;
          }
          distKm = haversineDistanceKm(
            area.radiusFilter.centerLat,
            area.radiusFilter.centerLng,
            mapped.latitude,
            mapped.longitude,
          );
          if (distKm > area.radiusFilter.radiusKm) {
            continue;
          }
        }

        seen.add(mapped.osmIdentifier);
        scoredCandidates.push({ candidate: mapped, distKm });
        if (!area.radiusFilter && scoredCandidates.length >= limit) break;
      }

      if (area.radiusFilter) {
        scoredCandidates.sort((a, b) => a.distKm - b.distKm);
      }
      const candidates = scoredCandidates.slice(0, limit).map((item) => item.candidate);

      this.setCache(cacheKey, {
        expiresAt: Date.now() + this.cacheTtlMs,
        candidates,
        queryAreaDescription: area.description,
      });

      return { candidates, queryAreaDescription: area.description, fallbackUsed };
    })();

    this.inFlight.set(cacheKey, requestPromise);

    try {
      const result = await requestPromise;
      return {
        ok: true,
        configured: true,
        statusMessage: `Fetched ${result.candidates.length} OpenStreetMap POI(s) for ${result.queryAreaDescription}${result.fallbackUsed ? ' (via fallback endpoint)' : ''}`,
        attribution: OSM_ATTRIBUTION,
        license: OSM_LICENSE,
        coverageDisclosure: OSM_COVERAGE_DISCLOSURE,
        cacheHit: false,
        fallbackUsed: result.fallbackUsed,
        queryAreaDescription: result.queryAreaDescription,
        candidates: result.candidates,
      };
    } catch (err) {
      return this.mapErrorToResponse(err, area.description);
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  /**
   * DiscoverySourceAdapter compatibility method (display-only preview; never persisted to CRM).
   */
  async discover(query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    const res = await this.discoverLive({
      organizationId: query.organizationId,
      country: query.country,
      state: query.state,
      city: query.city,
      locality: query.locality,
      categories: query.includeAllCategories ? [] : query.categories,
      centerLat: query.centerLatitude,
      centerLng: query.centerLongitude,
      radiusKm: query.radiusKm,
      limit: query.maxResultsPerCategory ?? 30,
    });

    const candidates: DiscoveredBusinessCandidate[] = res.candidates.map((c) => ({
      name: c.name,
      category: c.category,
      isCustomCategory: false,
      address: c.address,
      locality: c.locality,
      district: query.district || '',
      city: c.city,
      state: c.state,
      country: c.country,
      postalCode: c.postalCode,
      latitude: c.latitude,
      longitude: c.longitude,
      coordinatesVerified: c.coordinatesVerified,
      phone: c.phone,
      email: c.email,
      website: c.website,
      sourceId: 'src_openstreetmap',
      sourceName: this.name,
      sourceReferenceUrl: c.sourceReferenceUrl,
      externalPlaceId: null, // Never mix OSM identifiers into Google externalPlaceId
      discoveryState: 'newly_listed_online',
      confidenceNote: `${OSM_ATTRIBUTION} (${OSM_LICENSE}) — display-only preview; independent verification required`,
    }));

    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: res.configured,
      statusMessage: res.statusMessage,
      candidates,
      attribution: `${OSM_ATTRIBUTION} (${OSM_LICENSE})`,
    };
  }
}
