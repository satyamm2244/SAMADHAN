import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityLog,
  AnalyticsReport,
  AppNotification,
  Business,
  BusinessCategory,
  BusinessWithOperationalContext,
  DashboardSummary,
  DiscoveryEvent,
  DiscoveryState,
  EmailCampaign,
  EmailRecipientRecord,
  GooglePlaceReference,
  Lead,
  LeadStatus,
  MonitoredArea,
  NotificationType,
  Organization,
  RoutePlan,
  RouteStop,
  UnsubscribeRecord,
  UserProfile,
  UserRole,
  VisitRecord,
  VisitStatus,
} from '@samadhan/shared';
import {
  createInitialSeedState,
  hashPassword,
  type DatabaseState,
  type StoredUserRecord,
} from './seedData.js';
import {
  detectDuplicateBusiness,
  haversineDistanceKm,
  normalizeBusinessText,
} from '../integrations/discovery/duplicateDetector.js';
import {
  GOOGLE_COORDINATE_CACHE_MAX_DAYS,
  GOOGLE_COORDINATE_CACHE_MAX_MS,
  isGooglePlacesRecord,
} from '../integrations/discovery/googlePlacesAdapter.js';
import type { CreateBusinessInput, UpsertGooglePlaceReferenceInput } from './repository.js';

export interface StoreOptions {
  persistPath?: string | null;
}

export function sanitizeUser(record: StoredUserRecord): UserProfile {
  return {
    id: record.id,
    email: record.email,
    fullName: record.fullName,
    phone: record.phone,
    role: record.role,
    organizationId: record.organizationId,
    organizationName: record.organizationName,
    assignedAreas: record.assignedAreas,
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export class SamadhanStore {
  private state: DatabaseState;
  private readonly persistPath: string | null;

  constructor(options: StoreOptions = {}) {
    this.persistPath =
      options.persistPath === undefined
        ? path.resolve(process.cwd(), '.data', 'samadhan-store.json')
        : options.persistPath;

    if (this.persistPath && fs.existsSync(this.persistPath)) {
      try {
        const raw = fs.readFileSync(this.persistPath, 'utf8');
        this.state = JSON.parse(raw) as DatabaseState;
        if (!Array.isArray(this.state.googlePlaceReferences)) {
          this.state.googlePlaceReferences = [];
        }
      } catch {
        this.state = createInitialSeedState();
        this.persist();
      }
    } else {
      this.state = createInitialSeedState();
      this.persist();
    }
  }

  private persist(): void {
    if (!this.persistPath) return;
    const dir = path.dirname(this.persistPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(this.persistPath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  private nowIso(): string {
    return new Date().toISOString();
  }

  private newId(prefix: string): string {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }

  // --- Auth & Users ---
  findUserByEmail(email: string): StoredUserRecord | undefined {
    const normalized = email.trim().toLowerCase();
    return this.state.users.find((u) => u.email.toLowerCase() === normalized);
  }

  findUserById(id: string): StoredUserRecord | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  registerUser(input: {
    email: string;
    password: string;
    fullName: string;
    organizationName: string;
    role?: UserRole;
    phone?: string;
  }): { user: UserProfile; organization: Organization } {
    const emailNorm = input.email.trim().toLowerCase();
    if (this.findUserByEmail(emailNorm)) {
      throw new Error('EMAIL_ALREADY_EXISTS');
    }

    const now = this.nowIso();
    const orgSlug =
      input.organizationName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'organization';

    const existingOrg = this.state.organizations.find(
      (o) => o.name.toLowerCase() === input.organizationName.trim().toLowerCase(),
    );
    if (existingOrg) {
      throw new Error('ORGANIZATION_ALREADY_EXISTS');
    }

    const org: Organization = {
      id: this.newId('org'),
      name: input.organizationName.trim(),
      slug: `${orgSlug}-${crypto.randomUUID().slice(0, 4)}`,
      industryFocus: 'Universal Commercial',
      country: 'India',
      createdAt: now,
      updatedAt: now,
    };
    this.state.organizations.push(org);

    const { hash, salt } = hashPassword(input.password);
    // Security: public registration creates an isolated organization owned by the registrant (never super_admin)
    const assignedRole: UserRole = 'organization_admin';

    const userRecord: StoredUserRecord = {
      id: this.newId('usr'),
      email: emailNorm,
      fullName: input.fullName.trim(),
      phone: input.phone?.trim() || null,
      role: assignedRole,
      organizationId: org.id,
      organizationName: org.name,
      assignedAreas: [],
      isActive: true,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: now,
      updatedAt: now,
    };

    this.state.users.push(userRecord);
    this.appendActivityLog({
      organizationId: org.id,
      actorId: userRecord.id,
      actorName: userRecord.fullName,
      actorRole: userRecord.role,
      action: 'user.registered',
      entityType: 'user',
      entityId: userRecord.id,
      summary: `${userRecord.fullName} registered under ${org.name} as ${assignedRole}`,
    });
    this.persist();

    return { user: sanitizeUser(userRecord), organization: org };
  }

  listOrganizations(actor: UserProfile): Organization[] {
    if (actor.role === 'super_admin') {
      return [...this.state.organizations];
    }
    return this.state.organizations.filter((o) => o.id === actor.organizationId);
  }

  listUsersForOrganization(organizationId: string, actorRole: UserRole): UserProfile[] {
    const filtered =
      actorRole === 'super_admin'
        ? this.state.users
        : this.state.users.filter((u) => u.organizationId === organizationId);
    return filtered.map(sanitizeUser);
  }

  listAgentsForOrganization(organizationId: string): UserProfile[] {
    return this.state.users
      .filter((u) => u.organizationId === organizationId && u.role === 'field_agent' && u.isActive)
      .map(sanitizeUser);
  }

  updateMemberRoleAndAreas(
    organizationId: string,
    targetUserId: string,
    updates: { role?: UserRole; assignedAreas?: string[]; isActive?: boolean },
    actor: UserProfile,
  ): UserProfile | null {
    const target = this.state.users.find((u) => u.id === targetUserId);
    if (!target) return null;
    if (actor.role !== 'super_admin' && target.organizationId !== organizationId) {
      throw new Error('FORBIDDEN_CROSS_ORG');
    }
    if (updates.role) {
      if (updates.role === 'super_admin' && actor.role !== 'super_admin') {
        throw new Error('FORBIDDEN_SUPER_ADMIN_ESCALATION');
      }
      target.role = updates.role;
    }
    if (updates.assignedAreas) {
      target.assignedAreas = updates.assignedAreas;
    }
    if (typeof updates.isActive === 'boolean') {
      if (!updates.isActive && target.id === actor.id) {
        throw new Error('FORBIDDEN_SELF_DEACTIVATION');
      }
      target.isActive = updates.isActive;
    }
    target.updatedAt = this.nowIso();
    this.appendActivityLog({
      organizationId: target.organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'member.updated',
      entityType: 'user',
      entityId: target.id,
      summary: `Updated member ${target.fullName} (role: ${target.role})`,
    });
    this.persist();
    return sanitizeUser(target);
  }

  // --- Categories & Sources ---
  listCategories(organizationId: string): BusinessCategory[] {
    return this.state.categories.filter(
      (c) => c.organizationId === null || c.organizationId === organizationId,
    );
  }

  addCustomCategory(organizationId: string, name: string): BusinessCategory {
    const trimmed = name.trim();
    const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const existing = this.state.categories.find(
      (c) =>
        (c.organizationId === null || c.organizationId === organizationId) &&
        c.slug === slug,
    );
    if (existing) return existing;

    const category: BusinessCategory = {
      id: this.newId('cat'),
      name: trimmed,
      slug,
      isCustom: true,
      organizationId,
    };
    this.state.categories.push(category);
    this.persist();
    return category;
  }

  listSources() {
    return [...this.state.sources];
  }

  // --- Businesses & Discovery ---
  searchBusinesses(
    organizationId: string,
    filters: {
      query?: string;
      countries?: string[];
      states?: string[];
      cities?: string[];
      districts?: string[];
      localities?: string[];
      categories?: string[];
      onlyNew?: boolean;
      onlyExisting?: boolean;
      hasEmail?: boolean;
      notContacted?: boolean;
      centerLat?: number;
      centerLng?: number;
      radiusKm?: number;
    },
  ): BusinessWithOperationalContext[] {
    const orgLeads = this.state.leads.filter((l) => l.organizationId === organizationId);
    const orgVisits = this.state.visits.filter((v) => v.organizationId === organizationId);

    const enriched = this.state.businesses
      .filter((b) => b.organizationId === organizationId)
      .map((biz): BusinessWithOperationalContext => {
        const lead = orgLeads.find((l) => l.businessId === biz.id);
        const visitsForBiz = orgVisits
          .filter((v) => v.businessId === biz.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return {
          ...biz,
          leadId: lead?.id ?? null,
          leadStatus: lead?.status ?? null,
          assignedAgentId: lead?.assignedAgentId ?? null,
          assignedAgentName: lead?.assignedAgentName ?? null,
          visitCount: visitsForBiz.length,
          lastVisitAt: visitsForBiz[0]?.visitedAt || visitsForBiz[0]?.scheduledFor || null,
          lastVisitStatus: visitsForBiz[0]?.status ?? null,
        };
      });

    return enriched.filter((b) => {
      if (filters.query) {
        const q = filters.query.toLowerCase();
        const hay = `${b.name} ${b.category} ${b.address} ${b.locality} ${b.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.countries?.length) {
        if (!filters.countries.some((c) => c.toLowerCase() === b.country.toLowerCase())) return false;
      }
      if (filters.states?.length) {
        if (!filters.states.some((s) => s.toLowerCase() === b.state.toLowerCase())) return false;
      }
      if (filters.cities?.length) {
        if (!filters.cities.some((c) => c.toLowerCase() === b.city.toLowerCase())) return false;
      }
      if (filters.districts?.length) {
        if (!filters.districts.some((d) => d.toLowerCase() === b.district.toLowerCase())) return false;
      }
      if (filters.localities?.length) {
        if (!filters.localities.some((l) => l.toLowerCase() === b.locality.toLowerCase())) return false;
      }
      if (filters.categories?.length) {
        if (!filters.categories.some((cat) => cat.toLowerCase() === b.category.toLowerCase())) {
          return false;
        }
      }
      if (filters.onlyNew && !b.isNewBusiness) return false;
      if (filters.onlyExisting && b.isNewBusiness) return false;
      if (filters.hasEmail && !b.email) return false;
      if (filters.notContacted) {
        const contactedStatuses: LeadStatus[] = [
          'contacted',
          'interested',
          'visit_scheduled',
          'visited',
          'converted',
          'installation_completed',
        ];
        if (b.leadStatus && contactedStatuses.includes(b.leadStatus)) return false;
      }
      if (
        filters.centerLat != null &&
        filters.centerLng != null &&
        filters.radiusKm != null &&
        filters.radiusKm > 0
      ) {
        if (b.latitude == null || b.longitude == null) return false;
        const dist = haversineDistanceKm(
          filters.centerLat,
          filters.centerLng,
          b.latitude,
          b.longitude,
        );
        if (dist > filters.radiusKm) return false;
      }
      return true;
    });
  }

  getBusinessDetail(
    organizationId: string,
    businessId: string,
  ): {
    business: BusinessWithOperationalContext;
    lead: Lead | null;
    visits: VisitRecord[];
  } | null {
    const biz = this.state.businesses.find(
      (b) => b.id === businessId && b.organizationId === organizationId,
    );
    if (!biz) return null;

    const lead =
      this.state.leads.find(
        (l) => l.businessId === biz.id && l.organizationId === organizationId,
      ) ?? null;
    const visits = this.state.visits
      .filter((v) => v.businessId === biz.id && v.organizationId === organizationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return {
      business: {
        ...biz,
        leadId: lead?.id ?? null,
        leadStatus: lead?.status ?? null,
        assignedAgentId: lead?.assignedAgentId ?? null,
        assignedAgentName: lead?.assignedAgentName ?? null,
        visitCount: visits.length,
        lastVisitAt: visits[0]?.visitedAt || visits[0]?.scheduledFor || null,
        lastVisitStatus: visits[0]?.status ?? null,
      },
      lead,
      visits,
    };
  }

  private isGooglePlacesBusiness(biz: { sourceId?: string | null; sourceName?: string | null }): boolean {
    if (isGooglePlacesRecord(biz)) return true;
    if (biz.sourceId) {
      const src = this.state.sources.find((s) => s.id === biz.sourceId);
      if (src?.key === 'google_places') return true;
    }
    return false;
  }

  createBusiness(
    organizationId: string,
    input: CreateBusinessInput,
    actor: UserProfile,
  ): { business: Business; duplicatePrevented: boolean; duplicateReason?: string } {
    if (
      input.sourceKey === 'google_places' ||
      this.isGooglePlacesBusiness({ sourceId: input.sourceId, sourceName: input.sourceName })
    ) {
      throw new Error('GOOGLE_PLACES_STORAGE_PROHIBITED');
    }

    const dedupe = detectDuplicateBusiness(
      {
        organizationId,
        name: input.name,
        address: input.address,
        city: input.city,
        latitude: input.latitude,
        longitude: input.longitude,
        externalPlaceId: input.externalPlaceId,
      },
      this.state.businesses,
    );

    if (dedupe.isDuplicate && dedupe.existingBusiness) {
      return {
        business: dedupe.existingBusiness,
        duplicatePrevented: true,
        duplicateReason: dedupe.reason,
      };
    }

    if (input.isCustomCategory) {
      this.addCustomCategory(organizationId, input.category);
    }

    const sourceMetaMap: Record<string, { id: string; name: string }> = {
      manual_entry: { id: 'src_manual', name: 'Field Agent Verification' },
      public_website: { id: 'src_public_web', name: 'Public Business Website' },
      public_announcement: { id: 'src_public_ann', name: 'Public Opening Announcement' },
      licensed_directory: { id: 'src_licensed_dir', name: 'Licensed Commercial Directory' },
    };
    const resolvedMeta = sourceMetaMap[input.sourceKey || 'manual_entry'] || sourceMetaMap.manual_entry;

    const now = this.nowIso();
    const hasCoords = input.latitude != null && input.longitude != null;
    const business: Business = {
      id: this.newId('biz'),
      organizationId,
      name: input.name.trim(),
      normalizedName: normalizeBusinessText(input.name),
      category: input.category.trim(),
      isCustomCategory: Boolean(input.isCustomCategory),
      address: input.address.trim(),
      locality: input.locality?.trim() || '',
      district: input.district?.trim() || '',
      city: input.city.trim(),
      state: input.state.trim(),
      country: input.country.trim(),
      postalCode: input.postalCode?.trim() || null,
      latitude: hasCoords ? Number(input.latitude) : null,
      longitude: hasCoords ? Number(input.longitude) : null,
      coordinatesVerified: Boolean(hasCoords && input.coordinatesVerified),
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      website: input.website?.trim() || null,
      sourceId: input.sourceId || resolvedMeta.id,
      sourceName: input.sourceName || resolvedMeta.name,
      sourceReferenceUrl: input.sourceReferenceUrl || null,
      externalPlaceId: input.externalPlaceId?.trim() || null,
      discoveryDate: now,
      lastVerificationDate: now,
      discoveryState: input.discoveryState || 'newly_listed_online',
      contactVerificationStatus: input.phone || input.email ? 'verified' : 'unverified',
      isNewBusiness: true,
      isSampleData: Boolean(input.isSampleData),
      notes: input.notes?.trim() || null,
      createdAt: now,
      updatedAt: now,
    };

    this.state.businesses.unshift(business);
    this.state.discoveryEvents.unshift({
      id: this.newId('de'),
      organizationId,
      monitoredAreaId: null,
      businessId: business.id,
      businessName: business.name,
      category: business.category,
      city: business.city,
      discoveryState: business.discoveryState,
      sourceName: business.sourceName,
      sourceReference: business.sourceReferenceUrl || 'Manual / Direct Entry',
      confidenceNote: 'Added directly via SAMADHAN Business Registry',
      isDuplicatePrevented: false,
      isSampleData: business.isSampleData,
      discoveredAt: now,
    });

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'business.created',
      entityType: 'business',
      entityId: business.id,
      summary: `Registered ${business.name} (${business.category}) in ${business.city}`,
    });

    this.persist();
    return { business, duplicatePrevented: false };
  }

  upsertGooglePlaceReference(
    organizationId: string,
    input: UpsertGooglePlaceReferenceInput,
  ): { reference: GooglePlaceReference; alreadyExisted: boolean } {
    if (!Array.isArray(this.state.googlePlaceReferences)) {
      this.state.googlePlaceReferences = [];
    }
    const nowDate = input.now ?? new Date();
    const nowIso = nowDate.toISOString();
    const placeId = input.placeId.trim();
    const clampedDays = Math.min(
      GOOGLE_COORDINATE_CACHE_MAX_DAYS,
      Math.max(1, input.ttlDays ?? GOOGLE_COORDINATE_CACHE_MAX_DAYS),
    );
    const hasCoords =
      typeof input.latitude === 'number' &&
      Number.isFinite(input.latitude) &&
      typeof input.longitude === 'number' &&
      Number.isFinite(input.longitude);
    const ttlMs = Math.min(GOOGLE_COORDINATE_CACHE_MAX_MS, clampedDays * 86_400_000);
    const expiresIso = hasCoords ? new Date(nowDate.getTime() + ttlMs).toISOString() : null;

    const existing = this.state.googlePlaceReferences.find(
      (r) => r.organizationId === organizationId && r.placeId === placeId,
    );
    if (existing) {
      if (hasCoords) {
        existing.cachedLatitude = input.latitude!;
        existing.cachedLongitude = input.longitude!;
        existing.coordinatesCachedAt = nowIso;
        existing.coordinatesExpiresAt = expiresIso;
      }
      if (input.linkedBusinessId !== undefined) {
        existing.linkedBusinessId = input.linkedBusinessId;
      }
      existing.updatedAt = nowIso;
      this.persist();
      return { reference: { ...existing }, alreadyExisted: true };
    }

    const created: GooglePlaceReference = {
      id: this.newId('gpr'),
      organizationId,
      placeId,
      cachedLatitude: hasCoords ? input.latitude! : null,
      cachedLongitude: hasCoords ? input.longitude! : null,
      coordinatesCachedAt: hasCoords ? nowIso : null,
      coordinatesExpiresAt: expiresIso,
      linkedBusinessId: input.linkedBusinessId ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.state.googlePlaceReferences.unshift(created);
    this.persist();
    return { reference: { ...created }, alreadyExisted: false };
  }

  purgeExpiredGooglePlaceCoordinates(organizationId?: string, now: Date = new Date()): number {
    if (!Array.isArray(this.state.googlePlaceReferences)) {
      this.state.googlePlaceReferences = [];
      return 0;
    }
    const nowMs = now.getTime();
    let purged = 0;
    for (const ref of this.state.googlePlaceReferences) {
      if (organizationId && ref.organizationId !== organizationId) continue;
      if (
        ref.coordinatesExpiresAt &&
        new Date(ref.coordinatesExpiresAt).getTime() <= nowMs &&
        (ref.cachedLatitude !== null || ref.cachedLongitude !== null)
      ) {
        ref.cachedLatitude = null;
        ref.cachedLongitude = null;
        ref.coordinatesCachedAt = null;
        ref.coordinatesExpiresAt = null;
        ref.updatedAt = now.toISOString();
        purged += 1;
      }
    }
    if (purged > 0) this.persist();
    return purged;
  }

  listGooglePlaceReferences(
    organizationId: string,
    options?: { now?: Date },
  ): GooglePlaceReference[] {
    this.purgeExpiredGooglePlaceCoordinates(organizationId, options?.now ?? new Date());
    return (this.state.googlePlaceReferences || [])
      .filter((r) => r.organizationId === organizationId)
      .map((r) => ({ ...r }));
  }

  // --- AI Business Radar ---
  listMonitoredAreas(organizationId: string): MonitoredArea[] {
    return this.state.monitoredAreas.filter((a) => a.organizationId === organizationId);
  }

  listDiscoveryEvents(organizationId: string): DiscoveryEvent[] {
    return this.state.discoveryEvents
      .filter((e) => e.organizationId === organizationId)
      .sort((a, b) => b.discoveredAt.localeCompare(a.discoveredAt));
  }

  createMonitoredArea(
    organizationId: string,
    input: {
      name: string;
      country: string;
      state: string;
      city: string;
      district?: string | null;
      locality?: string | null;
      radiusKm: number;
      centerLatitude?: number | null;
      centerLongitude?: number | null;
      categories: string[];
      includeAllCategories: boolean;
      frequency: 'hourly' | 'daily' | 'weekly';
    },
    actor: UserProfile,
  ): MonitoredArea {
    const now = this.nowIso();
    const area: MonitoredArea = {
      id: this.newId('area'),
      organizationId,
      name: input.name.trim(),
      country: input.country.trim(),
      state: input.state.trim(),
      city: input.city.trim(),
      district: input.district?.trim() || null,
      locality: input.locality?.trim() || null,
      radiusKm: input.radiusKm,
      centerLatitude: input.centerLatitude ?? null,
      centerLongitude: input.centerLongitude ?? null,
      categories: input.categories,
      includeAllCategories: input.includeAllCategories,
      frequency: input.frequency,
      isActive: true,
      lastRunAt: null,
      nextRunAt: now,
      totalDiscovered: 0,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };

    this.state.monitoredAreas.unshift(area);
    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'radar.area_created',
      entityType: 'monitored_area',
      entityId: area.id,
      summary: `Created AI Business Radar zone "${area.name}" in ${area.city}`,
    });
    this.persist();
    return area;
  }

  toggleMonitoredArea(organizationId: string, areaId: string, isActive: boolean): MonitoredArea | null {
    const area = this.state.monitoredAreas.find(
      (a) => a.id === areaId && a.organizationId === organizationId,
    );
    if (!area) return null;
    area.isActive = isActive;
    area.updatedAt = this.nowIso();
    this.persist();
    return area;
  }

  recordRadarExecution(
    organizationId: string,
    areaId: string,
    discovered: Array<{
      businessId: string;
      businessName: string;
      category: string;
      city: string;
      discoveryState: DiscoveryState;
      sourceName: string;
      sourceReference: string;
      confidenceNote: string;
      isDuplicatePrevented: boolean;
    }>,
    actor: UserProfile,
  ): MonitoredArea | null {
    const area = this.state.monitoredAreas.find(
      (a) => a.id === areaId && a.organizationId === organizationId,
    );
    if (!area) return null;

    const now = this.nowIso();
    area.lastRunAt = now;
    const hoursStep = area.frequency === 'hourly' ? 1 : area.frequency === 'daily' ? 24 : 168;
    area.nextRunAt = new Date(Date.now() + hoursStep * 3_600_000).toISOString();
    area.totalDiscovered += discovered.filter((d) => !d.isDuplicatePrevented).length;
    area.updatedAt = now;

    for (const item of discovered) {
      this.state.discoveryEvents.unshift({
        id: this.newId('de'),
        organizationId,
        monitoredAreaId: area.id,
        businessId: item.businessId,
        businessName: item.businessName,
        category: item.category,
        city: item.city,
        discoveryState: item.discoveryState,
        sourceName: item.sourceName,
        sourceReference: item.sourceReference,
        confidenceNote: item.confidenceNote,
        isDuplicatePrevented: item.isDuplicatePrevented,
        isSampleData: false,
        discoveredAt: now,
      });

      if (!item.isDuplicatePrevented) {
        this.createNotification({
          organizationId,
          userId: null,
          type:
            item.discoveryState === 'opening_announced'
              ? 'opening_announcement'
              : 'new_discovery',
          title: `Radar discovery in ${item.city}`,
          message: `${item.businessName} (${item.category}) detected via ${item.sourceName}.`,
          relatedEntityType: 'business',
          relatedEntityId: item.businessId,
        });
      }
    }

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'radar.scan_executed',
      entityType: 'monitored_area',
      entityId: area.id,
      summary: `Executed radar scan for "${area.name}" (${discovered.length} candidate events)`,
    });

    this.persist();
    return area;
  }

  // --- Leads ---
  listLeads(
    organizationId: string,
    actor: UserProfile,
    filters?: {
      status?: LeadStatus;
      assignedAgentId?: string;
      search?: string;
      sortBy?: 'updatedAt' | 'createdAt' | 'businessName' | 'followUpDate';
    },
  ): Lead[] {
    let items = this.state.leads.filter((l) => l.organizationId === organizationId);

    // Field agents only see their assigned leads
    if (actor.role === 'field_agent') {
      items = items.filter((l) => l.assignedAgentId === actor.id);
    }

    if (filters?.status) {
      items = items.filter((l) => l.status === filters.status);
    }
    if (filters?.assignedAgentId) {
      items = items.filter((l) => l.assignedAgentId === filters.assignedAgentId);
    }
    if (filters?.search) {
      const q = filters.search.toLowerCase();
      items = items.filter((l) =>
        `${l.businessName} ${l.businessCategory} ${l.businessCity} ${l.businessAddress}`
          .toLowerCase()
          .includes(q),
      );
    }

    const sortKey = filters?.sortBy || 'updatedAt';
    items.sort((a, b) => {
      if (sortKey === 'businessName') return a.businessName.localeCompare(b.businessName);
      if (sortKey === 'followUpDate') {
        return (a.followUpDate || '9999').localeCompare(b.followUpDate || '9999');
      }
      if (sortKey === 'createdAt') return b.createdAt.localeCompare(a.createdAt);
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return items;
  }

  saveLead(
    organizationId: string,
    input: {
      businessId: string;
      status?: LeadStatus;
      assignedAgentId?: string | null;
      followUpDate?: string | null;
      note?: string;
    },
    actor: UserProfile,
  ): Lead {
    const biz = this.state.businesses.find(
      (b) => b.id === input.businessId && b.organizationId === organizationId,
    );
    if (!biz) {
      throw new Error('BUSINESS_NOT_FOUND');
    }
    if (this.isGooglePlacesBusiness(biz)) {
      throw new Error('GOOGLE_PLACES_LEAD_PROHIBITED');
    }

    const existing = this.state.leads.find(
      (l) => l.businessId === biz.id && l.organizationId === organizationId,
    );
    if (existing) {
      return existing;
    }

    const agent = input.assignedAgentId
      ? this.state.users.find(
          (u) => u.id === input.assignedAgentId && u.organizationId === organizationId,
        )
      : undefined;

    const now = this.nowIso();
    const lead: Lead = {
      id: this.newId('lead'),
      organizationId,
      businessId: biz.id,
      businessName: biz.name,
      businessCategory: biz.category,
      businessAddress: biz.address,
      businessCity: biz.city,
      businessState: biz.state,
      businessPhone: biz.phone ?? null,
      businessEmail: biz.email ?? null,
      latitude: biz.latitude,
      longitude: biz.longitude,
      coordinatesVerified: biz.coordinatesVerified,
      status: input.status || 'new',
      assignedAgentId: agent?.id ?? null,
      assignedAgentName: agent?.fullName ?? null,
      followUpDate: input.followUpDate || null,
      lastContactedAt: input.status === 'contacted' ? now : null,
      notes: input.note
        ? [
            {
              id: this.newId('ln'),
              authorId: actor.id,
              authorName: actor.fullName,
              content: input.note,
              createdAt: now,
            },
          ]
        : [],
      isSampleData: biz.isSampleData,
      createdAt: now,
      updatedAt: now,
    };

    this.state.leads.unshift(lead);
    if (agent) {
      this.createNotification({
        organizationId,
        userId: agent.id,
        type: 'lead_assigned',
        title: `Lead assigned: ${biz.name}`,
        message: `${actor.fullName} assigned ${biz.name} (${biz.city}) to you.`,
        relatedEntityType: 'lead',
        relatedEntityId: lead.id,
      });
    }

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'lead.saved',
      entityType: 'lead',
      entityId: lead.id,
      summary: `Saved ${biz.name} to leads (status: ${lead.status})`,
    });

    this.persist();
    return lead;
  }

  updateLead(
    organizationId: string,
    leadId: string,
    input: {
      status?: LeadStatus;
      assignedAgentId?: string | null;
      followUpDate?: string | null;
      note?: string;
    },
    actor: UserProfile,
  ): Lead | null {
    const lead = this.state.leads.find(
      (l) => l.id === leadId && l.organizationId === organizationId,
    );
    if (!lead) return null;

    if (actor.role === 'field_agent' && lead.assignedAgentId !== actor.id) {
      throw new Error('FORBIDDEN_LEAD_ACCESS');
    }

    const now = this.nowIso();

    if (input.status) {
      lead.status = input.status;
      if (input.status === 'contacted' || input.status === 'interested') {
        lead.lastContactedAt = now;
      }
    }

    if (input.assignedAgentId !== undefined) {
      if (actor.role === 'field_agent' && input.assignedAgentId !== lead.assignedAgentId) {
        throw new Error('FORBIDDEN_REASSIGNMENT');
      }
      if (input.assignedAgentId === null || input.assignedAgentId === '') {
        lead.assignedAgentId = null;
        lead.assignedAgentName = null;
      } else {
        const agent = this.state.users.find(
          (u) => u.id === input.assignedAgentId && u.organizationId === organizationId,
        );
        if (!agent) throw new Error('AGENT_NOT_FOUND');
        lead.assignedAgentId = agent.id;
        lead.assignedAgentName = agent.fullName;

        this.createNotification({
          organizationId,
          userId: agent.id,
          type: 'lead_assigned',
          title: `Lead assigned: ${lead.businessName}`,
          message: `${actor.fullName} assigned ${lead.businessName} (${lead.businessCity}) to you.`,
          relatedEntityType: 'lead',
          relatedEntityId: lead.id,
        });
      }
    }

    if (input.followUpDate !== undefined) {
      lead.followUpDate = input.followUpDate;
    }

    if (input.note && input.note.trim().length > 0) {
      lead.notes.unshift({
        id: this.newId('ln'),
        authorId: actor.id,
        authorName: actor.fullName,
        content: input.note.trim(),
        createdAt: now,
      });
    }

    lead.updatedAt = now;
    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: lead.id,
      summary: `Updated lead ${lead.businessName} (status: ${lead.status}${lead.assignedAgentName ? `, agent: ${lead.assignedAgentName}` : ''})`,
    });

    this.persist();
    return lead;
  }

  bulkUpdateLeads(
    organizationId: string,
    input: { leadIds: string[]; status?: LeadStatus; assignedAgentId?: string | null },
    actor: UserProfile,
  ): Lead[] {
    const updated: Lead[] = [];
    for (const id of input.leadIds) {
      const res = this.updateLead(
        organizationId,
        id,
        { status: input.status, assignedAgentId: input.assignedAgentId },
        actor,
      );
      if (res) updated.push(res);
    }
    return updated;
  }

  // --- Field Operations / Visits ---
  listVisits(organizationId: string, actor: UserProfile): VisitRecord[] {
    let visits = this.state.visits.filter((v) => v.organizationId === organizationId);
    if (actor.role === 'field_agent') {
      visits = visits.filter((v) => v.agentId === actor.id);
    }
    return visits.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createVisit(
    organizationId: string,
    input: {
      leadId: string;
      status: VisitStatus;
      scheduledFor?: string | null;
      notes?: string | null;
      installationReference?: string | null;
      latitude?: number | null;
      longitude?: number | null;
    },
    actor: UserProfile,
  ): VisitRecord {
    const lead = this.state.leads.find(
      (l) => l.id === input.leadId && l.organizationId === organizationId,
    );
    if (!lead) throw new Error('LEAD_NOT_FOUND');

    if (actor.role === 'field_agent' && lead.assignedAgentId && lead.assignedAgentId !== actor.id) {
      throw new Error('FORBIDDEN_LEAD_ACCESS');
    }

    const now = this.nowIso();
    const isCompletedVisit =
      input.status === 'visited' || input.status === 'installation_completed';
    const visit: VisitRecord = {
      id: this.newId('vis'),
      organizationId,
      leadId: lead.id,
      businessId: lead.businessId,
      businessName: lead.businessName,
      businessAddress: lead.businessAddress,
      businessCity: lead.businessCity,
      agentId: lead.assignedAgentId || actor.id,
      agentName: lead.assignedAgentName || actor.fullName,
      status: input.status,
      scheduledFor: input.scheduledFor || null,
      visitedAt: isCompletedVisit ? now : null,
      notes: input.notes?.trim() || null,
      installationReference: input.installationReference?.trim() || null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      isSampleData: false,
      createdAt: now,
      updatedAt: now,
    };

    this.state.visits.unshift(visit);

    // Sync lead status cleanly
    if (input.status === 'installation_completed') {
      lead.status = 'installation_completed';
    } else if (input.status === 'visited') {
      lead.status = 'visited';
    } else if (input.status === 'follow_up_required') {
      lead.status = 'follow_up_required';
    } else if (input.status === 'not_interested') {
      lead.status = 'not_interested';
    } else if (input.status === 'pending' && lead.status === 'new') {
      lead.status = 'visit_scheduled';
    }
    lead.updatedAt = now;

    this.createNotification({
      organizationId,
      userId: null,
      type: 'agent_activity',
      title: `Visit logged: ${lead.businessName}`,
      message: `${actor.fullName} recorded status "${input.status}" for ${lead.businessName}.`,
      relatedEntityType: 'visit',
      relatedEntityId: visit.id,
    });

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: `visit.${input.status}`,
      entityType: 'visit',
      entityId: visit.id,
      summary: `Logged visit for ${lead.businessName} (${input.status})`,
    });

    this.persist();
    return visit;
  }

  updateVisit(
    organizationId: string,
    visitId: string,
    input: {
      status?: VisitStatus;
      notes?: string | null;
      installationReference?: string | null;
      visitedAt?: string | null;
    },
    actor: UserProfile,
  ): VisitRecord | null {
    const visit = this.state.visits.find(
      (v) => v.id === visitId && v.organizationId === organizationId,
    );
    if (!visit) return null;

    if (actor.role === 'field_agent' && visit.agentId !== actor.id) {
      throw new Error('FORBIDDEN_VISIT_ACCESS');
    }

    const now = this.nowIso();
    if (input.status) {
      visit.status = input.status;
      if (
        (input.status === 'visited' || input.status === 'installation_completed') &&
        !visit.visitedAt
      ) {
        visit.visitedAt = input.visitedAt || now;
      }

      const lead = this.state.leads.find(
        (l) => l.id === visit.leadId && l.organizationId === organizationId,
      );
      if (lead) {
        if (input.status === 'installation_completed') lead.status = 'installation_completed';
        else if (input.status === 'visited') lead.status = 'visited';
        else if (input.status === 'follow_up_required') lead.status = 'follow_up_required';
        else if (input.status === 'not_interested') lead.status = 'not_interested';
        lead.updatedAt = now;
      }
    }

    if (input.notes !== undefined) visit.notes = input.notes;
    if (input.installationReference !== undefined) {
      visit.installationReference = input.installationReference;
    }
    visit.updatedAt = now;

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'visit.updated',
      entityType: 'visit',
      entityId: visit.id,
      summary: `Updated visit for ${visit.businessName} to "${visit.status}"`,
    });

    this.persist();
    return visit;
  }

  // --- Route Planning ---
  listRoutePlans(organizationId: string, actor: UserProfile): RoutePlan[] {
    let plans = this.state.routePlans.filter((p) => p.organizationId === organizationId);
    if (actor.role === 'field_agent') {
      plans = plans.filter((p) => p.agentId === actor.id);
    }
    return plans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createRoutePlan(
    organizationId: string,
    input: {
      name: string;
      plannedDate: string;
      agentId?: string;
      businessIds: string[];
      optimizationAvailable: boolean;
    },
    actor: UserProfile,
  ): RoutePlan {
    const targetAgentId =
      actor.role === 'field_agent' ? actor.id : input.agentId || actor.id;
    const agent = this.state.users.find(
      (u) => u.id === targetAgentId && u.organizationId === organizationId,
    );

    const now = this.nowIso();
    const planId = this.newId('route');

    const stops: RouteStop[] = [];
    let order = 1;
    for (const bizId of input.businessIds) {
      const biz = this.state.businesses.find(
        (b) => b.id === bizId && b.organizationId === organizationId,
      );
      if (!biz) continue;
      const lead = this.state.leads.find(
        (l) => l.businessId === biz.id && l.organizationId === organizationId,
      );
      stops.push({
        id: this.newId('rstop'),
        routePlanId: planId,
        stopOrder: order++,
        businessId: biz.id,
        leadId: lead?.id ?? null,
        businessName: biz.name,
        address: `${biz.address}, ${biz.city}`,
        latitude: biz.latitude,
        longitude: biz.longitude,
        coordinatesVerified: biz.coordinatesVerified,
        visitStatus: 'pending',
        notes: null,
      });
    }

    if (stops.length === 0) {
      throw new Error('NO_VALID_STOPS');
    }

    const plan: RoutePlan = {
      id: planId,
      organizationId,
      agentId: agent?.id || actor.id,
      agentName: agent?.fullName || actor.fullName,
      name: input.name.trim(),
      plannedDate: input.plannedDate,
      optimizationMode: input.optimizationAvailable ? 'provider_optimized' : 'manual_order',
      optimizationNote: input.optimizationAvailable
        ? 'Stop sequence optimized via configured route optimization provider.'
        : 'Manual stop sequence. Automated route optimization is unavailable because no optimization provider key is configured.',
      stops,
      createdAt: now,
      updatedAt: now,
    };

    this.state.routePlans.unshift(plan);
    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'route.created',
      entityType: 'route_plan',
      entityId: plan.id,
      summary: `Created route "${plan.name}" with ${stops.length} stop(s)`,
    });
    this.persist();
    return plan;
  }

  updateRouteStop(
    organizationId: string,
    planId: string,
    stopId: string,
    visitStatus: VisitStatus,
    actor: UserProfile,
  ): RoutePlan | null {
    const plan = this.state.routePlans.find(
      (p) => p.id === planId && p.organizationId === organizationId,
    );
    if (!plan) return null;
    if (actor.role === 'field_agent' && plan.agentId !== actor.id) {
      throw new Error('FORBIDDEN_ROUTE_ACCESS');
    }
    const stop = plan.stops.find((s) => s.id === stopId);
    if (!stop) return null;
    stop.visitStatus = visitStatus;
    plan.updatedAt = this.nowIso();
    this.persist();
    return plan;
  }

  reorderRouteStops(
    organizationId: string,
    planId: string,
    stopIdsInOrder: string[],
    actor: UserProfile,
  ): RoutePlan | null {
    const plan = this.state.routePlans.find(
      (p) => p.id === planId && p.organizationId === organizationId,
    );
    if (!plan) return null;
    if (actor.role === 'field_agent' && plan.agentId !== actor.id) {
      throw new Error('FORBIDDEN_ROUTE_ACCESS');
    }
    const map = new Map(plan.stops.map((s) => [s.id, s]));
    const reordered: RouteStop[] = [];
    let order = 1;
    for (const id of stopIdsInOrder) {
      const st = map.get(id);
      if (st) {
        reordered.push({ ...st, stopOrder: order++ });
        map.delete(id);
      }
    }
    for (const remaining of map.values()) {
      reordered.push({ ...remaining, stopOrder: order++ });
    }
    plan.stops = reordered;
    plan.updatedAt = this.nowIso();
    this.persist();
    return plan;
  }

  // --- Email Campaigns & Compliance ---
  listCampaigns(organizationId: string): EmailCampaign[] {
    return this.state.campaigns
      .filter((c) => c.organizationId === organizationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getCampaignDetail(
    organizationId: string,
    campaignId: string,
  ): { campaign: EmailCampaign; recipients: EmailRecipientRecord[] } | null {
    const campaign = this.state.campaigns.find(
      (c) => c.id === campaignId && c.organizationId === organizationId,
    );
    if (!campaign) return null;
    const recipients = this.state.campaignRecipients.filter((r) => r.campaignId === campaignId);
    return { campaign, recipients };
  }

  createCampaign(
    organizationId: string,
    input: {
      name: string;
      subject: string;
      bodyTemplate: string;
      targetCategories: string[];
      targetCities: string[];
      recipientBusinessIds?: string[];
      consentConfirmed: boolean;
      lawfulSourceNote: string;
      scheduledFor?: string | null;
      aiAssisted?: boolean;
    },
    actor: UserProfile,
  ): { campaign: EmailCampaign; recipients: EmailRecipientRecord[] } {
    if (!input.consentConfirmed) {
      throw new Error('CONSENT_CONFIRMATION_REQUIRED');
    }

    const unsubscribedSet = new Set(
      this.state.unsubscribes
        .filter((u) => u.organizationId === organizationId)
        .map((u) => u.email.toLowerCase()),
    );

    const eligibleBusinesses = this.state.businesses.filter((b) => {
      if (b.organizationId !== organizationId) return false;
      if (!b.email) return false;
      if (input.recipientBusinessIds?.length) {
        return input.recipientBusinessIds.includes(b.id);
      }
      const catMatch =
        input.targetCategories.length === 0 ||
        input.targetCategories.some((c) => c.toLowerCase() === b.category.toLowerCase());
      const cityMatch =
        input.targetCities.length === 0 ||
        input.targetCities.some((c) => c.toLowerCase() === b.city.toLowerCase());
      return catMatch && cityMatch;
    });

    const now = this.nowIso();
    const campaignId = this.newId('camp');
    const seenEmails = new Set<string>();
    const recipients: EmailRecipientRecord[] = [];

    for (const biz of eligibleBusinesses) {
      const email = biz.email!.trim().toLowerCase();
      if (seenEmails.has(email)) {
        continue;
      }
      seenEmails.add(email);
      const lead = this.state.leads.find(
        (l) => l.businessId === biz.id && l.organizationId === organizationId,
      );
      const suppressed = unsubscribedSet.has(email);
      recipients.push({
        id: this.newId('crec'),
        campaignId,
        leadId: lead?.id ?? null,
        businessId: biz.id,
        businessName: biz.name,
        email,
        status: suppressed ? 'suppressed' : 'pending',
        sentAt: null,
        errorMessage: suppressed ? 'Email is on organization unsubscribe suppression list' : null,
      });
    }

    const campaign: EmailCampaign = {
      id: campaignId,
      organizationId,
      name: input.name.trim(),
      subject: input.subject.trim(),
      bodyTemplate: input.bodyTemplate,
      targetCategories: input.targetCategories,
      targetCities: input.targetCities,
      status: 'pending_approval',
      consentConfirmed: true,
      lawfulSourceNote: input.lawfulSourceNote.trim(),
      approvedBy: null,
      approvedAt: null,
      scheduledFor: input.scheduledFor || null,
      sentAt: null,
      providerUsed: 'none',
      recipientCount: recipients.filter((r) => r.status !== 'suppressed').length,
      deliveredCount: 0,
      bouncedCount: 0,
      replyCount: 0,
      unsubscribedCount: 0,
      aiAssisted: Boolean(input.aiAssisted),
      isSampleData: false,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };

    this.state.campaigns.unshift(campaign);
    this.state.campaignRecipients.push(...recipients);

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.created',
      entityType: 'email_campaign',
      entityId: campaign.id,
      summary: `Created email campaign "${campaign.name}" (${campaign.recipientCount} active recipient(s)) awaiting explicit approval`,
    });

    this.persist();
    return { campaign, recipients };
  }

  approveCampaign(
    organizationId: string,
    campaignId: string,
    actor: UserProfile,
  ): EmailCampaign | null {
    const campaign = this.state.campaigns.find(
      (c) => c.id === campaignId && c.organizationId === organizationId,
    );
    if (!campaign) return null;

    if (!campaign.consentConfirmed) {
      throw new Error('CONSENT_CONFIRMATION_REQUIRED');
    }

    const now = this.nowIso();
    campaign.status = 'approved';
    campaign.approvedBy = actor.id;
    campaign.approvedAt = now;
    campaign.updatedAt = now;

    this.createNotification({
      organizationId,
      userId: null,
      type: 'campaign_result',
      title: `Campaign approved: ${campaign.name}`,
      message: `${actor.fullName} approved campaign "${campaign.name}". Ready for provider dispatch.`,
      relatedEntityType: 'campaign',
      relatedEntityId: campaign.id,
    });

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.approved',
      entityType: 'email_campaign',
      entityId: campaign.id,
      summary: `Explicitly approved email campaign "${campaign.name}"`,
    });

    this.persist();
    return campaign;
  }

  isEmailUnsubscribed(organizationId: string, email: string): boolean {
    const norm = email.trim().toLowerCase();
    return this.state.unsubscribes.some(
      (u) => u.organizationId === organizationId && u.email === norm,
    );
  }

  beginCampaignDispatch(
    organizationId: string,
    campaignId: string,
  ): { campaign: EmailCampaign; pendingRecipients: EmailRecipientRecord[] } {
    const campaign = this.state.campaigns.find(
      (c) => c.id === campaignId && c.organizationId === organizationId,
    );
    if (!campaign) {
      throw new Error('CAMPAIGN_NOT_FOUND');
    }
    if (campaign.status === 'sending' || campaign.status === 'sent') {
      throw new Error('CAMPAIGN_ALREADY_DISPATCHING_OR_SENT');
    }
    if (campaign.status !== 'approved') {
      throw new Error('CAMPAIGN_APPROVAL_REQUIRED');
    }
    if (!campaign.consentConfirmed) {
      throw new Error('CONSENT_CONFIRMATION_REQUIRED');
    }

    campaign.status = 'sending';
    campaign.updatedAt = this.nowIso();
    this.persist();

    const pendingRecipients = this.state.campaignRecipients.filter(
      (r) => r.campaignId === campaignId && r.status === 'pending',
    );
    return { campaign, pendingRecipients };
  }

  revertCampaignDispatchLock(organizationId: string, campaignId: string): void {
    const campaign = this.state.campaigns.find(
      (c) => c.id === campaignId && c.organizationId === organizationId,
    );
    if (campaign && campaign.status === 'sending') {
      campaign.status = 'approved';
      campaign.updatedAt = this.nowIso();
      this.persist();
    }
  }

  finalizeCampaignDispatch(
    organizationId: string,
    campaignId: string,
    providerUsed: 'resend' | 'ses',
    results: Array<{
      recipientId: string;
      success: boolean;
      suppressed?: boolean;
      error?: string;
    }>,
    actor: UserProfile,
  ): EmailCampaign | null {
    const campaign = this.state.campaigns.find(
      (c) => c.id === campaignId && c.organizationId === organizationId,
    );
    if (!campaign) return null;

    const now = this.nowIso();
    let delivered = 0;
    let bounced = 0;

    for (const item of results) {
      const rec = this.state.campaignRecipients.find((r) => r.id === item.recipientId);
      if (!rec) continue;
      if (item.suppressed) {
        rec.status = 'suppressed';
        rec.errorMessage = item.error || 'Email is on organization unsubscribe suppression list';
      } else if (item.success) {
        rec.status = 'sent';
        rec.sentAt = now;
        delivered += 1;
      } else {
        rec.status = 'failed';
        rec.errorMessage = item.error || 'Provider delivery error';
        bounced += 1;
      }
    }

    campaign.providerUsed = providerUsed;
    campaign.deliveredCount += delivered;
    campaign.bouncedCount += bounced;
    campaign.status = delivered > 0 ? 'sent' : 'failed';
    campaign.sentAt = delivered > 0 ? now : null;
    campaign.updatedAt = now;

    this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.dispatched',
      entityType: 'email_campaign',
      entityId: campaign.id,
      summary: `Dispatched campaign "${campaign.name}" via ${providerUsed} (${delivered} sent, ${bounced} failed)`,
    });

    this.persist();
    return campaign;
  }

  listUnsubscribes(organizationId: string): UnsubscribeRecord[] {
    return this.state.unsubscribes.filter((u) => u.organizationId === organizationId);
  }

  addUnsubscribe(
    organizationId: string,
    email: string,
    reason?: string,
  ): UnsubscribeRecord {
    const norm = email.trim().toLowerCase();
    const existing = this.state.unsubscribes.find(
      (u) => u.organizationId === organizationId && u.email === norm,
    );
    if (existing) return existing;

    const rec: UnsubscribeRecord = {
      id: this.newId('unsub'),
      organizationId,
      email: norm,
      reason: reason?.trim() || 'Recipient opted out',
      unsubscribedAt: this.nowIso(),
    };
    this.state.unsubscribes.unshift(rec);

    // Suppress any pending campaign recipients for this email
    for (const r of this.state.campaignRecipients) {
      if (r.email.toLowerCase() === norm && r.status === 'pending') {
        r.status = 'unsubscribed';
      }
    }

    this.persist();
    return rec;
  }

  // --- Notifications ---
  listNotifications(organizationId: string, userId: string): AppNotification[] {
    return this.state.notifications
      .filter(
        (n) =>
          n.organizationId === organizationId &&
          (n.userId === null || n.userId === userId),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  createNotification(input: {
    organizationId: string;
    userId: string | null;
    type: NotificationType;
    title: string;
    message: string;
    relatedEntityType?: 'business' | 'lead' | 'visit' | 'campaign' | 'radar' | null;
    relatedEntityId?: string | null;
  }): AppNotification {
    const notif: AppNotification = {
      id: this.newId('notif'),
      organizationId: input.organizationId,
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      relatedEntityType: input.relatedEntityType ?? null,
      relatedEntityId: input.relatedEntityId ?? null,
      isRead: false,
      createdAt: this.nowIso(),
    };
    this.state.notifications.unshift(notif);
    return notif;
  }

  markNotificationRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): AppNotification | null {
    const notif = this.state.notifications.find(
      (n) =>
        n.id === notificationId &&
        n.organizationId === organizationId &&
        (n.userId === null || n.userId === userId),
    );
    if (!notif) return null;
    notif.isRead = true;
    this.persist();
    return notif;
  }

  markAllNotificationsRead(organizationId: string, userId: string): number {
    let count = 0;
    for (const n of this.state.notifications) {
      if (
        n.organizationId === organizationId &&
        (n.userId === null || n.userId === userId) &&
        !n.isRead
      ) {
        n.isRead = true;
        count += 1;
      }
    }
    this.persist();
    return count;
  }

  // --- Activity Logs ---
  appendActivityLog(input: Omit<ActivityLog, 'id' | 'createdAt'>): ActivityLog {
    const entry: ActivityLog = {
      ...input,
      id: this.newId('act'),
      createdAt: this.nowIso(),
    };
    this.state.activityLogs.unshift(entry);
    if (this.state.activityLogs.length > 500) {
      this.state.activityLogs.length = 500;
    }
    return entry;
  }

  listActivityLogs(organizationId: string, actorRole: UserRole): ActivityLog[] {
    if (actorRole === 'super_admin') {
      return [...this.state.activityLogs];
    }
    return this.state.activityLogs.filter((a) => a.organizationId === organizationId);
  }

  // --- Dashboard & Analytics (computed directly from stored records) ---
  getDashboardSummary(organizationId: string, actor: UserProfile): DashboardSummary {
    const orgBusinesses = this.state.businesses.filter((b) => b.organizationId === organizationId);
    const orgLeads = this.listLeads(organizationId, actor);
    const orgVisits = this.listVisits(organizationId, actor);
    const orgCampaigns = this.state.campaigns.filter((c) => c.organizationId === organizationId);
    const orgEvents = this.listDiscoveryEvents(organizationId);
    const orgLogs = this.listActivityLogs(organizationId, actor.role);

    const categoryMap = new Map<string, number>();
    for (const biz of orgBusinesses) {
      categoryMap.set(biz.category, (categoryMap.get(biz.category) || 0) + 1);
    }

    const dayBuckets = new Map<string, number>();
    for (const biz of orgBusinesses) {
      const label = biz.discoveryDate.slice(0, 10);
      dayBuckets.set(label, (dayBuckets.get(label) || 0) + 1);
    }

    const discoveryTrend = Array.from(dayBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-7)
      .map(([label, count]) => ({ label, count }));

    return {
      isSampleDataIncluded: orgBusinesses.some((b) => b.isSampleData),
      metrics: {
        totalBusinesses: orgBusinesses.length,
        newlyDiscoveredBusinesses: orgBusinesses.filter((b) => b.isNewBusiness).length,
        businessesWithEmail: orgBusinesses.filter((b) => Boolean(b.email)).length,
        totalSavedLeads: orgLeads.length,
        pendingVisits: orgVisits.filter(
          (v) => v.status === 'pending' || v.status === 'on_the_way',
        ).length,
        completedVisits: orgVisits.filter(
          (v) => v.status === 'visited' || v.status === 'installation_completed',
        ).length,
        activeEmailCampaigns: orgCampaigns.filter((c) =>
          ['approved', 'scheduled', 'sending', 'sent'].includes(c.status),
        ).length,
        convertedLeads: orgLeads.filter(
          (l) => l.status === 'converted' || l.status === 'installation_completed',
        ).length,
        installationsCompleted:
          orgLeads.filter((l) => l.status === 'installation_completed').length,
      },
      recentDiscoveries: orgEvents.slice(0, 5),
      recentActivity: orgLogs.slice(0, 6),
      discoveryTrend,
      categoryBreakdown: Array.from(categoryMap.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  getAnalyticsReport(organizationId: string): AnalyticsReport {
    const orgBusinesses = this.state.businesses.filter((b) => b.organizationId === organizationId);
    const orgLeads = this.state.leads.filter((l) => l.organizationId === organizationId);
    const orgVisits = this.state.visits.filter((v) => v.organizationId === organizationId);
    const orgCampaigns = this.state.campaigns.filter((c) => c.organizationId === organizationId);
    const orgAgents = this.listAgentsForOrganization(organizationId);

    const areaMap = new Map<string, number>();
    const catMap = new Map<string, number>();
    const periodMap = new Map<string, { newBusinesses: number; confirmedOpen: number }>();

    for (const b of orgBusinesses) {
      const areaKey = `${b.city}, ${b.state}`;
      areaMap.set(areaKey, (areaMap.get(areaKey) || 0) + 1);
      catMap.set(b.category, (catMap.get(b.category) || 0) + 1);

      const period = b.discoveryDate.slice(0, 10);
      const curr = periodMap.get(period) || { newBusinesses: 0, confirmedOpen: 0 };
      if (b.isNewBusiness) curr.newBusinesses += 1;
      if (b.discoveryState === 'confirmed_physically_open') curr.confirmedOpen += 1;
      periodMap.set(period, curr);
    }

    const contactedStatuses: LeadStatus[] = [
      'contacted',
      'interested',
      'visit_scheduled',
      'visited',
      'converted',
      'installation_completed',
    ];

    return {
      isSampleDataIncluded: orgBusinesses.some((b) => b.isSampleData),
      businessesByArea: Array.from(areaMap.entries())
        .map(([area, count]) => ({ area, count }))
        .sort((a, b) => b.count - a.count),
      businessesByCategory: Array.from(catMap.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
      discoveriesOverTime: Array.from(periodMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, vals]) => ({ period, ...vals })),
      funnel: {
        discovered: orgBusinesses.length,
        leadsSaved: orgLeads.length,
        contacted: orgLeads.filter((l) => contactedStatuses.includes(l.status)).length,
        visited: orgVisits.filter(
          (v) => v.status === 'visited' || v.status === 'installation_completed',
        ).length,
        converted: orgLeads.filter(
          (l) => l.status === 'converted' || l.status === 'installation_completed',
        ).length,
        installationsCompleted: orgLeads.filter((l) => l.status === 'installation_completed').length,
      },
      emailPerformance: {
        totalCampaigns: orgCampaigns.length,
        totalRecipients: orgCampaigns.reduce((sum, c) => sum + c.recipientCount, 0),
        delivered: orgCampaigns.reduce((sum, c) => sum + c.deliveredCount, 0),
        bounced: orgCampaigns.reduce((sum, c) => sum + c.bouncedCount, 0),
        replied: orgCampaigns.reduce((sum, c) => sum + c.replyCount, 0),
        unsubscribed: orgCampaigns.reduce((sum, c) => sum + c.unsubscribedCount, 0),
      },
      agentPerformance: orgAgents.map((agent) => {
        const agentLeads = orgLeads.filter((l) => l.assignedAgentId === agent.id);
        const agentVisits = orgVisits.filter((v) => v.agentId === agent.id);
        return {
          agentId: agent.id,
          agentName: agent.fullName,
          assignedLeads: agentLeads.length,
          visitsCompleted: agentVisits.filter(
            (v) => v.status === 'visited' || v.status === 'installation_completed',
          ).length,
          installationsCompleted: agentVisits.filter(
            (v) => v.status === 'installation_completed',
          ).length,
          conversions: agentLeads.filter(
            (l) => l.status === 'converted' || l.status === 'installation_completed',
          ).length,
        };
      }),
    };
  }
}
