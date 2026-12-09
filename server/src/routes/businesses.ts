import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { createBusinessSchema, osmDiscoverSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import { detectDuplicateBusiness } from '../integrations/discovery/duplicateDetector.js';
import {
  GooglePlacesAdapter,
  isGooglePlacesRecord,
} from '../integrations/discovery/googlePlacesAdapter.js';
import { OsmOverpassAdapter } from '../integrations/discovery/osmOverpassAdapter.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

const googlePlacesDiscoverSchema = z.object({
  mode: z.enum(['text', 'nearby']).default('text'),
  country: z.string().trim().max(120).default('India'),
  state: z.string().trim().max(120).default(''),
  city: z.string().trim().max(120).default(''),
  locality: z.string().trim().max(120).optional().nullable(),
  categories: z.array(z.string().trim().min(1).max(100)).default([]),
  includeAllCategories: z.boolean().default(false),
  centerLat: z.number().min(-90).max(90).optional().nullable(),
  centerLng: z.number().min(-180).max(180).optional().nullable(),
  radiusKm: z.number().min(0.5).max(50).default(5),
  pageToken: z.string().trim().max(1024).optional().nullable(),
  maxResultsPerCategory: z.number().int().min(1).max(20).default(10),
  saveToRegistry: z.boolean().default(false),
});

function parseCsvParam(val: unknown): string[] | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createBusinessesRouter(
  repo: SamadhanRepository,
  config?: AppConfig,
  osmDiscoveryLimiter?: RequestHandler,
) {
  const router = Router();
  const googlePlaces = new GooglePlacesAdapter(
    config?.enableGooglePlaces ? config.googlePlacesApiKey || '' : '',
  );
  const osmOverpass = new OsmOverpassAdapter({
    enabled: config?.enableOsmDiscovery ?? true,
    overpassApiUrl: config?.overpassApiUrl,
    overpassFallbackUrl: config?.overpassFallbackUrl,
    nominatimApiUrl: config?.nominatimApiUrl,
    userAgent: config?.osmUserAgent,
    cacheTtlMs: config?.osmCacheTtlMs,
    maxRadiusKm: config?.osmMaxRadiusKm,
    minRequestIntervalMs: config?.nodeEnv === 'test' ? 0 : 500,
  });
  const osmLimiter: RequestHandler = osmDiscoveryLimiter ?? ((_req, _res, next) => next());

  router.get('/categories', async (req: AuthenticatedRequest, res, next) => {
    try {
      const categories = await repo.listCategories(req.user!.organizationId);
      res.json({ categories });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/categories',
    validateBody(z.object({ name: z.string().trim().min(2).max(100) })),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const category = await repo.addCustomCategory(req.user!.organizationId, req.body.name);
        res.status(201).json({ category });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/sources', async (_req, res, next) => {
    try {
      res.json({ sources: await repo.listSources() });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/discover/osm',
    osmLimiter,
    validateBody(osmDiscoverSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const orgId = req.user!.organizationId;
        const body = req.body as z.infer<typeof osmDiscoverSchema>;

        const result = await osmOverpass.discoverLive({
          organizationId: orgId,
          country: body.country,
          state: body.state,
          city: body.city,
          locality: body.locality,
          categories: body.categories,
          customQuery: body.customQuery,
          centerLat: body.centerLat,
          centerLng: body.centerLng,
          radiusKm: body.radiusKm,
          bounds: body.bounds,
          limit: body.limit,
        });

        if (!result.configured) {
          res.status(422).json({
            error: result.statusMessage,
            code: 'OSM_NOT_CONFIGURED',
            configured: false,
          });
          return;
        }

        if (!result.ok) {
          const statusCode =
            result.errorCode === 'OSM_RATE_LIMITED'
              ? 429
              : result.errorCode === 'OSM_OVERPASS_BUSY' ||
                  result.errorCode === 'OSM_MEMORY_EXCEEDED'
                ? 503
                : result.errorCode === 'OSM_TIMEOUT'
                  ? 504
                  : result.errorCode === 'OSM_BOUNDS_TOO_LARGE' ||
                      result.errorCode === 'OSM_LOCATION_REQUIRED' ||
                      result.errorCode === 'OSM_CLIENT_ERROR'
                    ? 400
                    : 502;
          res.status(statusCode).json({
            error: result.statusMessage,
            code: result.errorCode || 'OSM_UPSTREAM_ERROR',
            configured: true,
            attribution: result.attribution,
            license: result.license,
            coverageDisclosure: result.coverageDisclosure,
          });
          return;
        }

        // Transient candidate-to-CRM matching for duplicate warnings only; never persists OSM data
        const existingBusinesses = await repo.searchBusinesses(orgId, {});
        let duplicatesFound = 0;

        const enrichedCandidates = result.candidates.map((candidate) => {
          const crmDup = detectDuplicateBusiness(
            {
              organizationId: orgId,
              name: candidate.name,
              address: candidate.address,
              city: candidate.city || body.city || '',
              latitude: candidate.latitude,
              longitude: candidate.longitude,
              externalPlaceId: null,
            },
            existingBusinesses,
          );

          if (crmDup.isDuplicate) {
            duplicatesFound += 1;
          }

          return {
            ...candidate,
            displayOnly: true as const,
            alreadyInCrm: crmDup.isDuplicate,
            existingBusinessId: crmDup.existingBusiness?.id ?? null,
            duplicateReason: crmDup.reason ?? null,
          };
        });

        res.json({
          configured: true,
          persistedToCrm: false,
          retentionPolicy:
            'Display-only ODbL preview. OpenStreetMap names, addresses, contacts, coordinates, and OSM identifiers are never saved into the CRM database. Independently verify details before creating a CRM record.',
          statusMessage: result.statusMessage,
          attribution: result.attribution,
          license: result.license,
          coverageDisclosure: result.coverageDisclosure,
          cacheHit: result.cacheHit,
          fallbackUsed: Boolean(result.fallbackUsed),
          partialResults: Boolean(result.partialResults),
          incompleteCoverage: Boolean(result.incompleteCoverage),
          tilesExpected: result.tilesExpected ?? null,
          tilesAttempted: result.tilesAttempted ?? null,
          tilesSucceeded: result.tilesSucceeded ?? null,
          tilesSkipped: result.tilesSkipped ?? null,
          queryAreaDescription: result.queryAreaDescription,
          duplicatesFound,
          candidates: enrichedCandidates,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/discover/google-places',
    validateBody(googlePlacesDiscoverSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = req.body as z.infer<typeof googlePlacesDiscoverSchema>;
        const result = await googlePlaces.discover({
          organizationId: req.user!.organizationId,
          country: body.country,
          state: body.state,
          city: body.city,
          locality: body.locality,
          radiusKm: body.radiusKm,
          categories: body.categories,
          includeAllCategories: body.includeAllCategories,
          mode: body.mode,
          centerLatitude: body.centerLat,
          centerLongitude: body.centerLng,
          pageToken: body.pageToken,
          maxResultsPerCategory: body.maxResultsPerCategory,
        });

        if (!result.configured) {
          res.status(422).json({
            error: result.statusMessage,
            code: 'GOOGLE_PLACES_NOT_CONFIGURED',
            configured: false,
          });
          return;
        }

        const orgId = req.user!.organizationId;
        const existingBusinesses = await repo.searchBusinesses(orgId, {});

        let duplicatesPrevented = 0;
        let placeIdsRetained = 0;
        const enrichedCandidates = [];

        for (const candidate of result.candidates) {
          let alreadyTrackedPlace = false;
          if (candidate.externalPlaceId) {
            const refRes = await repo.upsertGooglePlaceReference(orgId, {
              placeId: candidate.externalPlaceId,
              latitude: candidate.latitude,
              longitude: candidate.longitude,
            });
            placeIdsRetained += 1;
            alreadyTrackedPlace = refRes.alreadyExisted;
          }

          const crmDup = detectDuplicateBusiness(
            {
              organizationId: orgId,
              name: candidate.name,
              address: candidate.address,
              city: candidate.city || body.city || '',
              latitude: candidate.latitude,
              longitude: candidate.longitude,
              externalPlaceId: candidate.externalPlaceId,
            },
            existingBusinesses,
          );

          const isDuplicate = Boolean(crmDup.isDuplicate || alreadyTrackedPlace);
          if (isDuplicate) {
            duplicatesPrevented += 1;
          }

          enrichedCandidates.push({
            ...candidate,
            alreadyInCrm: crmDup.isDuplicate,
            existingBusinessId: crmDup.existingBusiness?.id ?? null,
            duplicateReason:
              crmDup.reason || (alreadyTrackedPlace ? 'Place ID previously referenced' : null),
          });
        }

        // Policy compliance: restricted Google Places content (name, address, phone, website)
        // is returned ephemerally for live display and never permanently copied into the CRM database.
        res.json({
          configured: true,
          statusMessage: result.statusMessage,
          attribution: result.attribution || 'Powered by Google',
          persistedToCrm: false,
          retentionPolicy:
            'Display-only preview. Only permitted Google Place IDs and <=30-day coordinates are retained; restricted Google Places details are never permanently saved to CRM.',
          candidates: enrichedCandidates,
          savedBusinesses: [],
          savedCount: 0,
          placeIdsRetained,
          duplicatesPrevented,
          nextPageToken: result.nextPageToken || null,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/discover/google-places/references', async (req: AuthenticatedRequest, res, next) => {
    try {
      const references = await repo.listGooglePlaceReferences(req.user!.organizationId);
      res.json({
        references,
        retentionPolicy:
          'Place IDs may be retained indefinitely; cached coordinates automatically expire within 30 calendar days.',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/discover/google-places/:placeId', async (req: AuthenticatedRequest, res, next) => {
    try {
      const detail = await googlePlaces.getPlaceDetails(String(req.params.placeId));
      if (!detail.configured) {
        res.status(422).json({
          error: detail.statusMessage,
          code: 'GOOGLE_PLACES_NOT_CONFIGURED',
          configured: false,
        });
        return;
      }
      if (!detail.candidate) {
        res.status(404).json({ error: detail.statusMessage });
        return;
      }
      if (detail.candidate.externalPlaceId) {
        await repo.upsertGooglePlaceReference(req.user!.organizationId, {
          placeId: detail.candidate.externalPlaceId,
          latitude: detail.candidate.latitude,
          longitude: detail.candidate.longitude,
        });
      }
      res.json({
        ...detail,
        persistedToCrm: false,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/export/csv',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const allItems = await repo.searchBusinesses(req.user!.organizationId, {
          query: typeof req.query.q === 'string' ? req.query.q : undefined,
          countries: parseCsvParam(req.query.countries),
          states: parseCsvParam(req.query.states),
          cities: parseCsvParam(req.query.cities),
          districts: parseCsvParam(req.query.districts),
          localities: parseCsvParam(req.query.localities),
          categories: parseCsvParam(req.query.categories),
          onlyNew: req.query.onlyNew === 'true',
          onlyExisting: req.query.onlyExisting === 'true',
          hasEmail: req.query.hasEmail === 'true',
          notContacted: req.query.notContacted === 'true',
        });

        // Policy compliance: never export restricted Google Places content in CSV downloads
        const sources = await repo.listSources();
        const googlePlacesSourceIds = new Set(
          sources.filter((s) => s.key === 'google_places').map((s) => s.id),
        );
        const items = allItems.filter(
          (b) => !isGooglePlacesRecord(b) && !googlePlacesSourceIds.has(b.sourceId),
        );

        const escapeCsv = (val: string | number | boolean | null | undefined) => {
          let str = val == null ? '' : String(val);
          if (/^[=+\-@\t\r]/.test(str)) {
            str = `'${str}`;
          }
          return `"${str.replace(/"/g, '""')}"`;
        };

        const header = [
          'Name',
          'Category',
          'Address',
          'Locality',
          'City',
          'State',
          'Country',
          'Phone',
          'Email',
          'Website',
          'DiscoveryState',
          'Source',
          'LeadStatus',
        ].join(',');

        const rows = items.map((b) =>
          [
            b.name,
            b.category,
            b.address,
            b.locality,
            b.city,
            b.state,
            b.country,
            b.phone,
            b.email,
            b.website,
            b.discoveryState,
            b.sourceName,
            b.leadStatus,
          ]
            .map(escapeCsv)
            .join(','),
        );

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="samadhan-businesses.csv"');
        res.send([header, ...rows].join('\n'));
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const page = Math.max(1, Number(req.query.page || 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));

      const latRaw = req.query.lat ? Number(req.query.lat) : undefined;
      const lngRaw = req.query.lng ? Number(req.query.lng) : undefined;
      const radiusRaw = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;

      const results = await repo.searchBusinesses(req.user!.organizationId, {
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        countries: parseCsvParam(req.query.countries),
        states: parseCsvParam(req.query.states),
        cities: parseCsvParam(req.query.cities),
        districts: parseCsvParam(req.query.districts),
        localities: parseCsvParam(req.query.localities),
        categories: parseCsvParam(req.query.categories),
        onlyNew: req.query.onlyNew === 'true',
        onlyExisting: req.query.onlyExisting === 'true',
        hasEmail: req.query.hasEmail === 'true',
        notContacted: req.query.notContacted === 'true',
        centerLat: Number.isFinite(latRaw) ? latRaw : undefined,
        centerLng: Number.isFinite(lngRaw) ? lngRaw : undefined,
        radiusKm: Number.isFinite(radiusRaw) ? radiusRaw : undefined,
      });

      const total = results.length;
      const start = (page - 1) * pageSize;
      const items = results.slice(start, start + pageSize);

      res.json({
        items,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
        coverageDisclosure:
          'Results reflect indexed businesses from configured data sources and organization submissions. SAMADHAN does not claim exhaustive coverage of all businesses in existence.',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const detail = await repo.getBusinessDetail(req.user!.organizationId, String(req.params.id));
      if (!detail) {
        res.status(404).json({ error: 'Business not found in your organization.' });
        return;
      }
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    validateBody(createBusinessSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await repo.createBusiness(
          req.user!.organizationId,
          {
            ...req.body,
            sourceKey: req.body.sourceKey || 'manual_entry',
            sourceReferenceUrl: req.body.sourceReferenceUrl || null,
            externalPlaceId: req.body.externalPlaceId || null,
          },
          req.user!,
        );
        if (req.body.externalPlaceId) {
          await repo.upsertGooglePlaceReference(req.user!.organizationId, {
            placeId: String(req.body.externalPlaceId),
            linkedBusinessId: result.business.id,
          });
        }
        if (result.duplicatePrevented) {
          res.status(200).json({
            business: result.business,
            duplicatePrevented: true,
            message: `Duplicate prevented: ${result.duplicateReason}`,
          });
          return;
        }
        res.status(201).json({
          business: result.business,
          duplicatePrevented: false,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
