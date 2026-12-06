import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  ActivityLog,
  AnalyticsReport,
  AppNotification,
  Business,
  BusinessCategory,
  BusinessSource,
  BusinessWithOperationalContext,
  DashboardSummary,
  DiscoveryEvent,
  DiscoveryState,
  EmailCampaign,
  EmailRecipientRecord,
  GooglePlaceReference,
  Lead,
  LeadNote,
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
  detectDuplicateBusiness,
  haversineDistanceKm,
  normalizeBusinessText,
} from '../integrations/discovery/duplicateDetector.js';
import {
  GOOGLE_COORDINATE_CACHE_MAX_DAYS,
  GOOGLE_COORDINATE_CACHE_MAX_MS,
  isGooglePlacesRecord,
} from '../integrations/discovery/googlePlacesAdapter.js';
import type {
  BulkLeadUpdateInput,
  BusinessSearchFilters,
  CreateBusinessInput,
  CreateCampaignInput,
  CreateMonitoredAreaInput,
  CreateRoutePlanInput,
  CreateVisitInput,
  DispatchResultInput,
  LeadFilters,
  RadarDiscoveredEventInput,
  RegisterUserInput,
  SamadhanRepository,
  SaveLeadInput,
  UpdateLeadInput,
  UpdateVisitInput,
  UpsertGooglePlaceReferenceInput,
} from './repository.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertNoDbError(error: { message: string; code?: string } | null, context: string): void {
  if (error) {
    throw new Error(`SUPABASE_DB_ERROR (${context}): ${error.message}`);
  }
}

export class SupabasePostgresRepository implements SamadhanRepository {
  readonly mode = 'supabase' as const;
  private readonly fallbackPlaceRefs = new Map<string, GooglePlaceReference>();

  constructor(
    private readonly admin: SupabaseClient,
    private readonly anon: SupabaseClient | null,
  ) {}

  // --- Helpers ---
  private mapOrganization(row: Record<string, unknown>): Organization {
    return {
      id: String(row.id),
      name: String(row.name),
      slug: String(row.slug),
      industryFocus: String(row.industry_focus || 'Universal Commercial'),
      country: String(row.country || 'India'),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapBusiness(row: Record<string, unknown>): Business {
    const sourceName = String(row.source_name || '');
    const discoveryDate = String(row.discovery_date);
    const isLegacyGoogle = isGooglePlacesRecord({ sourceName });
    const expiredLegacyCoords =
      isLegacyGoogle &&
      Date.now() - new Date(discoveryDate).getTime() > GOOGLE_COORDINATE_CACHE_MAX_MS;

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      name: String(row.name),
      normalizedName: String(row.normalized_name),
      category: String(row.category_name),
      isCustomCategory: Boolean(row.is_custom_category),
      address: String(row.address),
      locality: String(row.locality || ''),
      district: String(row.district || ''),
      city: String(row.city),
      state: String(row.state),
      country: String(row.country),
      postalCode: (row.postal_code as string | null) ?? null,
      latitude: !expiredLegacyCoords && row.latitude != null ? Number(row.latitude) : null,
      longitude: !expiredLegacyCoords && row.longitude != null ? Number(row.longitude) : null,
      coordinatesVerified: !expiredLegacyCoords && Boolean(row.coordinates_verified),
      phone: (row.phone as string | null) ?? null,
      email: (row.email as string | null) ?? null,
      website: (row.website as string | null) ?? null,
      sourceId: String(row.source_id || ''),
      sourceName,
      sourceReferenceUrl: (row.source_reference_url as string | null) ?? null,
      externalPlaceId: (row.external_place_id as string | null) ?? null,
      discoveryDate,
      lastVerificationDate: String(row.last_verification_date),
      discoveryState: row.discovery_state as DiscoveryState,
      contactVerificationStatus:
        (row.contact_verification_status as Business['contactVerificationStatus']) || 'unverified',
      isNewBusiness: Boolean(row.is_new_business),
      isSampleData: Boolean(row.is_sample_data),
      notes: (row.notes as string | null) ?? null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private async resolveProfileWithMembership(profileRow: Record<string, unknown>): Promise<UserProfile | null> {
    const profileId = String(profileRow.id);
    const defaultOrgId = profileRow.default_organization_id as string | null;

    let memberQuery = this.admin
      .from('organization_members')
      .select('organization_id, role_key, assigned_areas, is_active, organizations(id, name)')
      .eq('profile_id', profileId)
      .eq('is_active', true);

    if (defaultOrgId) {
      memberQuery = memberQuery.eq('organization_id', defaultOrgId);
    }

    const { data: memberRows, error: memberErr } = await memberQuery.limit(1);
    assertNoDbError(memberErr, 'resolveProfileWithMembership');

    let member = memberRows?.[0] as Record<string, unknown> | undefined;
    if (!member && defaultOrgId) {
      const { data: fallbackRows, error: fbErr } = await this.admin
        .from('organization_members')
        .select('organization_id, role_key, assigned_areas, is_active, organizations(id, name)')
        .eq('profile_id', profileId)
        .eq('is_active', true)
        .limit(1);
      assertNoDbError(fbErr, 'resolveProfileWithMembership_fallback');
      member = fallbackRows?.[0] as Record<string, unknown> | undefined;
    }

    if (!member) {
      return null;
    }

    const orgNested = member.organizations as { id?: string; name?: string } | null;
    const isSuper = Boolean(profileRow.is_super_admin);

    return {
      id: profileId,
      email: String(profileRow.email),
      fullName: String(profileRow.full_name),
      phone: (profileRow.phone as string | null) ?? null,
      role: isSuper ? 'super_admin' : (String(member.role_key) as UserRole),
      organizationId: String(member.organization_id),
      organizationName: String(orgNested?.name || 'Organization'),
      assignedAreas: Array.isArray(member.assigned_areas)
        ? (member.assigned_areas as string[])
        : [],
      isActive: Boolean(profileRow.is_active) && Boolean(member.is_active),
      createdAt: String(profileRow.created_at),
      updatedAt: String(profileRow.updated_at),
    };
  }

  private async appendActivityLog(input: {
    organizationId: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
  }): Promise<void> {
    const { error } = await this.admin.from('activity_logs').insert({
      organization_id: input.organizationId,
      actor_id: UUID_REGEX.test(input.actorId) ? input.actorId : null,
      actor_name: input.actorName,
      actor_role: input.actorRole,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId,
      summary: input.summary,
    });
    assertNoDbError(error, 'appendActivityLog');
  }

  private async createNotification(input: {
    organizationId: string;
    userId: string | null;
    type: NotificationType;
    title: string;
    message: string;
    relatedEntityType?: 'business' | 'lead' | 'visit' | 'campaign' | 'radar' | null;
    relatedEntityId?: string | null;
  }): Promise<void> {
    const validEntityId =
      input.relatedEntityId && UUID_REGEX.test(input.relatedEntityId)
        ? input.relatedEntityId
        : null;
    const { error } = await this.admin.from('notifications').insert({
      organization_id: input.organizationId,
      user_id: input.userId && UUID_REGEX.test(input.userId) ? input.userId : null,
      type: input.type,
      title: input.title,
      message: input.message,
      related_entity_type: input.relatedEntityType ?? null,
      related_entity_id: validEntityId,
      is_read: false,
    });
    assertNoDbError(error, 'createNotification');
  }

  // --- Auth & Members ---
  async findUserById(id: string): Promise<UserProfile | null> {
    if (!UUID_REGEX.test(id)) return null;
    const { data, error } = await this.admin
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    assertNoDbError(error, 'findUserById');
    if (!data) return null;
    return this.resolveProfileWithMembership(data as Record<string, unknown>);
  }

  async findUserByEmail(email: string): Promise<UserProfile | null> {
    const normalized = email.trim().toLowerCase();
    const { data, error } = await this.admin
      .from('profiles')
      .select('*')
      .eq('email', normalized)
      .maybeSingle();
    assertNoDbError(error, 'findUserByEmail');
    if (!data) return null;
    return this.resolveProfileWithMembership(data as Record<string, unknown>);
  }

  async authenticateWithPassword(
    email: string,
    password: string,
  ): Promise<{ user: UserProfile; token?: string } | null> {
    if (!this.anon) {
      throw new Error('SUPABASE_ANON_KEY is required for password authentication.');
    }
    const normalized = email.trim().toLowerCase();
    const { data, error } = await this.anon.auth.signInWithPassword({
      email: normalized,
      password,
    });
    if (error || !data.user || !data.session) {
      return null;
    }
    const profile = await this.findUserById(data.user.id);
    if (!profile || !profile.isActive) return null;
    return { user: profile, token: data.session.access_token };
  }

  async registerUser(
    input: RegisterUserInput,
  ): Promise<{ user: UserProfile; organization: Organization; token?: string }> {
    const emailNorm = input.email.trim().toLowerCase();
    const orgNameTrimmed = input.organizationName.trim();

    const [{ data: existingProfile, error: profCheckErr }, { data: existingOrgs, error: orgCheckErr }, { data: roleRow, error: roleErr }] =
      await Promise.all([
        this.admin.from('profiles').select('id').eq('email', emailNorm).maybeSingle(),
        this.admin.from('organizations').select('id, name'),
        this.admin.from('roles').select('id').eq('key', 'organization_admin').single(),
      ]);
    assertNoDbError(profCheckErr, 'registerUser_checkEmail');
    if (existingProfile) {
      throw new Error('EMAIL_ALREADY_EXISTS');
    }
    assertNoDbError(orgCheckErr, 'registerUser_checkOrg');
    if (
      (existingOrgs ?? []).some(
        (o) => String((o as { name: string }).name).toLowerCase() === orgNameTrimmed.toLowerCase(),
      )
    ) {
      throw new Error('ORGANIZATION_ALREADY_EXISTS');
    }
    assertNoDbError(roleErr, 'registerUser_roleLookup');
    const roleId = String((roleRow as { id: string }).id);

    // 1. Create Supabase Auth user
    const { data: authCreated, error: authCreateErr } = await this.admin.auth.admin.createUser({
      email: emailNorm,
      password: input.password,
      email_confirm: true,
      user_metadata: { full_name: input.fullName.trim() },
    });
    if (authCreateErr || !authCreated.user) {
      if (authCreateErr?.message?.toLowerCase().includes('already')) {
        throw new Error('EMAIL_ALREADY_EXISTS');
      }
      throw new Error(`SUPABASE_AUTH_ERROR: ${authCreateErr?.message || 'Unable to create auth user'}`);
    }

    const userId = authCreated.user.id;
    let orgId: string | null = null;

    try {
      const slugBase =
        orgNameTrimmed
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'organization';
      const slug = `${slugBase}-${crypto.randomUUID().slice(0, 6)}`;

      const { data: orgRow, error: orgInsErr } = await this.admin
        .from('organizations')
        .insert({
          name: orgNameTrimmed,
          slug,
          industry_focus: 'Universal Commercial',
          country: 'India',
        })
        .select('*')
        .single();
      if (orgInsErr?.code === '23505') {
        throw new Error('ORGANIZATION_ALREADY_EXISTS');
      }
      assertNoDbError(orgInsErr, 'registerUser_insertOrg');
      orgId = String((orgRow as { id: string }).id);

      const { error: profInsErr } = await this.admin.from('profiles').insert({
        id: userId,
        email: emailNorm,
        full_name: input.fullName.trim(),
        phone: input.phone?.trim() || null,
        default_organization_id: orgId,
        is_super_admin: false,
        is_active: true,
      });
      assertNoDbError(profInsErr, 'registerUser_insertProfile');

      const { error: memInsErr } = await this.admin.from('organization_members').insert({
        organization_id: orgId,
        profile_id: userId,
        role_id: roleId,
        role_key: 'organization_admin',
        assigned_areas: [],
        is_active: true,
      });
      assertNoDbError(memInsErr, 'registerUser_insertMember');

      const organization = this.mapOrganization(orgRow as Record<string, unknown>);
      const userProfile = await this.findUserById(userId);
      if (!userProfile) {
        throw new Error('Failed to load newly created user profile');
      }

      await this.appendActivityLog({
        organizationId: organization.id,
        actorId: userProfile.id,
        actorName: userProfile.fullName,
        actorRole: userProfile.role,
        action: 'user.registered',
        entityType: 'user',
        entityId: userProfile.id,
        summary: `${userProfile.fullName} registered under ${organization.name} as organization_admin`,
      });

      let token: string | undefined;
      if (this.anon) {
        const { data: sessionData } = await this.anon.auth.signInWithPassword({
          email: emailNorm,
          password: input.password,
        });
        token = sessionData.session?.access_token;
      }

      return { user: userProfile, organization, token };
    } catch (err) {
      // Compensating cleanup on partial failure
      if (orgId) {
        await this.admin.from('organizations').delete().eq('id', orgId);
      }
      await this.admin.from('profiles').delete().eq('id', userId);
      await this.admin.auth.admin.deleteUser(userId);
      throw err;
    }
  }

  async listOrganizations(actor: UserProfile): Promise<Organization[]> {
    let query = this.admin.from('organizations').select('*').order('created_at', { ascending: false });
    if (actor.role !== 'super_admin') {
      query = query.eq('id', actor.organizationId);
    }
    const { data, error } = await query;
    assertNoDbError(error, 'listOrganizations');
    return (data ?? []).map((r) => this.mapOrganization(r as Record<string, unknown>));
  }

  async listUsersForOrganization(
    organizationId: string,
    actorRole: UserRole,
  ): Promise<UserProfile[]> {
    let query = this.admin
      .from('organization_members')
      .select(
        'organization_id, role_key, assigned_areas, is_active, organizations(name), profiles!inner(*)',
      );
    if (actorRole !== 'super_admin') {
      query = query.eq('organization_id', organizationId);
    }
    const { data, error } = await query;
    assertNoDbError(error, 'listUsersForOrganization');

    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      const p = r.profiles as Record<string, unknown>;
      const org = r.organizations as { name?: string } | null;
      return {
        id: String(p.id),
        email: String(p.email),
        fullName: String(p.full_name),
        phone: (p.phone as string | null) ?? null,
        role: p.is_super_admin ? 'super_admin' : (String(r.role_key) as UserRole),
        organizationId: String(r.organization_id),
        organizationName: String(org?.name || ''),
        assignedAreas: Array.isArray(r.assigned_areas) ? (r.assigned_areas as string[]) : [],
        isActive: Boolean(p.is_active) && Boolean(r.is_active),
        createdAt: String(p.created_at),
        updatedAt: String(p.updated_at),
      };
    });
  }

  async listAgentsForOrganization(organizationId: string): Promise<UserProfile[]> {
    const members = await this.listUsersForOrganization(organizationId, 'organization_admin');
    return members.filter((m) => m.role === 'field_agent' && m.isActive);
  }

  async updateMemberRoleAndAreas(
    organizationId: string,
    targetUserId: string,
    updates: { role?: UserRole; assignedAreas?: string[]; isActive?: boolean },
    actor: UserProfile,
  ): Promise<UserProfile | null> {
    if (!UUID_REGEX.test(targetUserId)) return null;

    let memQuery = this.admin
      .from('organization_members')
      .select('id, organization_id, profile_id, role_key, assigned_areas, is_active')
      .eq('profile_id', targetUserId);
    if (actor.role !== 'super_admin') {
      memQuery = memQuery.eq('organization_id', organizationId);
    }
    const { data: memberRow, error: memErr } = await memQuery.maybeSingle();
    assertNoDbError(memErr, 'updateMemberRoleAndAreas_find');
    if (!memberRow) {
      // Check if user exists in another org to enforce explicit cross-org 403
      const { data: anyProf } = await this.admin
        .from('profiles')
        .select('id')
        .eq('id', targetUserId)
        .maybeSingle();
      if (anyProf && actor.role !== 'super_admin') {
        throw new Error('FORBIDDEN_CROSS_ORG');
      }
      return null;
    }

    const memberOrgId = String((memberRow as { organization_id: string }).organization_id);
    if (actor.role !== 'super_admin' && memberOrgId !== organizationId) {
      throw new Error('FORBIDDEN_CROSS_ORG');
    }

    if (updates.role === 'super_admin' && actor.role !== 'super_admin') {
      throw new Error('FORBIDDEN_SUPER_ADMIN_ESCALATION');
    }
    if (updates.isActive === false && targetUserId === actor.id) {
      throw new Error('FORBIDDEN_SELF_DEACTIVATION');
    }

    const memberPatch: Record<string, unknown> = {};
    if (updates.role) {
      const { data: roleRow, error: roleErr } = await this.admin
        .from('roles')
        .select('id')
        .eq('key', updates.role)
        .single();
      assertNoDbError(roleErr, 'updateMemberRoleAndAreas_roleLookup');
      memberPatch.role_id = (roleRow as { id: string }).id;
      memberPatch.role_key = updates.role;
    }
    if (updates.assignedAreas) {
      memberPatch.assigned_areas = updates.assignedAreas;
    }
    if (typeof updates.isActive === 'boolean') {
      memberPatch.is_active = updates.isActive;
    }

    if (Object.keys(memberPatch).length > 0) {
      const { error: updErr } = await this.admin
        .from('organization_members')
        .update(memberPatch)
        .eq('id', (memberRow as { id: string }).id);
      assertNoDbError(updErr, 'updateMemberRoleAndAreas_update');
    }

    if (updates.role === 'super_admin' && actor.role === 'super_admin') {
      await this.admin
        .from('profiles')
        .update({ is_super_admin: true })
        .eq('id', targetUserId);
    } else if (updates.role && actor.role === 'super_admin') {
      await this.admin
        .from('profiles')
        .update({ is_super_admin: false })
        .eq('id', targetUserId);
    }

    const updated = await this.findUserById(targetUserId);
    if (updated) {
      await this.appendActivityLog({
        organizationId: memberOrgId,
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'member.updated',
        entityType: 'user',
        entityId: updated.id,
        summary: `Updated member ${updated.fullName} (role: ${updated.role})`,
      });
    }
    return updated;
  }

  // --- Categories & Sources ---
  async listCategories(organizationId: string): Promise<BusinessCategory[]> {
    const { data, error } = await this.admin
      .from('business_categories')
      .select('*')
      .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
      .order('name', { ascending: true });
    assertNoDbError(error, 'listCategories');
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        name: String(r.name),
        slug: String(r.slug),
        isCustom: Boolean(r.is_custom),
        organizationId: (r.organization_id as string | null) ?? null,
      };
    });
  }

  async addCustomCategory(organizationId: string, name: string): Promise<BusinessCategory> {
    const trimmed = name.trim();
    const slug = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    const existingList = await this.listCategories(organizationId);
    const existing = existingList.find((c) => c.slug === slug);
    if (existing) return existing;

    const { data, error } = await this.admin
      .from('business_categories')
      .insert({
        organization_id: organizationId,
        name: trimmed,
        slug,
        is_custom: true,
      })
      .select('*')
      .single();
    assertNoDbError(error, 'addCustomCategory');
    const r = data as Record<string, unknown>;
    return {
      id: String(r.id),
      name: String(r.name),
      slug: String(r.slug),
      isCustom: Boolean(r.is_custom),
      organizationId: (r.organization_id as string | null) ?? null,
    };
  }

  async listSources(): Promise<BusinessSource[]> {
    const { data, error } = await this.admin
      .from('business_sources')
      .select('*')
      .eq('is_active', true);
    assertNoDbError(error, 'listSources');
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        key: String(r.key),
        name: String(r.name),
        sourceType: r.source_type as BusinessSource['sourceType'],
        attributionText: String(r.attribution_text),
        isConfigured: Boolean(r.is_active),
      };
    });
  }

  // --- Businesses & Discovery ---
  async searchBusinesses(
    organizationId: string,
    filters: BusinessSearchFilters,
  ): Promise<BusinessWithOperationalContext[]> {
    const [bizRes, leadsRes, visitsRes] = await Promise.all([
      this.admin
        .from('businesses')
        .select('*')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false }),
      this.admin
        .from('leads')
        .select('id, business_id, status, assigned_agent_id, profiles(full_name)')
        .eq('organization_id', organizationId),
      this.admin
        .from('visits')
        .select('business_id, status, visited_at, scheduled_for, created_at')
        .eq('organization_id', organizationId)
        .order('created_at', { ascending: false }),
    ]);

    assertNoDbError(bizRes.error, 'searchBusinesses_biz');
    assertNoDbError(leadsRes.error, 'searchBusinesses_leads');
    assertNoDbError(visitsRes.error, 'searchBusinesses_visits');

    const leadByBiz = new Map<string, Record<string, unknown>>();
    for (const l of leadsRes.data ?? []) {
      const lr = l as Record<string, unknown>;
      leadByBiz.set(String(lr.business_id), lr);
    }

    const visitsByBiz = new Map<string, Array<Record<string, unknown>>>();
    for (const v of visitsRes.data ?? []) {
      const vr = v as Record<string, unknown>;
      const key = String(vr.business_id);
      const arr = visitsByBiz.get(key) || [];
      arr.push(vr);
      visitsByBiz.set(key, arr);
    }

    const enriched: BusinessWithOperationalContext[] = (bizRes.data ?? []).map((row) => {
      const biz = this.mapBusiness(row as Record<string, unknown>);
      const leadRow = leadByBiz.get(biz.id);
      const agentNested = leadRow?.profiles as { full_name?: string } | null | undefined;
      const bizVisits = visitsByBiz.get(biz.id) || [];
      const latestVisit = bizVisits[0];

      return {
        ...biz,
        leadId: leadRow ? String(leadRow.id) : null,
        leadStatus: leadRow ? (String(leadRow.status) as LeadStatus) : null,
        assignedAgentId: (leadRow?.assigned_agent_id as string | null) ?? null,
        assignedAgentName: agentNested?.full_name ?? null,
        visitCount: bizVisits.length,
        lastVisitAt: latestVisit
          ? String(latestVisit.visited_at || latestVisit.scheduled_for || '') || null
          : null,
        lastVisitStatus: latestVisit ? (String(latestVisit.status) as VisitStatus) : null,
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

  async getBusinessDetail(
    organizationId: string,
    businessId: string,
  ): Promise<{
    business: BusinessWithOperationalContext;
    lead: Lead | null;
    visits: VisitRecord[];
  } | null> {
    if (!UUID_REGEX.test(businessId)) return null;

    const { data: bizRow, error: bizErr } = await this.admin
      .from('businesses')
      .select('*')
      .eq('id', businessId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(bizErr, 'getBusinessDetail_biz');
    if (!bizRow) return null;

    const biz = this.mapBusiness(bizRow as Record<string, unknown>);

    const { data: leadRow, error: leadErr } = await this.admin
      .from('leads')
      .select('*, profiles(full_name)')
      .eq('organization_id', organizationId)
      .eq('business_id', businessId)
      .maybeSingle();
    assertNoDbError(leadErr, 'getBusinessDetail_lead');

    const { data: visitRows, error: visitErr } = await this.admin
      .from('visits')
      .select('*, profiles(full_name)')
      .eq('organization_id', organizationId)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false });
    assertNoDbError(visitErr, 'getBusinessDetail_visits');

    const visits: VisitRecord[] = (visitRows ?? []).map((v) =>
      this.mapVisit(v as Record<string, unknown>, biz),
    );
    const lead = leadRow ? this.mapLead(leadRow as Record<string, unknown>, biz) : null;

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

  private async isGooglePlacesBusinessRow(row: {
    source_id?: unknown;
    source_name?: unknown;
  }): Promise<boolean> {
    const sourceId = row.source_id ? String(row.source_id) : null;
    const sourceName = row.source_name ? String(row.source_name) : null;

    if (isGooglePlacesRecord({ sourceId, sourceName })) {
      return true;
    }

    if (sourceId && UUID_REGEX.test(sourceId)) {
      const { data, error } = await this.admin
        .from('business_sources')
        .select('key')
        .eq('id', sourceId)
        .maybeSingle();
      if (!error && data && String((data as { key?: unknown }).key) === 'google_places') {
        return true;
      }
    }

    return false;
  }

  private async resolveSourceId(sourceKeyOrId?: string): Promise<{ id: string | null; name: string }> {
    const keyMap: Record<string, string> = {
      src_google_places: 'google_places',
      src_licensed_dir: 'licensed_directory',
      src_public_web: 'public_website',
      src_public_ann: 'public_announcement',
      src_manual: 'manual_entry',
    };
    const lookupKey = sourceKeyOrId ? keyMap[sourceKeyOrId] || sourceKeyOrId : 'manual_entry';

    const { data } = await this.admin
      .from('business_sources')
      .select('id, name')
      .eq('key', lookupKey)
      .maybeSingle();
    if (data) {
      const r = data as { id: string; name: string };
      return { id: r.id, name: r.name };
    }
    return { id: null, name: 'Field Agent Verification' };
  }

  async createBusiness(
    organizationId: string,
    input: CreateBusinessInput,
    actor: UserProfile,
  ): Promise<{ business: Business; duplicatePrevented: boolean; duplicateReason?: string }> {
    if (
      input.sourceKey === 'google_places' ||
      (await this.isGooglePlacesBusinessRow({
        source_id: input.sourceId,
        source_name: input.sourceName,
      }))
    ) {
      throw new Error('GOOGLE_PLACES_STORAGE_PROHIBITED');
    }

    const [{ data: existingRows, error: fetchErr }, sourceInfo] = await Promise.all([
      this.admin.from('businesses').select('*').eq('organization_id', organizationId),
      this.resolveSourceId(input.sourceKey || input.sourceId),
    ]);
    assertNoDbError(fetchErr, 'createBusiness_fetchExisting');

    const existingList = (existingRows ?? []).map((r) =>
      this.mapBusiness(r as Record<string, unknown>),
    );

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
      existingList,
    );

    if (dedupe.isDuplicate && dedupe.existingBusiness) {
      return {
        business: dedupe.existingBusiness,
        duplicatePrevented: true,
        duplicateReason: dedupe.reason,
      };
    }

    let categoryId: string | null = null;
    if (input.isCustomCategory) {
      const cat = await this.addCustomCategory(organizationId, input.category);
      categoryId = UUID_REGEX.test(cat.id) ? cat.id : null;
    } else {
      const cats = await this.listCategories(organizationId);
      const match = cats.find((c) => c.name.toLowerCase() === input.category.trim().toLowerCase());
      categoryId = match && UUID_REGEX.test(match.id) ? match.id : null;
    }

    const hasCoords = input.latitude != null && input.longitude != null;

    const insertPayload = {
      organization_id: organizationId,
      name: input.name.trim(),
      normalized_name: normalizeBusinessText(input.name),
      category_id: categoryId,
      category_name: input.category.trim(),
      is_custom_category: Boolean(input.isCustomCategory),
      address: input.address.trim(),
      normalized_address: normalizeBusinessText(input.address),
      locality: input.locality?.trim() || '',
      district: input.district?.trim() || '',
      city: input.city.trim(),
      state: input.state.trim(),
      country: input.country.trim(),
      postal_code: input.postalCode?.trim() || null,
      latitude: hasCoords ? Number(input.latitude) : null,
      longitude: hasCoords ? Number(input.longitude) : null,
      coordinates_verified: Boolean(hasCoords && input.coordinatesVerified),
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      website: input.website?.trim() || null,
      source_id: sourceInfo.id,
      source_name: input.sourceName || sourceInfo.name,
      source_reference_url: input.sourceReferenceUrl || null,
      external_place_id: input.externalPlaceId || null,
      discovery_state: input.discoveryState || 'newly_listed_online',
      contact_verification_status: input.phone || input.email ? 'verified' : 'unverified',
      is_new_business: true,
      is_sample_data: Boolean(input.isSampleData),
      notes: input.notes?.trim() || null,
    };

    const { data: createdRow, error: insErr } = await this.admin
      .from('businesses')
      .insert(insertPayload)
      .select('*')
      .single();

    if (insErr) {
      if (
        insErr.code === '23514' &&
        insErr.message?.includes('GOOGLE_PLACES_STORAGE_PROHIBITED')
      ) {
        throw new Error('GOOGLE_PLACES_STORAGE_PROHIBITED');
      }
      if (insErr.code === '23505') {
        if (insertPayload.external_place_id) {
          const { data: extDup } = await this.admin
            .from('businesses')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('external_place_id', insertPayload.external_place_id)
            .limit(1)
            .maybeSingle();
          if (extDup) {
            return {
              business: this.mapBusiness(extDup as Record<string, unknown>),
              duplicatePrevented: true,
              duplicateReason: 'External place ID already exists in organization',
            };
          }
        }
        const { data: dupRow } = await this.admin
          .from('businesses')
          .select('*')
          .eq('organization_id', organizationId)
          .eq('normalized_name', insertPayload.normalized_name)
          .limit(1)
          .maybeSingle();
        if (dupRow) {
          return {
            business: this.mapBusiness(dupRow as Record<string, unknown>),
            duplicatePrevented: true,
            duplicateReason: 'Unique database business identity constraint prevented duplicate',
          };
        }
      }
      assertNoDbError(insErr, 'createBusiness_insert');
    }

    const business = this.mapBusiness(createdRow as Record<string, unknown>);

    const { error: deErr } = await this.admin.from('discovery_events').insert({
      organization_id: organizationId,
      monitored_area_id: null,
      business_id: business.id,
      discovery_state: business.discoveryState,
      source_name: business.sourceName,
      source_reference: business.sourceReferenceUrl || 'Manual / Direct Entry',
      confidence_note: 'Added directly via SAMADHAN Business Registry',
      is_duplicate_prevented: false,
      is_sample_data: business.isSampleData,
    });
    assertNoDbError(deErr, 'createBusiness_discoveryEvent');

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'business.created',
      entityType: 'business',
      entityId: business.id,
      summary: `Registered ${business.name} (${business.category}) in ${business.city}`,
    });

    return { business, duplicatePrevented: false };
  }

  private mapGooglePlaceReference(row: Record<string, unknown>): GooglePlaceReference {
    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      placeId: String(row.place_id),
      cachedLatitude: row.cached_latitude != null ? Number(row.cached_latitude) : null,
      cachedLongitude: row.cached_longitude != null ? Number(row.cached_longitude) : null,
      coordinatesCachedAt: (row.coordinates_cached_at as string | null) ?? null,
      coordinatesExpiresAt: (row.coordinates_expires_at as string | null) ?? null,
      linkedBusinessId: (row.linked_business_id as string | null) ?? null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private isMissingPlaceRefTableError(err: { message?: string; code?: string } | null): boolean {
    if (!err) return false;
    return (
      err.code === '42P01' ||
      err.code === 'PGRST205' ||
      Boolean(err.message && err.message.includes('google_place_references'))
    );
  }

  async upsertGooglePlaceReference(
    organizationId: string,
    input: UpsertGooglePlaceReferenceInput,
  ): Promise<{ reference: GooglePlaceReference; alreadyExisted: boolean }> {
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

    const { data: existingRow, error: findErr } = await this.admin
      .from('google_place_references')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('place_id', placeId)
      .maybeSingle();

    if (this.isMissingPlaceRefTableError(findErr)) {
      const key = `${organizationId}:${placeId}`;
      const existing = this.fallbackPlaceRefs.get(key);
      if (existing) {
        if (hasCoords) {
          existing.cachedLatitude = input.latitude!;
          existing.cachedLongitude = input.longitude!;
          existing.coordinatesCachedAt = nowIso;
          existing.coordinatesExpiresAt = expiresIso;
        }
        if (input.linkedBusinessId !== undefined) existing.linkedBusinessId = input.linkedBusinessId;
        existing.updatedAt = nowIso;
        return { reference: { ...existing }, alreadyExisted: true };
      }
      const created: GooglePlaceReference = {
        id: `gpr_${crypto.randomUUID().slice(0, 12)}`,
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
      this.fallbackPlaceRefs.set(key, created);
      return { reference: { ...created }, alreadyExisted: false };
    }
    assertNoDbError(findErr, 'upsertGooglePlaceReference_find');

    const payload: Record<string, unknown> = {
      organization_id: organizationId,
      place_id: placeId,
    };
    if (hasCoords) {
      payload.cached_latitude = input.latitude;
      payload.cached_longitude = input.longitude;
      payload.coordinates_cached_at = nowIso;
      payload.coordinates_expires_at = expiresIso;
    }
    if (input.linkedBusinessId !== undefined) {
      payload.linked_business_id = input.linkedBusinessId;
    }

    const { data: savedRow, error: upsertErr } = await this.admin
      .from('google_place_references')
      .upsert(payload, { onConflict: 'organization_id,place_id' })
      .select('*')
      .single();
    assertNoDbError(upsertErr, 'upsertGooglePlaceReference_upsert');
    return {
      reference: this.mapGooglePlaceReference(savedRow as Record<string, unknown>),
      alreadyExisted: Boolean(existingRow),
    };
  }

  async purgeExpiredGooglePlaceCoordinates(
    organizationId?: string,
    now: Date = new Date(),
  ): Promise<number> {
    const nowIso = now.toISOString();
    let purgedFallback = 0;
    for (const ref of this.fallbackPlaceRefs.values()) {
      if (organizationId && ref.organizationId !== organizationId) continue;
      if (
        ref.coordinatesExpiresAt &&
        new Date(ref.coordinatesExpiresAt).getTime() <= now.getTime() &&
        (ref.cachedLatitude !== null || ref.cachedLongitude !== null)
      ) {
        ref.cachedLatitude = null;
        ref.cachedLongitude = null;
        ref.coordinatesCachedAt = null;
        ref.coordinatesExpiresAt = null;
        ref.updatedAt = nowIso;
        purgedFallback += 1;
      }
    }

    let query = this.admin
      .from('google_place_references')
      .update({
        cached_latitude: null,
        cached_longitude: null,
        coordinates_cached_at: null,
        coordinates_expires_at: null,
      })
      .lte('coordinates_expires_at', nowIso)
      .not('coordinates_expires_at', 'is', null);

    if (organizationId) {
      query = query.eq('organization_id', organizationId);
    }

    const { data, error } = await query.select('id');
    if (this.isMissingPlaceRefTableError(error)) {
      return purgedFallback;
    }
    assertNoDbError(error, 'purgeExpiredGooglePlaceCoordinates');
    return (data ?? []).length + purgedFallback;
  }

  async listGooglePlaceReferences(
    organizationId: string,
    options?: { now?: Date },
  ): Promise<GooglePlaceReference[]> {
    const now = options?.now ?? new Date();
    await this.purgeExpiredGooglePlaceCoordinates(organizationId, now);

    const { data, error } = await this.admin
      .from('google_place_references')
      .select('*')
      .eq('organization_id', organizationId)
      .order('updated_at', { ascending: false });

    if (this.isMissingPlaceRefTableError(error)) {
      return Array.from(this.fallbackPlaceRefs.values())
        .filter((r) => r.organizationId === organizationId)
        .map((r) => ({ ...r }));
    }
    assertNoDbError(error, 'listGooglePlaceReferences');
    return (data ?? []).map((r) => this.mapGooglePlaceReference(r as Record<string, unknown>));
  }

  // --- AI Business Radar ---
  private mapMonitoredArea(row: Record<string, unknown>): MonitoredArea {
    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      name: String(row.name),
      country: String(row.country),
      state: String(row.state),
      city: String(row.city),
      district: (row.district as string | null) ?? null,
      locality: (row.locality as string | null) ?? null,
      radiusKm: Number(row.radius_km),
      centerLatitude: row.center_latitude != null ? Number(row.center_latitude) : null,
      centerLongitude: row.center_longitude != null ? Number(row.center_longitude) : null,
      categories: Array.isArray(row.categories) ? (row.categories as string[]) : [],
      includeAllCategories: Boolean(row.include_all_categories),
      frequency: row.frequency as MonitoredArea['frequency'],
      isActive: Boolean(row.is_active),
      lastRunAt: (row.last_run_at as string | null) ?? null,
      nextRunAt: (row.next_run_at as string | null) ?? null,
      totalDiscovered: Number(row.total_discovered || 0),
      createdBy: String(row.created_by || ''),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async listMonitoredAreas(organizationId: string): Promise<MonitoredArea[]> {
    const { data, error } = await this.admin
      .from('monitored_areas')
      .select('*')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false });
    assertNoDbError(error, 'listMonitoredAreas');
    return (data ?? []).map((r) => this.mapMonitoredArea(r as Record<string, unknown>));
  }

  async listDiscoveryEvents(organizationId: string): Promise<DiscoveryEvent[]> {
    const { data, error } = await this.admin
      .from('discovery_events')
      .select('*, businesses(name, category_name, city)')
      .eq('organization_id', organizationId)
      .order('discovered_at', { ascending: false });
    assertNoDbError(error, 'listDiscoveryEvents');
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      const b = r.businesses as { name?: string; category_name?: string; city?: string } | null;
      return {
        id: String(r.id),
        organizationId: String(r.organization_id),
        monitoredAreaId: (r.monitored_area_id as string | null) ?? null,
        businessId: String(r.business_id),
        businessName: String(b?.name || 'Business'),
        category: String(b?.category_name || ''),
        city: String(b?.city || ''),
        discoveryState: r.discovery_state as DiscoveryState,
        sourceName: String(r.source_name),
        sourceReference: String(r.source_reference || ''),
        confidenceNote: String(r.confidence_note || ''),
        isDuplicatePrevented: Boolean(r.is_duplicate_prevented),
        isSampleData: Boolean(r.is_sample_data),
        discoveredAt: String(r.discovered_at),
      };
    });
  }

  async createMonitoredArea(
    organizationId: string,
    input: CreateMonitoredAreaInput,
    actor: UserProfile,
  ): Promise<MonitoredArea> {
    const now = new Date().toISOString();
    const { data, error } = await this.admin
      .from('monitored_areas')
      .insert({
        organization_id: organizationId,
        name: input.name.trim(),
        country: input.country.trim(),
        state: input.state.trim(),
        city: input.city.trim(),
        district: input.district?.trim() || null,
        locality: input.locality?.trim() || null,
        radius_km: input.radiusKm,
        center_latitude: input.centerLatitude ?? null,
        center_longitude: input.centerLongitude ?? null,
        categories: input.categories,
        include_all_categories: input.includeAllCategories,
        frequency: input.frequency,
        is_active: true,
        next_run_at: now,
        created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      })
      .select('*')
      .single();
    assertNoDbError(error, 'createMonitoredArea');
    const area = this.mapMonitoredArea(data as Record<string, unknown>);

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'radar.area_created',
      entityType: 'monitored_area',
      entityId: area.id,
      summary: `Created AI Business Radar zone "${area.name}" in ${area.city}`,
    });

    return area;
  }

  async toggleMonitoredArea(
    organizationId: string,
    areaId: string,
    isActive: boolean,
  ): Promise<MonitoredArea | null> {
    if (!UUID_REGEX.test(areaId)) return null;
    const { data, error } = await this.admin
      .from('monitored_areas')
      .update({ is_active: isActive })
      .eq('id', areaId)
      .eq('organization_id', organizationId)
      .select('*')
      .maybeSingle();
    assertNoDbError(error, 'toggleMonitoredArea');
    return data ? this.mapMonitoredArea(data as Record<string, unknown>) : null;
  }

  async recordRadarExecution(
    organizationId: string,
    areaId: string,
    discovered: RadarDiscoveredEventInput[],
    actor: UserProfile,
  ): Promise<MonitoredArea | null> {
    if (!UUID_REGEX.test(areaId)) return null;
    const { data: existingArea, error: findErr } = await this.admin
      .from('monitored_areas')
      .select('*')
      .eq('id', areaId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'recordRadarExecution_find');
    if (!existingArea) return null;

    const area = this.mapMonitoredArea(existingArea as Record<string, unknown>);
    const now = new Date().toISOString();
    const hoursStep = area.frequency === 'hourly' ? 1 : area.frequency === 'daily' ? 24 : 168;
    const nextRunAt = new Date(Date.now() + hoursStep * 3_600_000).toISOString();
    const newCount = discovered.filter((d) => !d.isDuplicatePrevented).length;

    const { data: updatedAreaRow, error: updErr } = await this.admin
      .from('monitored_areas')
      .update({
        last_run_at: now,
        next_run_at: nextRunAt,
        total_discovered: area.totalDiscovered + newCount,
      })
      .eq('id', areaId)
      .eq('organization_id', organizationId)
      .select('*')
      .single();
    assertNoDbError(updErr, 'recordRadarExecution_updateArea');

    if (discovered.length > 0) {
      const eventRows = discovered.map((item) => ({
        organization_id: organizationId,
        monitored_area_id: area.id,
        business_id: item.businessId,
        discovery_state: item.discoveryState,
        source_name: item.sourceName,
        source_reference: item.sourceReference,
        confidence_note: item.confidenceNote,
        is_duplicate_prevented: item.isDuplicatePrevented,
        is_sample_data: false,
        discovered_at: now,
      }));
      const { error: evErr } = await this.admin.from('discovery_events').insert(eventRows);
      assertNoDbError(evErr, 'recordRadarExecution_events');

      for (const item of discovered) {
        if (!item.isDuplicatePrevented) {
          await this.createNotification({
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
    }

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'radar.scan_executed',
      entityType: 'monitored_area',
      entityId: area.id,
      summary: `Executed radar scan for "${area.name}" (${discovered.length} candidate events)`,
    });

    return this.mapMonitoredArea(updatedAreaRow as Record<string, unknown>);
  }

  // --- Leads ---
  private mapLead(row: Record<string, unknown>, bizOverride?: Business): Lead {
    const bizNested = row.businesses as Record<string, unknown> | null | undefined;
    const biz = bizOverride || (bizNested ? this.mapBusiness(bizNested) : undefined);
    const agentNested = row.profiles as { full_name?: string } | null | undefined;
    const notesRaw = Array.isArray(row.notes_json) ? (row.notes_json as LeadNote[]) : [];

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      businessId: String(row.business_id),
      businessName: biz?.name || '',
      businessCategory: biz?.category || '',
      businessAddress: biz?.address || '',
      businessCity: biz?.city || '',
      businessState: biz?.state || '',
      businessPhone: biz?.phone ?? null,
      businessEmail: biz?.email ?? null,
      latitude: biz?.latitude ?? null,
      longitude: biz?.longitude ?? null,
      coordinatesVerified: biz?.coordinatesVerified ?? false,
      status: row.status as LeadStatus,
      assignedAgentId: (row.assigned_agent_id as string | null) ?? null,
      assignedAgentName: agentNested?.full_name ?? null,
      followUpDate: (row.follow_up_date as string | null) ?? null,
      lastContactedAt: (row.last_contacted_at as string | null) ?? null,
      notes: notesRaw,
      isSampleData: Boolean(row.is_sample_data),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async listLeads(
    organizationId: string,
    actor: UserProfile,
    filters?: LeadFilters,
  ): Promise<Lead[]> {
    let query = this.admin
      .from('leads')
      .select('*, businesses!inner(*), profiles(full_name)')
      .eq('organization_id', organizationId);

    if (actor.role === 'field_agent') {
      query = query.eq('assigned_agent_id', actor.id);
    }
    if (filters?.status) {
      query = query.eq('status', filters.status);
    }
    if (filters?.assignedAgentId && UUID_REGEX.test(filters.assignedAgentId)) {
      query = query.eq('assigned_agent_id', filters.assignedAgentId);
    }

    const { data, error } = await query;
    assertNoDbError(error, 'listLeads');

    let items = (data ?? []).map((r) => this.mapLead(r as Record<string, unknown>));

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

  async saveLead(
    organizationId: string,
    input: SaveLeadInput,
    actor: UserProfile,
  ): Promise<Lead> {
    if (!UUID_REGEX.test(input.businessId)) {
      throw new Error('BUSINESS_NOT_FOUND');
    }

    const { data: bizRow, error: bizErr } = await this.admin
      .from('businesses')
      .select('*')
      .eq('id', input.businessId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(bizErr, 'saveLead_findBiz');
    if (!bizRow) throw new Error('BUSINESS_NOT_FOUND');
    if (
      await this.isGooglePlacesBusinessRow(
        bizRow as { source_id?: unknown; source_name?: unknown },
      )
    ) {
      throw new Error('GOOGLE_PLACES_LEAD_PROHIBITED');
    }

    const { data: existingRow, error: exErr } = await this.admin
      .from('leads')
      .select('*, businesses!inner(*), profiles(full_name)')
      .eq('organization_id', organizationId)
      .eq('business_id', input.businessId)
      .maybeSingle();
    assertNoDbError(exErr, 'saveLead_checkExisting');
    if (existingRow) {
      return this.mapLead(existingRow as Record<string, unknown>);
    }

    let agentUser: UserProfile | null = null;
    if (input.assignedAgentId) {
      if (!UUID_REGEX.test(input.assignedAgentId)) throw new Error('AGENT_NOT_FOUND');
      const members = await this.listUsersForOrganization(organizationId, 'organization_admin');
      agentUser = members.find((m) => m.id === input.assignedAgentId && m.isActive) ?? null;
      if (!agentUser) throw new Error('AGENT_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const notes: LeadNote[] = input.note
      ? [
          {
            id: `ln_${crypto.randomUUID().slice(0, 12)}`,
            authorId: actor.id,
            authorName: actor.fullName,
            content: input.note,
            createdAt: now,
          },
        ]
      : [];

    const { data: insertedRow, error: insErr } = await this.admin
      .from('leads')
      .insert({
        organization_id: organizationId,
        business_id: input.businessId,
        status: input.status || 'new',
        assigned_agent_id: agentUser?.id ?? null,
        follow_up_date: input.followUpDate || null,
        last_contacted_at: input.status === 'contacted' ? now : null,
        notes_json: notes,
        is_sample_data: Boolean((bizRow as { is_sample_data?: boolean }).is_sample_data),
      })
      .select('*, businesses!inner(*), profiles(full_name)')
      .single();
    assertNoDbError(insErr, 'saveLead_insert');

    const lead = this.mapLead(insertedRow as Record<string, unknown>);

    if (agentUser) {
      await this.admin.from('lead_assignments').insert({
        organization_id: organizationId,
        lead_id: lead.id,
        agent_id: agentUser.id,
        assigned_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      });

      await this.createNotification({
        organizationId,
        userId: agentUser.id,
        type: 'lead_assigned',
        title: `Lead assigned: ${lead.businessName}`,
        message: `${actor.fullName} assigned ${lead.businessName} (${lead.businessCity}) to you.`,
        relatedEntityType: 'lead',
        relatedEntityId: lead.id,
      });
    }

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'lead.saved',
      entityType: 'lead',
      entityId: lead.id,
      summary: `Saved ${lead.businessName} to leads (status: ${lead.status})`,
    });

    return lead;
  }

  async updateLead(
    organizationId: string,
    leadId: string,
    input: UpdateLeadInput,
    actor: UserProfile,
  ): Promise<Lead | null> {
    if (!UUID_REGEX.test(leadId)) return null;

    const { data: existingRow, error: findErr } = await this.admin
      .from('leads')
      .select('*, businesses!inner(*), profiles(full_name)')
      .eq('id', leadId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'updateLead_find');
    if (!existingRow) return null;

    const current = this.mapLead(existingRow as Record<string, unknown>);
    if (actor.role === 'field_agent' && current.assignedAgentId !== actor.id) {
      throw new Error('FORBIDDEN_LEAD_ACCESS');
    }

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {};

    if (input.status) {
      patch.status = input.status;
      if (input.status === 'contacted' || input.status === 'interested') {
        patch.last_contacted_at = now;
      }
    }

    let newlyAssignedAgent: UserProfile | null = null;
    if (input.assignedAgentId !== undefined) {
      if (actor.role === 'field_agent' && input.assignedAgentId !== current.assignedAgentId) {
        throw new Error('FORBIDDEN_REASSIGNMENT');
      }
      if (input.assignedAgentId === null || input.assignedAgentId === '') {
        patch.assigned_agent_id = null;
      } else {
        if (!UUID_REGEX.test(input.assignedAgentId)) throw new Error('AGENT_NOT_FOUND');
        const members = await this.listUsersForOrganization(organizationId, 'organization_admin');
        newlyAssignedAgent =
          members.find((m) => m.id === input.assignedAgentId && m.isActive) ?? null;
        if (!newlyAssignedAgent) throw new Error('AGENT_NOT_FOUND');
        patch.assigned_agent_id = newlyAssignedAgent.id;
      }
    }

    if (input.followUpDate !== undefined) {
      patch.follow_up_date = input.followUpDate;
    }

    if (input.note && input.note.trim().length > 0) {
      const nextNotes: LeadNote[] = [
        {
          id: `ln_${crypto.randomUUID().slice(0, 12)}`,
          authorId: actor.id,
          authorName: actor.fullName,
          content: input.note.trim(),
          createdAt: now,
        },
        ...current.notes,
      ];
      patch.notes_json = nextNotes;
    }

    const { data: updatedRow, error: updErr } = await this.admin
      .from('leads')
      .update(patch)
      .eq('id', leadId)
      .eq('organization_id', organizationId)
      .select('*, businesses!inner(*), profiles(full_name)')
      .single();
    assertNoDbError(updErr, 'updateLead_update');

    const updated = this.mapLead(updatedRow as Record<string, unknown>);

    if (newlyAssignedAgent) {
      await this.admin.from('lead_assignments').insert({
        organization_id: organizationId,
        lead_id: updated.id,
        agent_id: newlyAssignedAgent.id,
        assigned_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      });
      await this.createNotification({
        organizationId,
        userId: newlyAssignedAgent.id,
        type: 'lead_assigned',
        title: `Lead assigned: ${updated.businessName}`,
        message: `${actor.fullName} assigned ${updated.businessName} (${updated.businessCity}) to you.`,
        relatedEntityType: 'lead',
        relatedEntityId: updated.id,
      });
    }

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'lead.updated',
      entityType: 'lead',
      entityId: updated.id,
      summary: `Updated lead ${updated.businessName} (status: ${updated.status}${updated.assignedAgentName ? `, agent: ${updated.assignedAgentName}` : ''})`,
    });

    return updated;
  }

  async bulkUpdateLeads(
    organizationId: string,
    input: BulkLeadUpdateInput,
    actor: UserProfile,
  ): Promise<Lead[]> {
    const updated: Lead[] = [];
    for (const id of input.leadIds) {
      const res = await this.updateLead(
        organizationId,
        id,
        { status: input.status, assignedAgentId: input.assignedAgentId },
        actor,
      );
      if (res) updated.push(res);
    }
    return updated;
  }

  // --- Field Ops / Visits ---
  private mapVisit(row: Record<string, unknown>, bizOverride?: Business): VisitRecord {
    const bizNested = row.businesses as Record<string, unknown> | null | undefined;
    const biz = bizOverride || (bizNested ? this.mapBusiness(bizNested) : undefined);
    const agentNested = row.profiles as { full_name?: string } | null | undefined;

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      leadId: String(row.lead_id),
      businessId: String(row.business_id),
      businessName: biz?.name || '',
      businessAddress: biz?.address || '',
      businessCity: biz?.city || '',
      agentId: String(row.agent_id),
      agentName: String(agentNested?.full_name || 'Agent'),
      status: row.status as VisitStatus,
      scheduledFor: (row.scheduled_for as string | null) ?? null,
      visitedAt: (row.visited_at as string | null) ?? null,
      notes: (row.notes as string | null) ?? null,
      installationReference: (row.installation_reference as string | null) ?? null,
      latitude: row.latitude != null ? Number(row.latitude) : null,
      longitude: row.longitude != null ? Number(row.longitude) : null,
      isSampleData: Boolean(row.is_sample_data),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async listVisits(organizationId: string, actor: UserProfile): Promise<VisitRecord[]> {
    let query = this.admin
      .from('visits')
      .select('*, businesses!inner(*), profiles(full_name)')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false });

    if (actor.role === 'field_agent') {
      query = query.eq('agent_id', actor.id);
    }
    const { data, error } = await query;
    assertNoDbError(error, 'listVisits');
    return (data ?? []).map((r) => this.mapVisit(r as Record<string, unknown>));
  }

  async createVisit(
    organizationId: string,
    input: CreateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord> {
    if (!UUID_REGEX.test(input.leadId)) throw new Error('LEAD_NOT_FOUND');

    const { data: leadRow, error: leadErr } = await this.admin
      .from('leads')
      .select('*, businesses!inner(*), profiles(full_name)')
      .eq('id', input.leadId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(leadErr, 'createVisit_findLead');
    if (!leadRow) throw new Error('LEAD_NOT_FOUND');

    const lead = this.mapLead(leadRow as Record<string, unknown>);
    if (actor.role === 'field_agent' && lead.assignedAgentId && lead.assignedAgentId !== actor.id) {
      throw new Error('FORBIDDEN_LEAD_ACCESS');
    }

    const now = new Date().toISOString();
    const isCompletedVisit =
      input.status === 'visited' || input.status === 'installation_completed';
    const agentId = lead.assignedAgentId || actor.id;

    const { data: insertedVisit, error: insErr } = await this.admin
      .from('visits')
      .insert({
        organization_id: organizationId,
        lead_id: lead.id,
        business_id: lead.businessId,
        agent_id: agentId,
        status: input.status,
        scheduled_for: input.scheduledFor || null,
        visited_at: isCompletedVisit ? now : null,
        notes: input.notes?.trim() || null,
        installation_reference: input.installationReference?.trim() || null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        is_sample_data: false,
      })
      .select('*, businesses!inner(*), profiles(full_name)')
      .single();
    assertNoDbError(insErr, 'createVisit_insert');

    let nextLeadStatus: LeadStatus | null = null;
    if (input.status === 'installation_completed') nextLeadStatus = 'installation_completed';
    else if (input.status === 'visited') nextLeadStatus = 'visited';
    else if (input.status === 'follow_up_required') nextLeadStatus = 'follow_up_required';
    else if (input.status === 'not_interested') nextLeadStatus = 'not_interested';
    else if (input.status === 'pending' && lead.status === 'new') nextLeadStatus = 'visit_scheduled';

    if (nextLeadStatus) {
      const { error: syncErr } = await this.admin
        .from('leads')
        .update({ status: nextLeadStatus })
        .eq('id', lead.id)
        .eq('organization_id', organizationId);
      assertNoDbError(syncErr, 'createVisit_syncLead');
    }

    const visit = this.mapVisit(insertedVisit as Record<string, unknown>);

    await this.createNotification({
      organizationId,
      userId: null,
      type: 'agent_activity',
      title: `Visit logged: ${lead.businessName}`,
      message: `${actor.fullName} recorded status "${input.status}" for ${lead.businessName}.`,
      relatedEntityType: 'visit',
      relatedEntityId: visit.id,
    });

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: `visit.${input.status}`,
      entityType: 'visit',
      entityId: visit.id,
      summary: `Logged visit for ${lead.businessName} (${input.status})`,
    });

    return visit;
  }

  async updateVisit(
    organizationId: string,
    visitId: string,
    input: UpdateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord | null> {
    if (!UUID_REGEX.test(visitId)) return null;

    const { data: existingRow, error: findErr } = await this.admin
      .from('visits')
      .select('*')
      .eq('id', visitId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'updateVisit_find');
    if (!existingRow) return null;

    const existing = existingRow as Record<string, unknown>;
    if (actor.role === 'field_agent' && String(existing.agent_id) !== actor.id) {
      throw new Error('FORBIDDEN_VISIT_ACCESS');
    }

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {};
    if (input.status) {
      patch.status = input.status;
      if (
        (input.status === 'visited' || input.status === 'installation_completed') &&
        !existing.visited_at
      ) {
        patch.visited_at = input.visitedAt || now;
      }
    }
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.installationReference !== undefined) {
      patch.installation_reference = input.installationReference;
    }

    const { data: updatedRow, error: updErr } = await this.admin
      .from('visits')
      .update(patch)
      .eq('id', visitId)
      .eq('organization_id', organizationId)
      .select('*, businesses!inner(*), profiles(full_name)')
      .single();
    assertNoDbError(updErr, 'updateVisit_update');

    if (input.status) {
      let leadStatus: LeadStatus | null = null;
      if (input.status === 'installation_completed') leadStatus = 'installation_completed';
      else if (input.status === 'visited') leadStatus = 'visited';
      else if (input.status === 'follow_up_required') leadStatus = 'follow_up_required';
      else if (input.status === 'not_interested') leadStatus = 'not_interested';

      if (leadStatus) {
        await this.admin
          .from('leads')
          .update({ status: leadStatus })
          .eq('id', String(existing.lead_id))
          .eq('organization_id', organizationId);
      }
    }

    const visit = this.mapVisit(updatedRow as Record<string, unknown>);
    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'visit.updated',
      entityType: 'visit',
      entityId: visit.id,
      summary: `Updated visit for ${visit.businessName} to "${visit.status}"`,
    });

    return visit;
  }

  // --- Route Planning ---
  private mapRoutePlan(
    planRow: Record<string, unknown>,
    stopRows: Array<Record<string, unknown>>,
  ): RoutePlan {
    const agentNested = planRow.profiles as { full_name?: string } | null | undefined;
    const stops: RouteStop[] = [...stopRows]
      .sort((a, b) => Number(a.stop_order) - Number(b.stop_order))
      .map((sr) => {
        const biz = sr.businesses as Record<string, unknown> | null | undefined;
        return {
          id: String(sr.id),
          routePlanId: String(sr.route_plan_id),
          stopOrder: Number(sr.stop_order),
          businessId: String(sr.business_id),
          leadId: (sr.lead_id as string | null) ?? null,
          businessName: String(biz?.name || ''),
          address: biz ? `${String(biz.address)}, ${String(biz.city)}` : '',
          latitude: biz?.latitude != null ? Number(biz.latitude) : null,
          longitude: biz?.longitude != null ? Number(biz.longitude) : null,
          coordinatesVerified: Boolean(biz?.coordinates_verified),
          visitStatus: sr.visit_status as VisitStatus,
          notes: (sr.notes as string | null) ?? null,
        };
      });

    return {
      id: String(planRow.id),
      organizationId: String(planRow.organization_id),
      agentId: String(planRow.agent_id),
      agentName: String(agentNested?.full_name || ''),
      name: String(planRow.name),
      plannedDate: String(planRow.planned_date),
      optimizationMode: planRow.optimization_mode as RoutePlan['optimizationMode'],
      optimizationNote: String(planRow.optimization_note || ''),
      stops,
      createdAt: String(planRow.created_at),
      updatedAt: String(planRow.updated_at),
    };
  }

  async listRoutePlans(organizationId: string, actor: UserProfile): Promise<RoutePlan[]> {
    let query = this.admin
      .from('route_plans')
      .select('*, profiles(full_name), route_stops(*, businesses(*))')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false });

    if (actor.role === 'field_agent') {
      query = query.eq('agent_id', actor.id);
    }

    const { data, error } = await query;
    assertNoDbError(error, 'listRoutePlans');

    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      const stops = Array.isArray(r.route_stops)
        ? (r.route_stops as Array<Record<string, unknown>>)
        : [];
      return this.mapRoutePlan(r, stops);
    });
  }

  async createRoutePlan(
    organizationId: string,
    input: CreateRoutePlanInput,
    actor: UserProfile,
  ): Promise<RoutePlan> {
    const validBizIds = input.businessIds.filter((id) => UUID_REGEX.test(id));
    if (validBizIds.length === 0) {
      throw new Error('NO_VALID_STOPS');
    }

    const { data: bizRows, error: bizErr } = await this.admin
      .from('businesses')
      .select('id')
      .eq('organization_id', organizationId)
      .in('id', validBizIds);
    assertNoDbError(bizErr, 'createRoutePlan_bizLookup');

    const orgBizSet = new Set((bizRows ?? []).map((b) => String((b as { id: string }).id)));
    const orderedIds = validBizIds.filter((id) => orgBizSet.has(id));
    if (orderedIds.length === 0) {
      throw new Error('NO_VALID_STOPS');
    }

    const { data: leadRows } = await this.admin
      .from('leads')
      .select('id, business_id')
      .eq('organization_id', organizationId)
      .in('business_id', orderedIds);
    const leadByBiz = new Map<string, string>(
      (leadRows ?? []).map((l) => [
        String((l as { business_id: string }).business_id),
        String((l as { id: string }).id),
      ]),
    );

    const targetAgentId =
      actor.role === 'field_agent'
        ? actor.id
        : input.agentId && UUID_REGEX.test(input.agentId)
          ? input.agentId
          : actor.id;

    const { data: planRow, error: planErr } = await this.admin
      .from('route_plans')
      .insert({
        organization_id: organizationId,
        agent_id: targetAgentId,
        name: input.name.trim(),
        planned_date: input.plannedDate,
        optimization_mode: input.optimizationAvailable ? 'provider_optimized' : 'manual_order',
        optimization_note: input.optimizationAvailable
          ? 'Stop sequence optimized via configured route optimization provider.'
          : 'Manual stop sequence. Automated route optimization is unavailable because no optimization provider key is configured.',
      })
      .select('id')
      .single();
    assertNoDbError(planErr, 'createRoutePlan_insertPlan');
    const planId = String((planRow as { id: string }).id);

    const stopInserts = orderedIds.map((bizId, idx) => ({
      route_plan_id: planId,
      business_id: bizId,
      lead_id: leadByBiz.get(bizId) ?? null,
      stop_order: idx + 1,
      visit_status: 'pending',
    }));

    const { error: stopsErr } = await this.admin.from('route_stops').insert(stopInserts);
    assertNoDbError(stopsErr, 'createRoutePlan_insertStops');

    const { data: fullPlan, error: fetchErr } = await this.admin
      .from('route_plans')
      .select('*, profiles(full_name), route_stops(*, businesses(*))')
      .eq('id', planId)
      .single();
    assertNoDbError(fetchErr, 'createRoutePlan_fetchFull');

    const r = fullPlan as Record<string, unknown>;
    const plan = this.mapRoutePlan(
      r,
      Array.isArray(r.route_stops) ? (r.route_stops as Array<Record<string, unknown>>) : [],
    );

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'route.created',
      entityType: 'route_plan',
      entityId: plan.id,
      summary: `Created route "${plan.name}" with ${plan.stops.length} stop(s)`,
    });

    return plan;
  }

  async updateRouteStop(
    organizationId: string,
    planId: string,
    stopId: string,
    visitStatus: VisitStatus,
    actor: UserProfile,
  ): Promise<RoutePlan | null> {
    if (!UUID_REGEX.test(planId) || !UUID_REGEX.test(stopId)) return null;

    const { data: planRow, error: findErr } = await this.admin
      .from('route_plans')
      .select('id, agent_id')
      .eq('id', planId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'updateRouteStop_find');
    if (!planRow) return null;

    if (actor.role === 'field_agent' && String((planRow as { agent_id: string }).agent_id) !== actor.id) {
      throw new Error('FORBIDDEN_ROUTE_ACCESS');
    }

    const { data: updatedStop, error: updErr } = await this.admin
      .from('route_stops')
      .update({ visit_status: visitStatus })
      .eq('id', stopId)
      .eq('route_plan_id', planId)
      .select('id')
      .maybeSingle();
    assertNoDbError(updErr, 'updateRouteStop_update');
    if (!updatedStop) return null;

    const { data: fullPlan, error: fetchErr } = await this.admin
      .from('route_plans')
      .select('*, profiles(full_name), route_stops(*, businesses(*))')
      .eq('id', planId)
      .single();
    assertNoDbError(fetchErr, 'updateRouteStop_fetch');

    const r = fullPlan as Record<string, unknown>;
    return this.mapRoutePlan(
      r,
      Array.isArray(r.route_stops) ? (r.route_stops as Array<Record<string, unknown>>) : [],
    );
  }

  async reorderRouteStops(
    organizationId: string,
    planId: string,
    stopIdsInOrder: string[],
    actor: UserProfile,
  ): Promise<RoutePlan | null> {
    if (!UUID_REGEX.test(planId)) return null;

    const { data: planRow, error: findErr } = await this.admin
      .from('route_plans')
      .select('id, agent_id, route_stops(id, stop_order)')
      .eq('id', planId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'reorderRouteStops_find');
    if (!planRow) return null;

    const planObj = planRow as { id: string; agent_id: string; route_stops: Array<{ id: string; stop_order: number }> };
    if (actor.role === 'field_agent' && planObj.agent_id !== actor.id) {
      throw new Error('FORBIDDEN_ROUTE_ACCESS');
    }

    const existingIds = planObj.route_stops.map((s) => s.id);
    const remaining = new Set(existingIds);
    const ordered: string[] = [];
    for (const id of stopIdsInOrder) {
      if (remaining.has(id)) {
        ordered.push(id);
        remaining.delete(id);
      }
    }
    for (const id of remaining) ordered.push(id);

    // Two-pass shift avoids UNIQUE (route_plan_id, stop_order) collisions during reordering
    for (let i = 0; i < existingIds.length; i++) {
      const { error } = await this.admin
        .from('route_stops')
        .update({ stop_order: 10000 + i + 1 })
        .eq('id', existingIds[i])
        .eq('route_plan_id', planId);
      assertNoDbError(error, 'reorderRouteStops_shift');
    }

    for (let i = 0; i < ordered.length; i++) {
      const { error } = await this.admin
        .from('route_stops')
        .update({ stop_order: i + 1 })
        .eq('id', ordered[i])
        .eq('route_plan_id', planId);
      assertNoDbError(error, 'reorderRouteStops_assign');
    }

    const { data: fullPlan, error: fetchErr } = await this.admin
      .from('route_plans')
      .select('*, profiles(full_name), route_stops(*, businesses(*))')
      .eq('id', planId)
      .single();
    assertNoDbError(fetchErr, 'reorderRouteStops_fetch');

    const r = fullPlan as Record<string, unknown>;
    return this.mapRoutePlan(
      r,
      Array.isArray(r.route_stops) ? (r.route_stops as Array<Record<string, unknown>>) : [],
    );
  }

  // --- Email Campaigns & Compliance ---
  private mapRecipient(row: Record<string, unknown>): EmailRecipientRecord {
    const bizNested = row.businesses as { name?: string } | null | undefined;
    return {
      id: String(row.id),
      campaignId: String(row.campaign_id),
      leadId: (row.lead_id as string | null) ?? null,
      businessId: String(row.business_id),
      businessName: String(bizNested?.name || ''),
      email: String(row.email),
      status: row.status as EmailRecipientRecord['status'],
      sentAt: (row.sent_at as string | null) ?? null,
      errorMessage: (row.error_message as string | null) ?? null,
    };
  }

  private mapCampaign(
    row: Record<string, unknown>,
    recipients: Array<Record<string, unknown>>,
  ): EmailCampaign {
    const activeCount = recipients.filter((r) => r.status !== 'suppressed').length;
    const deliveredCount = recipients.filter(
      (r) => r.status === 'sent' || r.status === 'delivered' || r.status === 'replied',
    ).length;
    const bouncedCount = recipients.filter(
      (r) => r.status === 'bounced' || r.status === 'failed',
    ).length;
    const replyCount = recipients.filter((r) => r.status === 'replied').length;
    const unsubscribedCount = recipients.filter((r) => r.status === 'unsubscribed').length;

    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      name: String(row.name),
      subject: String(row.subject),
      bodyTemplate: String(row.body_template),
      targetCategories: Array.isArray(row.target_categories)
        ? (row.target_categories as string[])
        : [],
      targetCities: Array.isArray(row.target_cities) ? (row.target_cities as string[]) : [],
      status: row.status as EmailCampaign['status'],
      consentConfirmed: Boolean(row.consent_confirmed),
      lawfulSourceNote: String(row.lawful_source_note || ''),
      approvedBy: (row.approved_by as string | null) ?? null,
      approvedAt: (row.approved_at as string | null) ?? null,
      scheduledFor: (row.scheduled_for as string | null) ?? null,
      sentAt: (row.sent_at as string | null) ?? null,
      providerUsed: (row.provider_used as EmailCampaign['providerUsed']) || 'none',
      recipientCount: activeCount,
      deliveredCount,
      bouncedCount,
      replyCount,
      unsubscribedCount,
      aiAssisted: Boolean(row.ai_assisted),
      isSampleData: Boolean(row.is_sample_data),
      createdBy: String(row.created_by || ''),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async listCampaigns(organizationId: string): Promise<EmailCampaign[]> {
    const { data, error } = await this.admin
      .from('email_campaigns')
      .select('*, email_recipients(id, status)')
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false });
    assertNoDbError(error, 'listCampaigns');

    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      const recs = Array.isArray(r.email_recipients)
        ? (r.email_recipients as Array<Record<string, unknown>>)
        : [];
      return this.mapCampaign(r, recs);
    });
  }

  async getCampaignDetail(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] } | null> {
    if (!UUID_REGEX.test(campaignId)) return null;

    const { data, error } = await this.admin
      .from('email_campaigns')
      .select('*, email_recipients(*, businesses(name))')
      .eq('id', campaignId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(error, 'getCampaignDetail');
    if (!data) return null;

    const r = data as Record<string, unknown>;
    const rawRecs = Array.isArray(r.email_recipients)
      ? (r.email_recipients as Array<Record<string, unknown>>)
      : [];
    return {
      campaign: this.mapCampaign(r, rawRecs),
      recipients: rawRecs.map((rec) => this.mapRecipient(rec)),
    };
  }

  async createCampaign(
    organizationId: string,
    input: CreateCampaignInput,
    actor: UserProfile,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] }> {
    if (!input.consentConfirmed) {
      throw new Error('CONSENT_CONFIRMATION_REQUIRED');
    }

    const [bizRes, unsubRes, leadsRes] = await Promise.all([
      this.admin
        .from('businesses')
        .select('*')
        .eq('organization_id', organizationId)
        .not('email', 'is', null),
      this.admin
        .from('unsubscribe_records')
        .select('email')
        .eq('organization_id', organizationId),
      this.admin
        .from('leads')
        .select('id, business_id')
        .eq('organization_id', organizationId),
    ]);

    assertNoDbError(bizRes.error, 'createCampaign_biz');
    assertNoDbError(unsubRes.error, 'createCampaign_unsub');
    assertNoDbError(leadsRes.error, 'createCampaign_leads');

    const unsubscribedSet = new Set(
      (unsubRes.data ?? []).map((u) => String((u as { email: string }).email).toLowerCase()),
    );
    const leadByBiz = new Map<string, string>(
      (leadsRes.data ?? []).map((l) => [
        String((l as { business_id: string }).business_id),
        String((l as { id: string }).id),
      ]),
    );

    const eligibleBusinesses = (bizRes.data ?? [])
      .map((r) => this.mapBusiness(r as Record<string, unknown>))
      .filter((b) => {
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

    const { data: campRow, error: campInsErr } = await this.admin
      .from('email_campaigns')
      .insert({
        organization_id: organizationId,
        name: input.name.trim(),
        subject: input.subject.trim(),
        body_template: input.bodyTemplate,
        target_categories: input.targetCategories,
        target_cities: input.targetCities,
        status: 'pending_approval',
        consent_confirmed: true,
        lawful_source_note: input.lawfulSourceNote.trim(),
        scheduled_for: input.scheduledFor || null,
        provider_used: 'none',
        ai_assisted: Boolean(input.aiAssisted),
        is_sample_data: false,
        created_by: UUID_REGEX.test(actor.id) ? actor.id : null,
      })
      .select('*')
      .single();
    assertNoDbError(campInsErr, 'createCampaign_insert');

    const campaignId = String((campRow as { id: string }).id);
    const seenEmails = new Set<string>();
    const recipientInserts: Array<Record<string, unknown>> = [];

    for (const biz of eligibleBusinesses) {
      const email = biz.email!.trim().toLowerCase();
      if (seenEmails.has(email)) continue;
      seenEmails.add(email);
      const suppressed = unsubscribedSet.has(email);
      recipientInserts.push({
        organization_id: organizationId,
        campaign_id: campaignId,
        lead_id: leadByBiz.get(biz.id) ?? null,
        business_id: biz.id,
        email,
        status: suppressed ? 'suppressed' : 'pending',
        error_message: suppressed ? 'Email is on organization unsubscribe suppression list' : null,
      });
    }

    if (recipientInserts.length > 0) {
      const { error: recErr } = await this.admin
        .from('email_recipients')
        .insert(recipientInserts);
      assertNoDbError(recErr, 'createCampaign_insertRecipients');
    }

    const detail = await this.getCampaignDetail(organizationId, campaignId);
    if (!detail) {
      throw new Error('Failed to load newly created campaign');
    }

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.created',
      entityType: 'email_campaign',
      entityId: detail.campaign.id,
      summary: `Created email campaign "${detail.campaign.name}" (${detail.campaign.recipientCount} active recipient(s)) awaiting explicit approval`,
    });

    return detail;
  }

  async approveCampaign(
    organizationId: string,
    campaignId: string,
    actor: UserProfile,
  ): Promise<EmailCampaign | null> {
    if (!UUID_REGEX.test(campaignId)) return null;

    const { data: existing, error: findErr } = await this.admin
      .from('email_campaigns')
      .select('id, consent_confirmed')
      .eq('id', campaignId)
      .eq('organization_id', organizationId)
      .maybeSingle();
    assertNoDbError(findErr, 'approveCampaign_find');
    if (!existing) return null;

    if (!(existing as { consent_confirmed: boolean }).consent_confirmed) {
      throw new Error('CONSENT_CONFIRMATION_REQUIRED');
    }

    const { error: updErr } = await this.admin
      .from('email_campaigns')
      .update({
        status: 'approved',
        approved_by: UUID_REGEX.test(actor.id) ? actor.id : null,
        approved_at: new Date().toISOString(),
      })
      .eq('id', campaignId)
      .eq('organization_id', organizationId);
    assertNoDbError(updErr, 'approveCampaign_update');

    const detail = await this.getCampaignDetail(organizationId, campaignId);
    if (!detail) return null;

    await this.createNotification({
      organizationId,
      userId: null,
      type: 'campaign_result',
      title: `Campaign approved: ${detail.campaign.name}`,
      message: `${actor.fullName} approved campaign "${detail.campaign.name}". Ready for provider dispatch.`,
      relatedEntityType: 'campaign',
      relatedEntityId: detail.campaign.id,
    });

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.approved',
      entityType: 'email_campaign',
      entityId: detail.campaign.id,
      summary: `Explicitly approved email campaign "${detail.campaign.name}"`,
    });

    return detail.campaign;
  }

  async isEmailUnsubscribed(organizationId: string, email: string): Promise<boolean> {
    const norm = email.trim().toLowerCase();
    const { data, error } = await this.admin
      .from('unsubscribe_records')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('email', norm)
      .maybeSingle();
    assertNoDbError(error, 'isEmailUnsubscribed');
    return Boolean(data);
  }

  async beginCampaignDispatch(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; pendingRecipients: EmailRecipientRecord[] }> {
    if (!UUID_REGEX.test(campaignId)) {
      throw new Error('CAMPAIGN_NOT_FOUND');
    }

    // Atomic conditional transition: approved -> sending
    const { data: lockedRow, error: lockErr } = await this.admin
      .from('email_campaigns')
      .update({ status: 'sending' })
      .eq('id', campaignId)
      .eq('organization_id', organizationId)
      .eq('status', 'approved')
      .eq('consent_confirmed', true)
      .select('id')
      .maybeSingle();
    assertNoDbError(lockErr, 'beginCampaignDispatch_lock');

    if (!lockedRow) {
      const { data: current } = await this.admin
        .from('email_campaigns')
        .select('status, consent_confirmed')
        .eq('id', campaignId)
        .eq('organization_id', organizationId)
        .maybeSingle();
      if (!current) throw new Error('CAMPAIGN_NOT_FOUND');
      const cur = current as { status: string; consent_confirmed: boolean };
      if (cur.status === 'sending' || cur.status === 'sent') {
        throw new Error('CAMPAIGN_ALREADY_DISPATCHING_OR_SENT');
      }
      if (!cur.consent_confirmed) throw new Error('CONSENT_CONFIRMATION_REQUIRED');
      throw new Error('CAMPAIGN_APPROVAL_REQUIRED');
    }

    const detail = await this.getCampaignDetail(organizationId, campaignId);
    if (!detail) throw new Error('CAMPAIGN_NOT_FOUND');
    return {
      campaign: detail.campaign,
      pendingRecipients: detail.recipients.filter((r) => r.status === 'pending'),
    };
  }

  async revertCampaignDispatchLock(organizationId: string, campaignId: string): Promise<void> {
    if (!UUID_REGEX.test(campaignId)) return;
    await this.admin
      .from('email_campaigns')
      .update({ status: 'approved' })
      .eq('id', campaignId)
      .eq('organization_id', organizationId)
      .eq('status', 'sending');
  }

  async finalizeCampaignDispatch(
    organizationId: string,
    campaignId: string,
    providerUsed: 'resend' | 'ses',
    results: DispatchResultInput[],
    actor: UserProfile,
  ): Promise<EmailCampaign | null> {
    if (!UUID_REGEX.test(campaignId)) return null;
    const now = new Date().toISOString();
    let delivered = 0;
    let bounced = 0;

    for (const item of results) {
      if (item.suppressed) {
        await this.admin
          .from('email_recipients')
          .update({
            status: 'suppressed',
            error_message: item.error || 'Email is on organization unsubscribe suppression list',
          })
          .eq('id', item.recipientId)
          .eq('campaign_id', campaignId);
      } else if (item.success) {
        delivered += 1;
        await this.admin
          .from('email_recipients')
          .update({
            status: 'sent',
            sent_at: now,
            provider_message_id: item.messageId || null,
          })
          .eq('id', item.recipientId)
          .eq('campaign_id', campaignId);
        await this.admin.from('email_events').insert({
          organization_id: organizationId,
          campaign_id: campaignId,
          recipient_id: item.recipientId,
          event_type: 'sent',
          provider_payload: { messageId: item.messageId || null },
        });
      } else {
        bounced += 1;
        await this.admin
          .from('email_recipients')
          .update({
            status: 'failed',
            error_message: item.error || 'Provider delivery error',
          })
          .eq('id', item.recipientId)
          .eq('campaign_id', campaignId);
        await this.admin.from('email_events').insert({
          organization_id: organizationId,
          campaign_id: campaignId,
          recipient_id: item.recipientId,
          event_type: 'failed',
          provider_payload: { error: item.error || 'Provider delivery error' },
        });
      }
    }

    const { error: updErr } = await this.admin
      .from('email_campaigns')
      .update({
        provider_used: providerUsed,
        status: delivered > 0 ? 'sent' : 'failed',
        sent_at: delivered > 0 ? now : null,
      })
      .eq('id', campaignId)
      .eq('organization_id', organizationId);
    assertNoDbError(updErr, 'finalizeCampaignDispatch_update');

    const detail = await this.getCampaignDetail(organizationId, campaignId);
    if (!detail) return null;

    await this.appendActivityLog({
      organizationId,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'campaign.dispatched',
      entityType: 'email_campaign',
      entityId: detail.campaign.id,
      summary: `Dispatched campaign "${detail.campaign.name}" via ${providerUsed} (${delivered} sent, ${bounced} failed)`,
    });

    return detail.campaign;
  }

  async listUnsubscribes(organizationId: string): Promise<UnsubscribeRecord[]> {
    const { data, error } = await this.admin
      .from('unsubscribe_records')
      .select('*')
      .eq('organization_id', organizationId)
      .order('unsubscribed_at', { ascending: false });
    assertNoDbError(error, 'listUnsubscribes');
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        organizationId: String(r.organization_id),
        email: String(r.email),
        reason: (r.reason as string | null) ?? null,
        unsubscribedAt: String(r.unsubscribed_at),
      };
    });
  }

  async addUnsubscribe(
    organizationId: string,
    email: string,
    reason?: string,
  ): Promise<UnsubscribeRecord> {
    const norm = email.trim().toLowerCase();
    const { data: existing, error: exErr } = await this.admin
      .from('unsubscribe_records')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('email', norm)
      .maybeSingle();
    assertNoDbError(exErr, 'addUnsubscribe_check');
    if (existing) {
      const r = existing as Record<string, unknown>;
      return {
        id: String(r.id),
        organizationId: String(r.organization_id),
        email: String(r.email),
        reason: (r.reason as string | null) ?? null,
        unsubscribedAt: String(r.unsubscribed_at),
      };
    }

    const { data: inserted, error: insErr } = await this.admin
      .from('unsubscribe_records')
      .insert({
        organization_id: organizationId,
        email: norm,
        reason: reason?.trim() || 'Recipient opted out',
      })
      .select('*')
      .single();
    assertNoDbError(insErr, 'addUnsubscribe_insert');

    await this.admin
      .from('email_recipients')
      .update({ status: 'unsubscribed' })
      .eq('organization_id', organizationId)
      .eq('email', norm)
      .eq('status', 'pending');

    const r = inserted as Record<string, unknown>;
    return {
      id: String(r.id),
      organizationId: String(r.organization_id),
      email: String(r.email),
      reason: (r.reason as string | null) ?? null,
      unsubscribedAt: String(r.unsubscribed_at),
    };
  }

  // --- Notifications ---
  private mapNotification(row: Record<string, unknown>): AppNotification {
    return {
      id: String(row.id),
      organizationId: String(row.organization_id),
      userId: (row.user_id as string | null) ?? null,
      type: row.type as NotificationType,
      title: String(row.title),
      message: String(row.message),
      relatedEntityType:
        (row.related_entity_type as AppNotification['relatedEntityType']) ?? null,
      relatedEntityId: (row.related_entity_id as string | null) ?? null,
      isRead: Boolean(row.is_read),
      createdAt: String(row.created_at),
    };
  }

  async listNotifications(organizationId: string, userId: string): Promise<AppNotification[]> {
    const filter = UUID_REGEX.test(userId)
      ? `user_id.is.null,user_id.eq.${userId}`
      : 'user_id.is.null';
    const { data, error } = await this.admin
      .from('notifications')
      .select('*')
      .eq('organization_id', organizationId)
      .or(filter)
      .order('created_at', { ascending: false });
    assertNoDbError(error, 'listNotifications');
    return (data ?? []).map((r) => this.mapNotification(r as Record<string, unknown>));
  }

  async markNotificationRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): Promise<AppNotification | null> {
    if (!UUID_REGEX.test(notificationId)) return null;
    const filter = UUID_REGEX.test(userId)
      ? `user_id.is.null,user_id.eq.${userId}`
      : 'user_id.is.null';

    const { data, error } = await this.admin
      .from('notifications')
      .update({ is_read: true })
      .eq('id', notificationId)
      .eq('organization_id', organizationId)
      .or(filter)
      .select('*')
      .maybeSingle();
    assertNoDbError(error, 'markNotificationRead');
    return data ? this.mapNotification(data as Record<string, unknown>) : null;
  }

  async markAllNotificationsRead(organizationId: string, userId: string): Promise<number> {
    const filter = UUID_REGEX.test(userId)
      ? `user_id.is.null,user_id.eq.${userId}`
      : 'user_id.is.null';
    const { data, error } = await this.admin
      .from('notifications')
      .update({ is_read: true })
      .eq('organization_id', organizationId)
      .eq('is_read', false)
      .or(filter)
      .select('id');
    assertNoDbError(error, 'markAllNotificationsRead');
    return (data ?? []).length;
  }

  // --- Activity Logs ---
  async listActivityLogs(organizationId: string, actorRole: UserRole): Promise<ActivityLog[]> {
    let query = this.admin
      .from('activity_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    if (actorRole !== 'super_admin') {
      query = query.eq('organization_id', organizationId);
    }
    const { data, error } = await query;
    assertNoDbError(error, 'listActivityLogs');
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        organizationId: String(r.organization_id),
        actorId: String(r.actor_id || ''),
        actorName: String(r.actor_name),
        actorRole: String(r.actor_role) as UserRole,
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        summary: String(r.summary),
        createdAt: String(r.created_at),
      };
    });
  }

  // --- Dashboard & Analytics (computed from live PostgreSQL records) ---
  async getDashboardSummary(organizationId: string, actor: UserProfile): Promise<DashboardSummary> {
    const [orgBusinesses, orgLeads, orgVisits, orgCampaigns, orgEvents, orgLogs] =
      await Promise.all([
        this.searchBusinesses(organizationId, {}),
        this.listLeads(organizationId, actor),
        this.listVisits(organizationId, actor),
        this.listCampaigns(organizationId),
        this.listDiscoveryEvents(organizationId),
        this.listActivityLogs(organizationId, actor.role),
      ]);

    const categoryMap = new Map<string, number>();
    const dayBuckets = new Map<string, number>();
    for (const biz of orgBusinesses) {
      categoryMap.set(biz.category, (categoryMap.get(biz.category) || 0) + 1);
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
        installationsCompleted: orgLeads.filter((l) => l.status === 'installation_completed').length,
      },
      recentDiscoveries: orgEvents.slice(0, 5),
      recentActivity: orgLogs.slice(0, 6),
      discoveryTrend,
      categoryBreakdown: Array.from(categoryMap.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  async getAnalyticsReport(organizationId: string): Promise<AnalyticsReport> {
    const adminSystemActor: UserProfile = {
      id: '00000000-0000-0000-0000-000000000000',
      email: 'analytics@internal',
      fullName: 'Analytics',
      role: 'organization_admin',
      organizationId,
      organizationName: '',
      assignedAreas: [],
      isActive: true,
      createdAt: '',
      updatedAt: '',
    };

    const [orgBusinesses, orgLeads, orgVisits, orgCampaigns, orgAgents] = await Promise.all([
      this.searchBusinesses(organizationId, {}),
      this.listLeads(organizationId, adminSystemActor),
      this.listVisits(organizationId, adminSystemActor),
      this.listCampaigns(organizationId),
      this.listAgentsForOrganization(organizationId),
    ]);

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
