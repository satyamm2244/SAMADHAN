import type {
  DiscoveredBusinessCandidate,
  DiscoveryAdapterResult,
  DiscoveryQuery,
  DiscoverySourceAdapter,
} from './types.js';

interface GooglePlaceResult {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  nationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  primaryTypeDisplayName?: { text?: string };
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

/**
 * Integrates with Google Places API (New Text Search) when GOOGLE_PLACES_API_KEY is configured.
 * Never fabricates business records, missing contact fields, or physical opening status.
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

    const categoriesToSearch =
      query.includeAllCategories || query.categories.length === 0
        ? ['businesses']
        : query.categories.slice(0, 3);

    const candidates: DiscoveredBusinessCandidate[] = [];
    const seenPlaceIds = new Set<string>();

    for (const category of categoriesToSearch) {
      const textQuery = `${category} in ${locationText}`;

      let response: Response;
      try {
        response = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': this.apiKey.trim(),
            'X-Goog-FieldMask':
              'places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.primaryTypeDisplayName,places.businessStatus',
          },
          body: JSON.stringify({
            textQuery,
            maxResultCount: 10,
          }),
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
        };
      }

      if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: retryAfter
            ? `Google Places API quota/rate limit reached (HTTP 429). Retry after ${retryAfter}s.`
            : 'Google Places API quota or rate limit reached (HTTP 429). Retry after quota resets.',
          candidates,
        };
      }

      if (!response.ok) {
        let errorDetail = `HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as GooglePlacesErrorBody;
          if (errJson.error?.status === 'RESOURCE_EXHAUSTED') {
            return {
              adapterKey: this.key,
              adapterName: this.name,
              configured: true,
              statusMessage:
                'Google Places API quota exhausted (RESOURCE_EXHAUSTED). Retry after quota resets.',
              candidates,
            };
          }
          if (errJson.error?.message) {
            errorDetail = `${errJson.error.status || response.status}: ${errJson.error.message.slice(0, 140)}`;
          }
        } catch {
          const errText = await response.text().catch(() => '');
          if (errText) errorDetail = `${response.status}: ${errText.slice(0, 140)}`;
        }
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: `Google Places API provider error (${errorDetail})`,
          candidates,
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
          statusMessage: 'Google Places API returned an invalid JSON payload.',
          candidates,
        };
      }

      for (const place of payload.places ?? []) {
        const name = place.displayName?.text?.trim();
        const address = place.formattedAddress?.trim();
        if (!name || !address) continue;

        if (place.id) {
          if (seenPlaceIds.has(place.id)) continue;
          seenPlaceIds.add(place.id);
        }

        const lat = place.location?.latitude;
        const lng = place.location?.longitude;
        const hasVerifiedCoords =
          typeof lat === 'number' &&
          Number.isFinite(lat) &&
          typeof lng === 'number' &&
          Number.isFinite(lng);

        const isOperational = place.businessStatus === 'OPERATIONAL';
        candidates.push({
          name,
          category:
            category === 'businesses'
              ? place.primaryTypeDisplayName?.text?.trim() || 'General Business'
              : category,
          isCustomCategory: false,
          address,
          locality: query.locality || '',
          district: query.district || '',
          city: query.city,
          state: query.state,
          country: query.country,
          latitude: hasVerifiedCoords ? lat : null,
          longitude: hasVerifiedCoords ? lng : null,
          coordinatesVerified: hasVerifiedCoords,
          phone: place.nationalPhoneNumber?.trim() || null,
          email: null, // Google Places API does not provide business emails; never fabricate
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
        });
      }
    }

    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: true,
      statusMessage: `Fetched ${candidates.length} candidate(s) from Google Places API`,
      candidates,
    };
  }
}
