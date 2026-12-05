import { Router } from 'express';
import { z } from 'zod';
import { createBusinessSchema } from '@samadhan/shared';
import type { SamadhanStore } from '../db/store.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';

function parseCsvParam(val: unknown): string[] | undefined {
  if (typeof val !== 'string' || !val.trim()) return undefined;
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createBusinessesRouter(store: SamadhanStore) {
  const router = Router();

  router.get('/categories', (req: AuthenticatedRequest, res) => {
    const categories = store.listCategories(req.user!.organizationId);
    res.json({ categories });
  });

  router.post(
    '/categories',
    validateBody(z.object({ name: z.string().trim().min(2).max(100) })),
    (req: AuthenticatedRequest, res) => {
      const category = store.addCustomCategory(req.user!.organizationId, req.body.name);
      res.status(201).json({ category });
    },
  );

  router.get('/sources', (_req, res) => {
    res.json({ sources: store.listSources() });
  });

  router.get('/export/csv', requireRole('super_admin', 'organization_admin', 'sales_manager'), (req: AuthenticatedRequest, res) => {
    const items = store.searchBusinesses(req.user!.organizationId, {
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
      // Neutralize CSV/Excel formula injection prefixes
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
  });

  router.get('/', (req: AuthenticatedRequest, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize || 25)));

    const latRaw = req.query.lat ? Number(req.query.lat) : undefined;
    const lngRaw = req.query.lng ? Number(req.query.lng) : undefined;
    const radiusRaw = req.query.radiusKm ? Number(req.query.radiusKm) : undefined;

    const results = store.searchBusinesses(req.user!.organizationId, {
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
  });

  router.get('/:id', (req: AuthenticatedRequest, res) => {
    const detail = store.getBusinessDetail(req.user!.organizationId, String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Business not found in your organization.' });
      return;
    }
    res.json(detail);
  });

  router.post(
    '/',
    validateBody(createBusinessSchema),
    (req: AuthenticatedRequest, res) => {
      const result = store.createBusiness(req.user!.organizationId, req.body, req.user!);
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
    },
  );

  return router;
}
