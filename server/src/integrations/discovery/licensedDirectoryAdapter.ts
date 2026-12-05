import type {
  DiscoveredBusinessCandidate,
  DiscoveryAdapterResult,
  DiscoveryQuery,
  DiscoverySourceAdapter,
} from './types.js';

/**
 * Adapter for authorized / licensed commercial business directories.
 */
export class LicensedDirectoryAdapter implements DiscoverySourceAdapter {
  readonly key = 'licensed_directory';
  readonly name = 'Licensed Commercial Directory';

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.apiKey);
  }

  async discover(query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    if (!this.isConfigured()) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: false,
        statusMessage:
          'Licensed directory credentials are not configured. Set LICENSED_DIRECTORY_BASE_URL and LICENSED_DIRECTORY_API_KEY.',
        candidates: [],
      };
    }

    const url = new URL('/v1/businesses/search', this.baseUrl);
    url.searchParams.set('country', query.country);
    url.searchParams.set('state', query.state);
    url.searchParams.set('city', query.city);
    if (query.locality) url.searchParams.set('locality', query.locality);
    if (!query.includeAllCategories && query.categories.length > 0) {
      url.searchParams.set('categories', query.categories.join(','));
    }

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: `Licensed directory network/timeout error: ${err instanceof Error ? err.message : 'Request failed'}`,
        candidates: [],
      };
    }

    if (res.status === 429) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: 'Licensed directory API rate limit reached (HTTP 429).',
        candidates: [],
      };
    }

    if (!res.ok) {
      return {
        adapterKey: this.key,
        adapterName: this.name,
        configured: true,
        statusMessage: `Licensed directory responded with HTTP ${res.status}`,
        candidates: [],
      };
    }

    const body = (await res.json()) as {
      items?: Array<{
        id?: string;
        name: string;
        category: string;
        address: string;
        locality?: string;
        district?: string;
        city: string;
        state: string;
        country: string;
        latitude?: number | null;
        longitude?: number | null;
        phone?: string | null;
        email?: string | null;
        website?: string | null;
        referenceUrl?: string | null;
      }>;
    };

    const candidates: DiscoveredBusinessCandidate[] = (body.items ?? []).map((item) => ({
      name: item.name,
      category: item.category,
      isCustomCategory: false,
      address: item.address,
      locality: item.locality || query.locality || '',
      district: item.district || query.district || '',
      city: item.city || query.city,
      state: item.state || query.state,
      country: item.country || query.country,
      latitude: typeof item.latitude === 'number' ? item.latitude : null,
      longitude: typeof item.longitude === 'number' ? item.longitude : null,
      coordinatesVerified:
        typeof item.latitude === 'number' && typeof item.longitude === 'number',
      phone: item.phone || null,
      email: item.email || null,
      website: item.website || null,
      sourceId: 'src_licensed_dir',
      sourceName: this.name,
      sourceReferenceUrl: item.referenceUrl || null,
      externalPlaceId: item.id || null,
      discoveryState: 'newly_listed_online',
      confidenceNote: 'Indexed via authorized commercial directory partner feed',
    }));

    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: true,
      statusMessage: `Retrieved ${candidates.length} record(s) from licensed directory`,
      candidates,
    };
  }
}
