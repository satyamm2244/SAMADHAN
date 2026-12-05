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

/**
 * Integrates with Google Places API (New Text Search) when GOOGLE_PLACES_API_KEY is configured.
 * Never fabricates results when unconfigured.
 */
export class GooglePlacesAdapter implements DiscoverySourceAdapter {
  readonly key = 'google_places';
  readonly name = 'Google Places API';

  constructor(private readonly apiKey: string) {}

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async discover(query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    if (!this.isConfigured()) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: false,
        statusMessage:
          'Google Places API key is not configured. Add GOOGLE_PLACES_API_KEY to enable live Google Places discovery.',
        candidates: [],
      };
    }

    const categoriesToSearch =
      query.includeAllCategories || query.categories.length === 0
        ? ['businesses']
        : query.categories.slice(0, 3);

    const candidates: DiscoveredBusinessCandidate[] = [];

    for (const category of categoriesToSearch) {
      const locationText = [query.locality, query.city, query.state, query.country]
        .filter(Boolean)
        .join(', ');
      const textQuery = `${category} in ${locationText}`;

      const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': this.apiKey,
          'X-Goog-FieldMask':
            'places.id,places.displayName,places.formattedAddress,places.location,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.primaryTypeDisplayName,places.businessStatus',
        },
        body: JSON.stringify({
          textQuery,
          maxResultCount: 10,
        }),
      });

      if (!response.ok) {
        const errText = await response.text();
        return {
          adapterKey: this.key,
          adapterName: this.name,
          configured: true,
          statusMessage: `Google Places API error (${response.status}): ${errText.slice(0, 160)}`,
          candidates,
        };
      }

      const payload = (await response.json()) as { places?: GooglePlaceResult[] };
      for (const place of payload.places ?? []) {
        const name = place.displayName?.text?.trim();
        const address = place.formattedAddress?.trim();
        if (!name || !address) continue;

        const isOperational = place.businessStatus === 'OPERATIONAL';
        candidates.push({
          name,
          category: category === 'businesses' ? place.primaryTypeDisplayName?.text || 'General Business' : category,
          isCustomCategory: false,
          address,
          locality: query.locality || '',
          district: query.district || '',
          city: query.city,
          state: query.state,
          country: query.country,
          latitude: typeof place.location?.latitude === 'number' ? place.location.latitude : null,
          longitude: typeof place.location?.longitude === 'number' ? place.location.longitude : null,
          coordinatesVerified:
            typeof place.location?.latitude === 'number' &&
            typeof place.location?.longitude === 'number',
          phone: place.nationalPhoneNumber || null,
          email: null,
          website: place.websiteUri || null,
          sourceId: 'src_google_places',
          sourceName: this.name,
          sourceReferenceUrl: place.googleMapsUri || null,
          externalPlaceId: place.id || null,
          discoveryState: isOperational ? 'confirmed_physically_open' : 'newly_listed_online',
          confidenceNote: isOperational
            ? 'Listed as OPERATIONAL in Google Places API'
            : 'Listed online in Google Places API; physical verification recommended',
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
