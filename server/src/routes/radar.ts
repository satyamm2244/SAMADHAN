import { Router } from 'express';
import { z } from 'zod';
import { createMonitoredAreaSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanRepository } from '../db/repository.js';
import { GooglePlacesAdapter } from '../integrations/discovery/googlePlacesAdapter.js';
import { LicensedDirectoryAdapter } from '../integrations/discovery/licensedDirectoryAdapter.js';
import { OsmOverpassAdapter } from '../integrations/discovery/osmOverpassAdapter.js';
import { PublicOpeningAdapter } from '../integrations/discovery/publicOpeningAdapter.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function createRadarRouter(repo: SamadhanRepository, config: AppConfig) {
  const router = Router();

  const adapters = [
    new OsmOverpassAdapter({
      enabled: config.enableOsmDiscovery ?? true,
      overpassApiUrl: config.overpassApiUrl,
      overpassFallbackUrl: config.overpassFallbackUrl,
      nominatimApiUrl: config.nominatimApiUrl,
      userAgent: config.osmUserAgent,
      cacheTtlMs: config.osmCacheTtlMs,
      maxRadiusKm: config.osmMaxRadiusKm,
      minRequestIntervalMs: config.nodeEnv === 'test' ? 0 : 500,
    }),
    new GooglePlacesAdapter(config.enableGooglePlaces ? config.googlePlacesApiKey : ''),
    new LicensedDirectoryAdapter(config.licensedDirectoryBaseUrl, config.licensedDirectoryApiKey),
    new PublicOpeningAdapter(),
  ];

  router.get('/areas', async (req: AuthenticatedRequest, res, next) => {
    try {
      res.json({
        areas: await repo.listMonitoredAreas(req.user!.organizationId),
        adapterStatuses: adapters.map((a) => ({
          key: a.key,
          name: a.name,
          configured: a.isConfigured(),
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/areas',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(createMonitoredAreaSchema),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const area = await repo.createMonitoredArea(
          req.user!.organizationId,
          req.body,
          req.user!,
        );
        res.status(201).json({ area });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/areas/:id',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(z.object({ isActive: z.boolean() })),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const updated = await repo.toggleMonitoredArea(
          req.user!.organizationId,
          String(req.params.id),
          req.body.isActive,
        );
        if (!updated) {
          res.status(404).json({ error: 'Monitored area not found.' });
          return;
        }
        res.json({ area: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/areas/:id/run',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const user = req.user!;
        const areas = await repo.listMonitoredAreas(user.organizationId);
        const area = areas.find((a) => a.id === req.params.id);
        if (!area) {
          res.status(404).json({ error: 'Monitored area not found.' });
          return;
        }

        const query = {
          organizationId: user.organizationId,
          country: area.country,
          state: area.state,
          city: area.city,
          district: area.district,
          locality: area.locality,
          radiusKm: area.radiusKm,
          categories: area.categories,
          includeAllCategories: area.includeAllCategories,
          centerLatitude: area.centerLatitude,
          centerLongitude: area.centerLongitude,
        };

        const adapterReports = [];
        const discoveryEventsRecorded = [];

        for (const adapter of adapters) {
          if (adapter.key === 'openstreetmap') {
            adapterReports.push({
              adapterKey: adapter.key,
              adapterName: adapter.name,
              configured: adapter.isConfigured(),
              statusMessage:
                'OpenStreetMap (Overpass API) is reserved for on-demand display-only previews in Business Discovery to comply with ODbL and public Overpass usage policies (never bulk-persisted into CRM).',
              candidateCount: 0,
            });
            continue;
          }

          const result = await adapter.discover(query);

          if (adapter.key === 'google_places') {
            let placeIdsRetained = 0;
            for (const candidate of result.candidates) {
              if (candidate.externalPlaceId) {
                await repo.upsertGooglePlaceReference(user.organizationId, {
                  placeId: candidate.externalPlaceId,
                  latitude: candidate.latitude,
                  longitude: candidate.longitude,
                });
                placeIdsRetained += 1;
              }
            }
            adapterReports.push({
              adapterKey: result.adapterKey,
              adapterName: result.adapterName,
              configured: result.configured,
              statusMessage: result.configured
                ? `Detected ${result.candidates.length} live candidate(s) and retained ${placeIdsRetained} Place ID reference(s) (<=30d coordinates only; restricted Google content not stored in CRM). Configure a Licensed Commercial Directory for persistent automated radar indexing.`
                : result.statusMessage,
              candidateCount: result.candidates.length,
            });
            continue;
          }

          adapterReports.push({
            adapterKey: result.adapterKey,
            adapterName: result.adapterName,
            configured: result.configured,
            statusMessage: result.statusMessage,
            candidateCount: result.candidates.length,
          });

          for (const candidate of result.candidates) {
            const saved = await repo.createBusiness(
              user.organizationId,
              {
                name: candidate.name,
                category: candidate.category,
                isCustomCategory: candidate.isCustomCategory,
                address: candidate.address,
                locality: candidate.locality,
                district: candidate.district,
                city: candidate.city,
                state: candidate.state,
                country: candidate.country,
                postalCode: candidate.postalCode,
                latitude: candidate.latitude,
                longitude: candidate.longitude,
                coordinatesVerified: candidate.coordinatesVerified,
                phone: candidate.phone,
                email: candidate.email,
                website: candidate.website,
                discoveryState: candidate.discoveryState,
                sourceKey: adapter.key,
                sourceId: candidate.sourceId,
                sourceName: candidate.sourceName,
                sourceReferenceUrl: candidate.sourceReferenceUrl,
                externalPlaceId: candidate.externalPlaceId,
                isSampleData: false,
              },
              user,
            );

            discoveryEventsRecorded.push({
              businessId: saved.business.id,
              businessName: saved.business.name,
              category: saved.business.category,
              city: saved.business.city,
              discoveryState: candidate.discoveryState,
              sourceName: candidate.sourceName,
              sourceReference: candidate.sourceReferenceUrl || candidate.sourceName,
              confidenceNote: saved.duplicatePrevented
                ? `Duplicate prevented (${saved.duplicateReason})`
                : candidate.confidenceNote,
              isDuplicatePrevented: saved.duplicatePrevented,
            });
          }
        }

        const updatedArea = await repo.recordRadarExecution(
          user.organizationId,
          area.id,
          discoveryEventsRecorded,
          user,
        );

        res.json({
          area: updatedArea,
          adapterReports,
          discoveredCount: discoveryEventsRecorded.filter((d) => !d.isDuplicatePrevented).length,
          duplicatesPrevented: discoveryEventsRecorded.filter((d) => d.isDuplicatePrevented).length,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/events', async (req: AuthenticatedRequest, res, next) => {
    try {
      res.json({ events: await repo.listDiscoveryEvents(req.user!.organizationId) });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
