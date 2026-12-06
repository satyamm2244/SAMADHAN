import type {
  DiscoveredBusinessCandidate,
  DiscoveryAdapterResult,
  DiscoveryQuery,
  DiscoverySourceAdapter,
} from './types.js';

interface GoogleAddressComponent {
  longText?: string;
  shortText?: string;
  types?: string[];
}

interface GooglePlaceResult {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  shortFormattedAddress?: string;
  addressComponents?: GoogleAddressComponent[];
  location?: { latitude?: number; longitude?: number };
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  primaryTypeDisplayName?: { text?: string };
  types?: string[];
  businessStatus?: string;
}

interface GooglePlacesErrorBody {
  error?: {
    code?: number;
    status?: string;
    message?: string;
  };
}

const REQUEST_TIMEOUT_MS = 10_000;
const PLACE_ID_REGEX = /^[A-Za-z0-9_-]{8,180}$/;

/** Maximum coordinate caching duration permitted under Google Maps Platform Service Specific Terms. */
export const GOOGLE_COORDINATE_CACHE_MAX_DAYS = 30;
export const GOOGLE_COORDINATE_CACHE_MAX_MS = GOOGLE_COORDINATE_CACHE_MAX_DAYS * 24 * 60 * 60 * 1000;

export function normalizeSourceToken(value: string | null | undefined): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isGooglePlacesRecord(record: {
  sourceId?: string | null;
  sourceName?: string | null;
}): boolean {
  if (record.sourceId === 'src_google_places') return true;
  if (normalizeSourceToken(record.sourceName).includes('googleplaces')) return true;
  return false;
}

const PLACE_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.shortFormattedAddress',
  'places.addressComponents',
  'places.location',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.primaryTypeDisplayName',
  'places.types',
  'places.businessStatus',
  'nextPageToken',
].join(',');

const PLACE_DETAIL_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'shortFormattedAddress',
  'addressComponents',
  'location',
  'nationalPhoneNumber',
  'internationalPhoneNumber',
  'websiteUri',
  'googleMapsUri',
  'primaryTypeDisplayName',
  'types',
  'businessStatus',
].join(',');

// Maps common SAMADHAN business categories to Google Places (New) Table A primary types for Nearby Search
const CATEGORY_TO_GOOGLE_TYPE: Record<string, string> = {
  'Hospitals & Clinics': 'hospital',
  'Restaurants & Cafes': 'restaurant',
  'Grocery & Kirana Stores': 'grocery_store',
  'Shopping Malls': 'shopping_mall',
  'Retail Shops': 'store',
  'Medical Stores & Pharmacies': 'pharmacy',
  'Electronics Stores': 'electronics_store',
  'Mobile Shops': 'cell_phone_store',
  'Clothing Stores': 'clothing_store',
  'Hotels & Hospitality': 'lodging',
  'Schools & Colleges': 'school',
  'Automobile Dealerships': 'car_dealer',
  'Salons & Wellness': 'beauty_salon',
};

function extractAddressComponent(
  components: GoogleAddressComponent[] | undefined,
  typeKey: string,
): string {
  if (!components) return '';
  const match = components.find((c) => c.types?.includes(typeKey));
  return match?.longText?.trim() || '';
}

/**
 * Integrates with Google Places API (New):
 * - Text Search (`places:searchText`) with pagination (`nextPageToken`) and optional locationBias
 * - Nearby Search (`places:searchNearby`) with strict circular coordinates/radius
 * - Place Details (`places/{placeId}`)
 *
 * Strictly complies with Google Places policies:
 * - Preserves `Powered by Google` attribution and `googleMapsUri`
 * - Never fabricates missing phone numbers, emails, websites, or coordinates
 * - Never auto-classifies online directory results as physically confirmed open
 */
export class GooglePlacesAdapter implements DiscoverySourceAdapter {
  readonly key = 'google_places';
  readonly name = 'Google Places API';

  constructor(private readonly apiKey: string) {}

  isConfigured(): boolean {
    const trimmed = (this.apiKey || '').trim();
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

  private mapPlaceToCandidate(
    place: GooglePlaceResult,
    fallbackCategory: string,
    queryContext: {
      city?: string;
      state?: string;
      country?: string;
      locality?: string | null;
      district?: string | null;
    },
  ): DiscoveredBusinessCandidate | null {
    const name = place.displayName?.text?.trim();
    const address = (place.formattedAddress || place.shortFormattedAddress)?.trim();
    if (!name || !address) return null;

    const lat = place.location?.latitude;
    const lng = place.location?.longitude;
    const hasVerifiedCoords =
      typeof lat === 'number' &&
      Number.isFinite(lat) &&
      typeof lng === 'number' &&
      Number.isFinite(lng);

    const parsedLocality =
      extractAddressComponent(place.addressComponents, 'sublocality_level_1') ||
      extractAddressComponent(place.addressComponents, 'sublocality') ||
      queryContext.locality ||
      '';
    const parsedDistrict =
      extractAddressComponent(place.addressComponents, 'administrative_area_level_2') ||
      queryContext.district ||
      '';
    const parsedCity =
      extractAddressComponent(place.addressComponents, 'locality') ||
      queryContext.city ||
      '';
    const parsedState =
      extractAddressComponent(place.addressComponents, 'administrative_area_level_1') ||
      queryContext.state ||
      '';
    const parsedCountry =
      extractAddressComponent(place.addressComponents, 'country') ||
      queryContext.country ||
      '';
    const postalCode =
      extractAddressComponent(place.addressComponents, 'postal_code') || null;

    const isOperational = place.businessStatus === 'OPERATIONAL';
    const resolvedCategory =
      fallbackCategory === 'businesses'
        ? place.primaryTypeDisplayName?.text?.trim() || 'General Business'
        : fallbackCategory;

    return {
      name,
      category: resolvedCategory,
      isCustomCategory: false,
      address,
      locality: parsedLocality,
      district: parsedDistrict,
      city: parsedCity,
      state: parsedState,
      country: parsedCountry,
      postalCode,
      latitude: hasVerifiedCoords ? lat : null,
      longitude: hasVerifiedCoords ? lng : null,
      coordinatesVerified: hasVerifiedCoords,
      phone:
        place.nationalPhoneNumber?.trim() ||
        place.internationalPhoneNumber?.trim() ||
        null,
      email: null, // Google Places API does not return merchant emails; never fabricate
      website: place.websiteUri?.trim() || null,
      sourceId: 'src_google_places',
      sourceName: this.name,
      sourceReferenceUrl: place.googleMapsUri?.trim() || null,
      externalPlaceId: place.id || null,
      // An online directory listing alone never proves physical opening
      discoveryState: 'newly_listed_online',
      confidenceNote: isOperational
        ? 'Listed as OPERATIONAL online in Google Places API; physical field verification recommended'
        : `Listed online in Google Places API (status: ${place.businessStatus || 'unspecified'}); physical verification required`,
    };
  }

  private async handleErrorResponse(response: Response): Promise<string> {
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      return retryAfter
        ? `Google Places API quota/rate limit reached (HTTP 429). Retry after ${retryAfter}s.`
        : 'Google Places API quota or rate limit reached (HTTP 429). Retry after quota resets.';
    }

    let errorDetail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as GooglePlacesErrorBody;
      if (errJson.error?.status === 'RESOURCE_EXHAUSTED') {
        return 'Google Places API quota exhausted (RESOURCE_EXHAUSTED). Retry after quota resets.';
      }
      if (errJson.error?.message) {
        errorDetail = `${errJson.error.status || response.status}: ${errJson.error.message.slice(0, 140)}`;
      }
    } catch {
      const errText = await response.text().catch(() => '');
      if (errText) errorDetail = `${response.status}: ${errText.slice(0, 140)}`;
    }
    return `Google Places API provider error (${errorDetail})`;
  }

  async discover(query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    if (!this.isConfigured()) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: false,
        statusMessage:
          'Google Places API key is not configured or is invalid. Set GOOGLE_PLACES_API_KEY on the backend to enable live Google Places discovery.',
        candidates: [],
      };
    }

    if (query.mode === 'nearby') {
      return this.discoverNearby(query);
    }

    const locationText = [query.locality, query.city, query.state, query.country]
      .filter(Boolean)
      .join(', ');
    if (!locationText) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: 'Geographical location parameters are required for Google Places discovery.',
        candidates: [],
      };
    }

    // Cap categories per invocation to protect API quota & billing
    const categoriesToSearch =
      query.includeAllCategories || query.categories.length === 0
        ? ['businesses']
        : query.categories.slice(0, 3);

    const maxResultCount = Math.min(20, Math.max(1, query.maxResultsPerCategory ?? 10));
    const candidates: DiscoveredBusinessCandidate[] = [];
    const seenPlaceIds = new Set<string>();
    let lastNextPageToken: string | null = null;

    for (const category of categoriesToSearch) {
      const textQuery = `${category} in ${locationText}`;

      const bodyPayload: Record<string, unknown> = {
        textQuery,
        maxResultCount,
      };
      if (
        typeof query.centerLatitude === 'number' &&
        typeof query.centerLongitude === 'number' &&
        query.radiusKm > 0
      ) {
        bodyPayload.locationBias = {
          circle: {
            center: {
              latitude: query.centerLatitude,
              longitude: query.centerLongitude,
            },
            radius: Math.min(50_000, Math.max(500, query.radiusKm * 1000)),
          },
        };
      }
      if (query.pageToken && categoriesToSearch.length === 1) {
        bodyPayload.pageToken = query.pageToken;
      }

      let response: Response;
      try {
        response = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': this.apiKey.trim(),
            'X-Goog-FieldMask': PLACE_FIELD_MASK,
          },
          body: JSON.stringify(bodyPayload),
        });
      } catch (err) {
        const isTimeout =
          err instanceof Error &&
          (err.name === 'TimeoutError' || err.name === 'AbortError');
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: isTimeout
            ? `Google Places API request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`
            : `Google Places network error: ${err instanceof Error ? err.message : 'Request failed'}`,
          candidates,
          attribution: 'Powered by Google',
        };
      }

      if (!response.ok) {
        const errMessage = await this.handleErrorResponse(response);
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: errMessage,
          candidates,
          attribution: 'Powered by Google',
        };
      }

      let payload: { places?: GooglePlaceResult[]; nextPageToken?: string };
      try {
        payload = (await response.json()) as {
          places?: GooglePlaceResult[];
          nextPageToken?: string;
        };
      } catch {
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: 'Google Places API returned an invalid JSON payload.',
          candidates,
          attribution: 'Powered by Google',
        };
      }

      lastNextPageToken = payload.nextPageToken || null;

      for (const place of payload.places ?? []) {
        if (place.id) {
          if (seenPlaceIds.has(place.id)) continue;
          seenPlaceIds.add(place.id);
        }
        const mapped = this.mapPlaceToCandidate(place, category, query);
        if (mapped) candidates.push(mapped);
      }
    }

    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: true,
      statusMessage: `Fetched ${candidates.length} candidate(s) from Google Places API`,
      candidates,
      nextPageToken: categoriesToSearch.length === 1 ? lastNextPageToken : null,
      attribution: 'Powered by Google',
    };
  }

  async discoverNearby(query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    if (!this.isConfigured()) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: false,
        statusMessage: 'Google Places API key is not configured.',
        candidates: [],
      };
    }

    if (
      typeof query.centerLatitude !== 'number' ||
      !Number.isFinite(query.centerLatitude) ||
      typeof query.centerLongitude !== 'number' ||
      !Number.isFinite(query.centerLongitude)
    ) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: 'Verified center latitude and longitude are required for Nearby Search.',
        candidates: [],
      };
    }

    const radiusMeters = Math.min(50_000, Math.max(200, (query.radiusKm || 5) * 1000));
    const maxResultCount = Math.min(20, Math.max(1, query.maxResultsPerCategory ?? 10));

    const includedTypes = !query.includeAllCategories
      ? query.categories
          .map((c) => CATEGORY_TO_GOOGLE_TYPE[c])
          .filter((t): t is string => Boolean(t))
          .slice(0, 5)
      : [];

    const bodyPayload: Record<string, unknown> = {
      locationRestriction: {
        circle: {
          center: {
            latitude: query.centerLatitude,
            longitude: query.centerLongitude,
          },
          radius: radiusMeters,
        },
      },
      maxResultCount,
    };
    if (includedTypes.length > 0) {
      bodyPayload.includedTypes = includedTypes;
    }

    let response: Response;
    try {
      response = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey.trim(),
          // Nearby Search does not return nextPageToken
          'X-Goog-FieldMask': PLACE_FIELD_MASK.replace(',nextPageToken', ''),
        },
        body: JSON.stringify(bodyPayload),
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: isTimeout
          ? `Google Places Nearby Search timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`
          : `Google Places network error: ${err instanceof Error ? err.message : 'Request failed'}`,
        candidates: [],
        attribution: 'Powered by Google',
      };
    }

    if (!response.ok) {
      const errMessage = await this.handleErrorResponse(response);
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: errMessage,
        candidates: [],
        attribution: 'Powered by Google',
      };
    }

    let payload: { places?: GooglePlaceResult[] };
    try {
      payload = (await response.json()) as { places?: GooglePlaceResult[] };
    } catch {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: 'Google Places Nearby Search returned an invalid JSON payload.',
        candidates: [],
        attribution: 'Powered by Google',
      };
    }

    const candidates: DiscoveredBusinessCandidate[] = [];
    const fallbackCategory =
      query.categories.length === 1 ? query.categories[0] : 'businesses';

    for (const place of payload.places ?? []) {
      const mapped = this.mapPlaceToCandidate(place, fallbackCategory, query);
      if (mapped) candidates.push(mapped);
    }

    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: true,
      statusMessage: `Fetched ${candidates.length} nearby business(es) from Google Places API`,
      candidates,
      attribution: 'Powered by Google',
    };
  }

  async getPlaceDetails(placeId: string): Promise<{
    configured: boolean;
    candidate: DiscoveredBusinessCandidate | null;
    statusMessage: string;
    attribution?: string;
  }> {
    if (!this.isConfigured()) {
      return {
        configured: false,
        candidate: null,
        statusMessage: 'Google Places API key is not configured.',
      };
    }

    const trimmedId = placeId.trim();
    if (!PLACE_ID_REGEX.test(trimmedId)) {
      return {
        configured: true,
        candidate: null,
        statusMessage: 'Invalid Google Place ID format.',
      };
    }

    let response: Response;
    try {
      response = await fetch(`https://places.googleapis.com/v1/places/${trimmedId}`, {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          'X-Goog-Api-Key': this.apiKey.trim(),
          'X-Goog-FieldMask': PLACE_DETAIL_FIELD_MASK,
        },
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        configured: true,
        candidate: null,
        statusMessage: isTimeout
          ? `Google Place Details request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`
          : `Google Places network error: ${err instanceof Error ? err.message : 'Request failed'}`,
      };
    }

    if (!response.ok) {
      const errMessage = await this.handleErrorResponse(response);
      return {
        configured: true,
        candidate: null,
        statusMessage: errMessage,
        attribution: 'Powered by Google',
      };
    }

    const place = (await response.json()) as GooglePlaceResult;
    const candidate = this.mapPlaceToCandidate(place, 'businesses', {});
    return {
      configured: true,
      candidate,
      statusMessage: candidate
        ? 'Retrieved place details from Google Places API'
        : 'Place record lacked required name or address fields',
      attribution: 'Powered by Google',
    };
  }
}
