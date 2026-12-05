import type { DiscoveryState } from '@samadhan/shared';

export interface DiscoveryQuery {
  organizationId: string;
  country: string;
  state: string;
  city: string;
  district?: string | null;
  locality?: string | null;
  radiusKm: number;
  categories: string[];
  includeAllCategories: boolean;
}

export interface DiscoveredBusinessCandidate {
  name: string;
  category: string;
  isCustomCategory: boolean;
  address: string;
  locality: string;
  district: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  sourceId: string;
  sourceName: string;
  sourceReferenceUrl?: string | null;
  externalPlaceId?: string | null;
  discoveryState: DiscoveryState;
  confidenceNote: string;
}

export interface DiscoveryAdapterResult {
  adapterKey: string;
  adapterName: string;
  configured: boolean;
  statusMessage: string;
  candidates: DiscoveredBusinessCandidate[];
}

export interface DiscoverySourceAdapter {
  readonly key: string;
  readonly name: string;
  isConfigured(): boolean;
  discover(query: DiscoveryQuery): Promise<DiscoveryAdapterResult>;
}
