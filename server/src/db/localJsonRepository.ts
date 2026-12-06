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
  EmailCampaign,
  EmailRecipientRecord,
  GooglePlaceReference,
  Lead,
  MonitoredArea,
  Organization,
  RoutePlan,
  UnsubscribeRecord,
  UserProfile,
  UserRole,
  VisitRecord,
  VisitStatus,
} from '@samadhan/shared';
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
import { verifyPassword } from './seedData.js';
import { SamadhanStore, sanitizeUser, type StoreOptions } from './store.js';

export class LocalJsonRepository implements SamadhanRepository {
  readonly mode = 'local_sandbox' as const;
  private readonly store: SamadhanStore;

  constructor(options: StoreOptions = {}) {
    this.store = new SamadhanStore(options);
  }

  async findUserById(id: string): Promise<UserProfile | null> {
    const rec = this.store.findUserById(id);
    return rec ? sanitizeUser(rec) : null;
  }

  async findUserByEmail(email: string): Promise<UserProfile | null> {
    const rec = this.store.findUserByEmail(email);
    return rec ? sanitizeUser(rec) : null;
  }

  async authenticateWithPassword(
    email: string,
    password: string,
  ): Promise<{ user: UserProfile } | null> {
    const rec = this.store.findUserByEmail(email);
    if (!rec || !rec.isActive) return null;
    if (!verifyPassword(password, rec.passwordHash, rec.passwordSalt)) return null;
    return { user: sanitizeUser(rec) };
  }

  async registerUser(
    input: RegisterUserInput,
  ): Promise<{ user: UserProfile; organization: Organization }> {
    return this.store.registerUser(input);
  }

  async listOrganizations(actor: UserProfile): Promise<Organization[]> {
    return this.store.listOrganizations(actor);
  }

  async listUsersForOrganization(
    organizationId: string,
    actorRole: UserRole,
  ): Promise<UserProfile[]> {
    return this.store.listUsersForOrganization(organizationId, actorRole);
  }

  async listAgentsForOrganization(organizationId: string): Promise<UserProfile[]> {
    return this.store.listAgentsForOrganization(organizationId);
  }

  async updateMemberRoleAndAreas(
    organizationId: string,
    targetUserId: string,
    updates: { role?: UserRole; assignedAreas?: string[]; isActive?: boolean },
    actor: UserProfile,
  ): Promise<UserProfile | null> {
    return this.store.updateMemberRoleAndAreas(organizationId, targetUserId, updates, actor);
  }

  async listCategories(organizationId: string): Promise<BusinessCategory[]> {
    return this.store.listCategories(organizationId);
  }

  async addCustomCategory(organizationId: string, name: string): Promise<BusinessCategory> {
    return this.store.addCustomCategory(organizationId, name);
  }

  async listSources(): Promise<BusinessSource[]> {
    return this.store.listSources();
  }

  async searchBusinesses(
    organizationId: string,
    filters: BusinessSearchFilters,
  ): Promise<BusinessWithOperationalContext[]> {
    return this.store.searchBusinesses(organizationId, filters);
  }

  async getBusinessDetail(
    organizationId: string,
    businessId: string,
  ): Promise<{
    business: BusinessWithOperationalContext;
    lead: Lead | null;
    visits: VisitRecord[];
  } | null> {
    return this.store.getBusinessDetail(organizationId, businessId);
  }

  async createBusiness(
    organizationId: string,
    input: CreateBusinessInput,
    actor: UserProfile,
  ): Promise<{ business: Business; duplicatePrevented: boolean; duplicateReason?: string }> {
    return this.store.createBusiness(organizationId, input, actor);
  }

  async upsertGooglePlaceReference(
    organizationId: string,
    input: UpsertGooglePlaceReferenceInput,
  ): Promise<{ reference: GooglePlaceReference; alreadyExisted: boolean }> {
    return this.store.upsertGooglePlaceReference(organizationId, input);
  }

  async listGooglePlaceReferences(
    organizationId: string,
    options?: { now?: Date },
  ): Promise<GooglePlaceReference[]> {
    return this.store.listGooglePlaceReferences(organizationId, options);
  }

  async purgeExpiredGooglePlaceCoordinates(
    organizationId?: string,
    now?: Date,
  ): Promise<number> {
    return this.store.purgeExpiredGooglePlaceCoordinates(organizationId, now);
  }

  async listMonitoredAreas(organizationId: string): Promise<MonitoredArea[]> {
    return this.store.listMonitoredAreas(organizationId);
  }

  async listDiscoveryEvents(organizationId: string): Promise<DiscoveryEvent[]> {
    return this.store.listDiscoveryEvents(organizationId);
  }

  async createMonitoredArea(
    organizationId: string,
    input: CreateMonitoredAreaInput,
    actor: UserProfile,
  ): Promise<MonitoredArea> {
    return this.store.createMonitoredArea(organizationId, input, actor);
  }

  async toggleMonitoredArea(
    organizationId: string,
    areaId: string,
    isActive: boolean,
  ): Promise<MonitoredArea | null> {
    return this.store.toggleMonitoredArea(organizationId, areaId, isActive);
  }

  async recordRadarExecution(
    organizationId: string,
    areaId: string,
    discovered: RadarDiscoveredEventInput[],
    actor: UserProfile,
  ): Promise<MonitoredArea | null> {
    return this.store.recordRadarExecution(organizationId, areaId, discovered, actor);
  }

  async listLeads(
    organizationId: string,
    actor: UserProfile,
    filters?: LeadFilters,
  ): Promise<Lead[]> {
    return this.store.listLeads(organizationId, actor, filters);
  }

  async saveLead(
    organizationId: string,
    input: SaveLeadInput,
    actor: UserProfile,
  ): Promise<Lead> {
    return this.store.saveLead(organizationId, input, actor);
  }

  async updateLead(
    organizationId: string,
    leadId: string,
    input: UpdateLeadInput,
    actor: UserProfile,
  ): Promise<Lead | null> {
    return this.store.updateLead(organizationId, leadId, input, actor);
  }

  async bulkUpdateLeads(
    organizationId: string,
    input: BulkLeadUpdateInput,
    actor: UserProfile,
  ): Promise<Lead[]> {
    return this.store.bulkUpdateLeads(organizationId, input, actor);
  }

  async listVisits(organizationId: string, actor: UserProfile): Promise<VisitRecord[]> {
    return this.store.listVisits(organizationId, actor);
  }

  async createVisit(
    organizationId: string,
    input: CreateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord> {
    return this.store.createVisit(organizationId, input, actor);
  }

  async updateVisit(
    organizationId: string,
    visitId: string,
    input: UpdateVisitInput,
    actor: UserProfile,
  ): Promise<VisitRecord | null> {
    return this.store.updateVisit(organizationId, visitId, input, actor);
  }

  async listRoutePlans(organizationId: string, actor: UserProfile): Promise<RoutePlan[]> {
    return this.store.listRoutePlans(organizationId, actor);
  }

  async createRoutePlan(
    organizationId: string,
    input: CreateRoutePlanInput,
    actor: UserProfile,
  ): Promise<RoutePlan> {
    return this.store.createRoutePlan(organizationId, input, actor);
  }

  async updateRouteStop(
    organizationId: string,
    planId: string,
    stopId: string,
    visitStatus: VisitStatus,
    actor: UserProfile,
  ): Promise<RoutePlan | null> {
    return this.store.updateRouteStop(organizationId, planId, stopId, visitStatus, actor);
  }

  async reorderRouteStops(
    organizationId: string,
    planId: string,
    stopIdsInOrder: string[],
    actor: UserProfile,
  ): Promise<RoutePlan | null> {
    return this.store.reorderRouteStops(organizationId, planId, stopIdsInOrder, actor);
  }

  async listCampaigns(organizationId: string): Promise<EmailCampaign[]> {
    return this.store.listCampaigns(organizationId);
  }

  async getCampaignDetail(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] } | null> {
    return this.store.getCampaignDetail(organizationId, campaignId);
  }

  async createCampaign(
    organizationId: string,
    input: CreateCampaignInput,
    actor: UserProfile,
  ): Promise<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] }> {
    return this.store.createCampaign(organizationId, input, actor);
  }

  async approveCampaign(
    organizationId: string,
    campaignId: string,
    actor: UserProfile,
  ): Promise<EmailCampaign | null> {
    return this.store.approveCampaign(organizationId, campaignId, actor);
  }

  async isEmailUnsubscribed(organizationId: string, email: string): Promise<boolean> {
    return this.store.isEmailUnsubscribed(organizationId, email);
  }

  async beginCampaignDispatch(
    organizationId: string,
    campaignId: string,
  ): Promise<{ campaign: EmailCampaign; pendingRecipients: EmailRecipientRecord[] }> {
    return this.store.beginCampaignDispatch(organizationId, campaignId);
  }

  async revertCampaignDispatchLock(organizationId: string, campaignId: string): Promise<void> {
    this.store.revertCampaignDispatchLock(organizationId, campaignId);
  }

  async finalizeCampaignDispatch(
    organizationId: string,
    campaignId: string,
    providerUsed: 'resend' | 'ses',
    results: DispatchResultInput[],
    actor: UserProfile,
  ): Promise<EmailCampaign | null> {
    return this.store.finalizeCampaignDispatch(
      organizationId,
      campaignId,
      providerUsed,
      results,
      actor,
    );
  }

  async listUnsubscribes(organizationId: string): Promise<UnsubscribeRecord[]> {
    return this.store.listUnsubscribes(organizationId);
  }

  async addUnsubscribe(
    organizationId: string,
    email: string,
    reason?: string,
  ): Promise<UnsubscribeRecord> {
    return this.store.addUnsubscribe(organizationId, email, reason);
  }

  async listNotifications(organizationId: string, userId: string): Promise<AppNotification[]> {
    return this.store.listNotifications(organizationId, userId);
  }

  async markNotificationRead(
    organizationId: string,
    userId: string,
    notificationId: string,
  ): Promise<AppNotification | null> {
    return this.store.markNotificationRead(organizationId, userId, notificationId);
  }

  async markAllNotificationsRead(organizationId: string, userId: string): Promise<number> {
    return this.store.markAllNotificationsRead(organizationId, userId);
  }

  async listActivityLogs(organizationId: string, actorRole: UserRole): Promise<ActivityLog[]> {
    return this.store.listActivityLogs(organizationId, actorRole);
  }

  async getDashboardSummary(organizationId: string, actor: UserProfile): Promise<DashboardSummary> {
    return this.store.getDashboardSummary(organizationId, actor);
  }

  async getAnalyticsReport(organizationId: string): Promise<AnalyticsReport> {
    return this.store.getAnalyticsReport(organizationId);
  }
}
