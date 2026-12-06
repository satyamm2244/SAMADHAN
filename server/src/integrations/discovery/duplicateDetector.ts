import type { Business } from '@samadhan/shared';

export function normalizeBusinessText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(rd)\b/g, 'road')
    .replace(/\b(st)\b/g, 'street')
    .replace(/\b(ft)\b/g, 'feet')
    .replace(/\b(ave)\b/g, 'avenue')
    .replace(/\b(blk)\b/g, 'block')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractUnitTokens(address: string): string[] {
  const matches = address.toLowerCase().match(/(?:unit|suite|shop|floor|stall|plot)\s*[#-]?\s*[a-z0-9-]+/g);
  return matches ? matches.map((m) => m.replace(/\s+/g, ' ').trim()) : [];
}

export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export interface DuplicateCandidateInput {
  organizationId: string;
  name: string;
  address: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  externalPlaceId?: string | null;
}

export interface DuplicateMatchResult {
  isDuplicate: boolean;
  reason?: string;
  existingBusiness?: Business;
}

/**
 * Checks whether a newly discovered or submitted business matches an existing record
 * within the same organization using normalized name, city, address, and proximity.
 * Preserves separate suite/unit/shop locations at the same mall coordinates.
 */
export function detectDuplicateBusiness(
  candidate: DuplicateCandidateInput,
  existingBusinesses: Business[],
): DuplicateMatchResult {
  const normName = normalizeBusinessText(candidate.name);
  const normAddress = normalizeBusinessText(candidate.address);
  const normCity = normalizeBusinessText(candidate.city);
  const candidateUnits = extractUnitTokens(candidate.address);

  for (const existing of existingBusinesses) {
    if (existing.organizationId !== candidate.organizationId) continue;

    if (
      candidate.externalPlaceId &&
      existing.externalPlaceId &&
      candidate.externalPlaceId.trim() === existing.externalPlaceId.trim()
    ) {
      return {
        isDuplicate: true,
        reason: 'Matching Google Place ID already linked to an existing business record',
        existingBusiness: existing,
      };
    }

    const existingName = normalizeBusinessText(existing.name);
    const existingAddress = normalizeBusinessText(existing.address);
    const existingCity = normalizeBusinessText(existing.city);

    if (
      normName &&
      normAddress &&
      normCity &&
      existingName === normName &&
      existingCity === normCity &&
      existingAddress === normAddress
    ) {
      return {
        isDuplicate: true,
        reason: 'Exact normalized name, city, and address match',
        existingBusiness: existing,
      };
    }

    if (
      normName &&
      existingName === normName &&
      candidate.latitude != null &&
      candidate.longitude != null &&
      existing.latitude != null &&
      existing.longitude != null
    ) {
      const existingUnits = extractUnitTokens(existing.address);
      if (
        candidateUnits.length > 0 &&
        existingUnits.length > 0 &&
        candidateUnits.join(',') !== existingUnits.join(',')
      ) {
        // Different unit/suite/shop numbers inside the same complex are distinct branches
        continue;
      }

      const distanceKm = haversineDistanceKm(
        candidate.latitude,
        candidate.longitude,
        existing.latitude,
        existing.longitude,
      );
      if (distanceKm <= 0.12) {
        return {
          isDuplicate: true,
          reason: `Same normalized name within ${Math.round(distanceKm * 1000)}m radius`,
          existingBusiness: existing,
        };
      }
    }
  }

  return { isDuplicate: false };
}
