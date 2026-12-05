import { Router } from 'express';
import { z } from 'zod';
import { createMonitoredAreaSchema } from '@samadhan/shared';
import type { AppConfig } from '../config.js';
import type { SamadhanStore } from '../db/store.js';
import { GooglePlacesAdapter } from '../integrations/discovery/googlePlacesAdapter.js';
import { LicensedDirectoryAdapter } from '../integrations/discovery/licensedDirectoryAdapter.js';
import { PublicOpeningAdapter } from '../integrations/discovery/publicOpeningAdapter.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

export function createRadarRouter(store: SamadhanStore, config: AppConfig) {
  const router = Router();

  const adapters = [
    new GooglePlacesAdapter(config.googlePlacesApiKey),
    new LicensedDirectoryAdapter(config.licensedDirectoryBaseUrl, config.licensedDirectoryApiKey),
    new PublicOpeningAdapter(),
  ];

  router.get('/areas', (req: AuthenticatedRequest, res) => {
    res.json({
      areas: store.listMonitoredAreas(req.user!.organizationId),
      adapterStatuses: adapters.map((a) => ({
        key: a.key,
        name: a.name,
        configured: a.isConfigured(),
      })),
    });
  });

  router.post(
    '/areas',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(createMonitoredAreaSchema),
    (req: AuthenticatedRequest, res) => {
      const area = store.createMonitoredArea(req.user!.organizationId, req.body, req.user!);
      res.status(201).json({ area });
    },
  );

  router.patch(
    '/areas/:id',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    validateBody(z.object({ isActive: z.boolean() })),
    (req: AuthenticatedRequest, res) => {
      const updated = store.toggleMonitoredArea(
        req.user!.organizationId,
        String(req.params.id),
        req.body.isActive,
      );
      if (!updated) {
        res.status(404).json({ error: 'Monitored area not found.' });
        return;
      }
      res.json({ area: updated });
    },
  );

  router.post(
    '/areas/:id/run',
    requireRole('super_admin', 'organization_admin', 'sales_manager'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const user = req.user!;
        const areas = store.listMonitoredAreas(user.organizationId);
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
        };

        const adapterReports = [];
        const discoveryEventsRecorded = [];

        for (const adapter of adapters) {
          const result = await adapter.discover(query);
          adapterReports.push({
            adapterKey: result.adapterKey,
            adapterName: result.adapterName,
            configured: result.configured,
            statusMessage: result.statusMessage,
            candidateCount: result.candidates.length,
          });

          for (const candidate of result.candidates) {
            const saved = store.createBusiness(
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
                sourceId: candidate.sourceId,
                sourceName: candidate.sourceName,
                sourceReferenceUrl: candidate.sourceReferenceUrl,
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

        const updatedArea = store.recordRadarExecution(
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

  router.get('/events', (req: AuthenticatedRequest, res) => {
    res.json({ events: store.listDiscoveryEvents(req.user!.organizationId) });
  });

  return router;
}
