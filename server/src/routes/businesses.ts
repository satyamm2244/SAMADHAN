import { Router } from 'express';
import { z } from 'zod';
import { createBusinessSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import { GooglePlacesAdapter } from '../integrations/discovery/googlePlacesAdapter.js';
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
  saveToRegistry: z.boolean().default(true),
});

function parseCsvParam(val: unknown): string[] | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createBusinessesRouter(repo: SamadhanRepository, config?: AppConfig) {
  const router = Router();
  const googlePlaces = new GooglePlacesAdapter(config?.googlePlacesApiKey || '');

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

        let savedCount = 0;
        let duplicatesPrevented = 0;
        const savedBusinesses = [];

        if (body.saveToRegistry) {
          for (const candidate of result.candidates) {
            const saved = await repo.createBusiness(
              req.user!.organizationId,
              {
                name: candidate.name,
                category: candidate.category,
                isCustomCategory: candidate.isCustomCategory,
                address: candidate.address,
                locality: candidate.locality,
                district: candidate.district,
                city: candidate.city || body.city || 'Unknown',
                state: candidate.state || body.state || 'Unknown',
                country: candidate.country || body.country || 'Unknown',
                postalCode: candidate.postalCode,
                latitude: candidate.latitude,
                longitude: candidate.longitude,
                coordinatesVerified: candidate.coordinatesVerified,
                phone: candidate.phone,
                email: candidate.email,
                website: candidate.website,
                discoveryState: candidate.discoveryState,
                sourceKey: 'google_places',
                sourceId: candidate.sourceId,
                sourceName: candidate.sourceName,
                sourceReferenceUrl: candidate.sourceReferenceUrl,
                externalPlaceId: candidate.externalPlaceId,
                isSampleData: false,
              },
              req.user!,
            );
            if (saved.duplicatePrevented) {
              duplicatesPrevented += 1;
            } else {
              savedCount += 1;
            }
            savedBusinesses.push(saved.business);
          }
        }

        res.json({
          configured: true,
          statusMessage: result.statusMessage,
          attribution: result.attribution || 'Powered by Google',
          candidates: result.candidates,
          savedBusinesses,
          savedCount,
          duplicatesPrevented,
          nextPageToken: result.nextPageToken || null,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/discover/google-places/:placeId', async (req, res, next) => {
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
      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/export/csv',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const items = await repo.searchBusinesses(req.user!.organizationId, {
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
        const result = await repo.createBusiness(req.user!.organizationId, req.body, req.user!);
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
