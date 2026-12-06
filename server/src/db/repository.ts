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
  LeadStatus,
  MonitoredArea,
  Organization,
  RoutePlan,
  UnsubscribeRecord,
  UserProfile,
  UserRole,
  VisitRecord,
  VisitStatus,
} from '@samadhan/shared';

export interface RegisterUserInput {
  email: string;
  password: string;
  fullName: string;
  organizationName: string;
  role?: UserRole;
  phone?: string;
}

export interface BusinessSearchFilters {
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
}

export interface CreateBusinessInput {
  name: string;
  category: string;
  isCustomCategory?: boolean;
  address: string;
  locality?: string;
  district?: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinatesVerified?: boolean;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  discoveryState?: DiscoveryState;
  sourceId?: string;
  sourceKey?: string;
  sourceName?: string;
  sourceReferenceUrl?: string | null;
  externalPlaceId?: string | null;
  notes?: string | null;
  isSampleData?: boolean;
}

export interface UpsertGooglePlaceReferenceInput {
  placeId: string;
  latitude?: number | null;
  longitude?: number | null;
  ttlDays?: number;
  linkedBusinessId?: string | null;
  now?: Date;
}

export interface CreateMonitoredAreaInput {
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
}

export interface RadarDiscoveredEventInput {
  businessId: string;
  businessName: string;
  category: string;
  city: string;
  discoveryState: DiscoveryState;
  sourceName: string;
  sourceReference: string;
  confidenceNote: string;
  isDuplicatePrevented: boolean;
}

export interface LeadFilters {
  status?: LeadStatus;
  assignedAgentId?: string;
  search?: string;
  sortBy?: 'updatedAt' | 'createdAt' | 'businessName' | 'followUpDate';
}

export interface SaveLeadInput {
  businessId: string;
  status?: LeadStatus;
  assignedAgentId?: string | null;
  followUpDate?: string | null;
  note?: string;
}

export interface UpdateLeadInput {
  status?: LeadStatus;
  assignedAgentId?: string | null;
  followUpDate?: string | null;
  note?: string;
}

export interface BulkLeadUpdateInput {
  leadIds: string[];
  status?: LeadStatus;
  assignedAgentId?: string | null;
}

export interface CreateVisitInput {
  leadId: string;
  status: VisitStatus;
  scheduledFor?: string | null;
  notes?: string | null;
  installationReference?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

export interface UpdateVisitInput {
  status?: VisitStatus;
  notes?: string | null;
  installationReference?: string | null;
  visitedAt?: string | null;
}

export interface CreateRoutePlanInput {
  name: string;
  plannedDate: string;
  agentId?: string;
  businessIds: string[];
  optimizationAvailable: boolean;
}

export interface CreateCampaignInput {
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
}

export interface DispatchResultInput {
  recipientId: string;
  success: boolean;
  suppressed?: boolean;
  messageId?: string;
  error?: string;
}

export interface SamadhanRepository {
  readonly mode: 'supabase' | 'local_sandbox';

  // Auth & Members
  findUserById(id: string): Promise<UserProfile | null>;
  findUserByEmail(email: string): Promise<UserProfile | null>;
  authenticateWithPassword(
    email: string,
    password: string,
  ): Promise<{ user: UserProfile; token?: string } | null>;
  registerUser(
    input: RegisterUserInput,
  ): Promise<{ user: UserProfile; organization: Organization; token?: string }>;
  listOrganizations(actor: UserProfile): Promise<Organization[]>;
  listUsersForOrganization(organizationId: string, actorRole: UserRole): Promise<UserProfile[]>;
  listAgentsForOrganization(organizationId: string): Promise<UserProfile[]>;
  updateMemberRoleAndAreas(
    organizationId: string,
    targetUserId: string,
    updates: { role?: UserRole; assignedAreas?: string[]; isActive?: boolean },
    actor: UserProfile,
  ): Promise<UserProfile | null>;

  // Categories & Sources
  listCategories(organizationId: string): Promise<BusinessCategory[]>;
  addCustomCategory(organizationId: string, name: string): Promise<BusinessCategory>;
  listSources(): Promise<BusinessSource[]>;

  // Businesses & Discovery
  searchBusinesses(
    organizationId: string,
    filters: BusinessSearchFilters,
  ): Promise<BusinessWithOperationalContext[]>;
  getBusinessDetail(
    organizationId: string,
    businessId: string,
  ): Promise<{
    business: BusinessWithOperationalContext;
    lead: Lead | null;
    visits: VisitRecord[];
  } | null>;
  createBusiness(
    organizationId: string,
    input: CreateBusinessInput,
    actor: UserProfile,
  ): Promise<{ business: Business; duplicatePrevented: boolean; duplicateReason?: string }>;

  // Permitted Google Place ID retention & <=30-day coordinate cache
  upsertGooglePlaceReference(
    organizationId: string,
    input: UpsertGooglePlaceReferenceInput,
  ): Promise<{ reference: GooglePlaceReference; alreadyExisted: boolean }>;
  listGooglePlaceReferences(
    organizationId: string,
    options?: { now?: Date },
  ): Promise<GooglePlaceReference[]>;
  purgeExpiredGooglePlaceCoordinates(organizationId?: string, now?: Date): Promise<number>;

  // AI Business Radar
  listMonitoredAreas(organizationId: string): Promise<MonitoredArea[]>;
  listDiscoveryEvents(organizationId: string): Promise<DiscoveryEvent[]>;
  createMonitoredArea(
    organizationId: string,
    input: CreateMonitoredAreaInput,
    actor: UserProfile,
  ): Promise<MonitoredArea>;
  toggleMonitoredArea(
    organizationId: string,
    areaId: string,
    isActive: boolean,
  ): Promise<MonitoredArea | null>;
  recordRadarExecution(
    organizationId: string,
    areaId: string,
    discovered: RadarDiscoveredEventInput[],
    actor: UserProfile,
  ): Promise<MonitoredArea | null>;

  // Leads
  listLeads(organizationId: string, actor: UserProfile, filters?: LeadFilters): Promise<Lead[]>;
  saveLead(organizationId: string, input: SaveLeadInput, actor: UserProfile): Promise<Lead>;
  updateLead(
    organizationId: string,
    leadId: string,
    input: UpdateLeadInput,
    actor: UserProfile,
  ): Promise<Lead | null>;
  bulkUpdateLeads(
    organizationId: string,
    input: BulkLeadUpdateInput,
    actor: UserProfile,
  ): Promise<Lead[]>;

  // Field Ops / Visits
  listVisits(organizationId: string, actor: UserProfile): Promise<VisitRecord[]>;
  createVisit(
    organizationId: string,
    input: CreateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord>;
  updateVisit(
    organizationId: string,
    visitId: string,
    input: UpdateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord | null>;

  // Route Planning
  listRoutePlans(organizationId: string, actor: UserProfile): Promise<RoutePlan[]>;
  createRoutePlan(
    organizationId: string,
    input: CreateRoutePlanInput,
    actor: UserProfile,
  ): Promise<RoutePlan>;
  updateRouteStop(
    organizationId: string,
    planId: string,
    stopId: string,
    visitStatus: VisitStatus,
    actor: UserProfile,
  ): Promise<RoutePlan | null>;
  reorderRouteStops(
    organizationId: string,
    planId: string,
    stopIdsInOrder: string[],
    actor: UserProfile,
  ): Promise<RoutePlan | null>;

  // Campaigns & Compliance
  listCampaigns(organizationId: string): Promise<EmailCampaign[]>;
  getCampaignDetail(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] } | null>;
  createCampaign(
    organizationId: string,
    input: CreateCampaignInput,
    actor: UserProfile,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] }>;
  approveCampaign(
    organizationId: string,
    campaignId: string,
    actor: UserProfile,
  ): Promise<EmailCampaign | null>;
  isEmailUnsubscribed(organizationId: string, email: string): Promise<boolean>;
  beginCampaignDispatch(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; pendingRecipients: EmailRecipientRecord[] }>;
  revertCampaignDispatchLock(organizationId: string, campaignId: string): Promise<void>;
  finalizeCampaignDispatch(
    organizationId: string,
    campaignId: string,
    providerUsed: 'resend' | 'ses',
    results: DispatchResultInput[],
    actor: UserProfile,
  ): Promise<EmailCampaign | null>;
  listUnsubscribes(organizationId: string): Promise<UnsubscribeRecord[]>;
  addUnsubscribe(
    organizationId: string,
    email: string,
    reason?: string,
  ): Promise<UnsubscribeRecord>;

  // Notifications, Logs & Reporting
  listNotifications(organizationId: string, userId: string): Promise<AppNotification[]>;
  markNotificationRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): Promise<AppNotification | null>;
  markAllNotificationsRead(organizationId: string, userId: string): Promise<number>;
  listActivityLogs(organizationId: string, actorRole: UserRole): Promise<ActivityLog[]>;
  getDashboardSummary(organizationId: string, actor: UserProfile): Promise<DashboardSummary>;
  getAnalyticsReport(organizationId: string): Promise<AnalyticsReport>;
}
