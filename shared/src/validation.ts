import { z } from 'zod';

export const userRoleSchema = z.enum([
  'super_admin',
  'organization_admin',
  'sales_manager',
  'field_agent',
]);

export const discoveryStateSchema = z.enum([
  'newly_listed_online',
  'opening_announced',
  'confirmed_physically_open',
  'existing_updated',
]);

export const leadStatusSchema = z.enum([
  'new',
  'not_contacted',
  'contacted',
  'interested',
  'not_interested',
  'follow_up_required',
  'visit_scheduled',
  'visited',
  'converted',
  'installation_completed',
]);

export const visitStatusSchema = z.enum([
  'pending',
  'on_the_way',
  'visited',
  'follow_up_required',
  'not_interested',
  'installation_completed',
]);

export const registerSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password too long'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  organizationName: z.string().trim().min(2, 'Organization name is required').max(140),
  role: userRoleSchema.optional(),
  phone: z.string().trim().max(30).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const independentBusinessSourceKeySchema = z.enum([
  'manual_entry',
  'public_website',
  'public_announcement',
  'licensed_directory',
]);

export const createBusinessSchema = z.object({
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(100),
  isCustomCategory: z.boolean().optional().default(false),
  address: z.string().trim().min(4).max(300),
  locality: z.string().trim().max(120).optional().default(''),
  district: z.string().trim().max(120).optional().default(''),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
  country: z.string().trim().min(2).max(120),
  postalCode: z.string().trim().max(30).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  coordinatesVerified: z.boolean().optional().default(false),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().email().optional().nullable().or(z.literal('')),
  website: z.string().trim().url().optional().nullable().or(z.literal('')),
  discoveryState: discoveryStateSchema.optional().default('newly_listed_online'),
  sourceKey: independentBusinessSourceKeySchema.optional().default('manual_entry'),
  sourceReferenceUrl: z.string().trim().url().optional().nullable().or(z.literal('')),
  externalPlaceId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{8,180}$/, 'Invalid Place ID format')
    .optional()
    .nullable()
    .or(z.literal('')),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const osmMapBoundsSchema = z
  .object({
    south: z.number().min(-90).max(90),
    west: z.number().min(-180).max(180),
    north: z.number().min(-90).max(90),
    east: z.number().min(-180).max(180),
  })
  .refine((b) => b.north > b.south && b.east > b.west, {
    message: 'Map bounds must have north > south and east > west',
  })
  .refine((b) => b.north - b.south <= 0.35 && b.east - b.west <= 0.35, {
    message: 'Map bounds area is too large for a single Overpass query (max 0.35 degrees span). Zoom in closer.',
  });

export const osmDiscoverSchema = z.object({
  country: z.string().trim().max(120).optional().default('India'),
  state: z.string().trim().max(120).optional().default(''),
  city: z.string().trim().max(120).optional().default(''),
  locality: z.string().trim().max(120).optional().nullable(),
  categories: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
  customQuery: z.string().trim().max(80).optional().default(''),
  centerLat: z.number().min(-90).max(90).optional().nullable(),
  centerLng: z.number().min(-180).max(180).optional().nullable(),
  radiusKm: z.number().min(0.5).max(15).default(3),
  bounds: osmMapBoundsSchema.optional().nullable(),
  limit: z.number().int().min(1).max(60).default(30),
});

export const createMonitoredAreaSchema = z.object({
  name: z.string().trim().min(2).max(120),
  country: z.string().trim().min(2).max(120),
  state: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  district: z.string().trim().max(120).optional().nullable(),
  locality: z.string().trim().max(120).optional().nullable(),
  radiusKm: z.number().min(1).max(100),
  centerLatitude: z.number().min(-90).max(90).optional().nullable(),
  centerLongitude: z.number().min(-180).max(180).optional().nullable(),
  categories: z.array(z.string().trim().min(1).max(100)).default([]),
  includeAllCategories: z.boolean().default(false),
  frequency: z.enum(['hourly', 'daily', 'weekly']).default('daily'),
});

export const saveLeadSchema = z.object({
  businessId: z.string().trim().min(1),
  status: leadStatusSchema.optional().default('new'),
  assignedAgentId: z.string().trim().optional().nullable(),
  followUpDate: z.string().trim().optional().nullable(),
  note: z.string().trim().max(1000).optional(),
});

export const updateLeadSchema = z.object({
  status: leadStatusSchema.optional(),
  assignedAgentId: z.string().trim().optional().nullable(),
  followUpDate: z.string().trim().optional().nullable(),
  note: z.string().trim().max(1000).optional(),
});

export const bulkLeadUpdateSchema = z.object({
  leadIds: z.array(z.string().trim().min(1)).min(1).max(200),
  status: leadStatusSchema.optional(),
  assignedAgentId: z.string().trim().optional().nullable(),
});

export const createVisitSchema = z.object({
  leadId: z.string().trim().min(1),
  status: visitStatusSchema.default('pending'),
  scheduledFor: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  installationReference: z.string().trim().max(160).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
});

export const updateVisitSchema = z.object({
  status: visitStatusSchema.optional(),
  notes: z.string().trim().max(2000).optional().nullable(),
  installationReference: z.string().trim().max(160).optional().nullable(),
  visitedAt: z.string().trim().optional().nullable(),
});

export const createRoutePlanSchema = z.object({
  name: z.string().trim().min(2).max(140),
  plannedDate: z.string().trim().min(4).max(40),
  agentId: z.string().trim().optional(),
  businessIds: z.array(z.string().trim().min(1)).min(1).max(30),
});

export const createCampaignSchema = z.object({
  name: z.string().trim().min(2).max(140),
  subject: z.string().trim().min(2).max(200),
  bodyTemplate: z.string().trim().min(10).max(10000),
  targetCategories: z.array(z.string().trim()).default([]),
  targetCities: z.array(z.string().trim()).default([]),
  recipientBusinessIds: z.array(z.string().trim()).optional(),
  consentConfirmed: z.boolean(),
  lawfulSourceNote: z.string().trim().min(5).max(500),
  scheduledFor: z.string().trim().optional().nullable(),
  aiAssisted: z.boolean().optional().default(false),
});

export const generateAiEmailSchema = z.object({
  businessCategory: z.string().trim().min(2).max(120),
  city: z.string().trim().max(120).optional().default(''),
  offeringSummary: z.string().trim().min(5).max(800),
  tone: z.enum(['editorial', 'direct', 'consultative']).default('consultative'),
  sampleBusinessName: z.string().trim().max(140).optional(),
});

export const unsubscribeSchema = z.object({
  email: z.string().trim().email(),
  reason: z.string().trim().max(300).optional(),
});
