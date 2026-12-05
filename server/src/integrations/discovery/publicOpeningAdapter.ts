import type {
  DiscoveryAdapterResult,
  DiscoveryQuery,
  DiscoverySourceAdapter,
} from './types.js';

/**
 * Placeholder adapter for authorized public opening announcement feeds (e.g. municipal permits, press RSS).
 * Strictly honors source terms of service and never scrapes blocked sites.
 */
export class PublicOpeningAdapter implements DiscoverySourceAdapter {
  readonly key = 'public_announcement';
  readonly name = 'Public Opening Announcements Feed';

  isConfigured(): boolean {
    return false;
  }

  async discover(_query: DiscoveryQuery): Promise<DiscoveryAdapterResult> {
    return {
      adapterKey: this.key,
      adapterName: this.name,
      configured: false,
      statusMessage:
        'Public opening announcements feed requires a configured municipal/partner RSS or webhook feed.',
      candidates: [],
    };
  }
}
