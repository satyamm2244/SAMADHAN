export type UserRole =
  | 'super_admin'
  | 'organization_admin'
  | 'sales_manager'
  | 'field_agent';

export type DiscoveryState =
  | 'newly_listed_online'
  | 'opening_announced'
  | 'confirmed_physically_open'
  | 'existing_updated';

export type ContactVerificationStatus =
  | 'unverified'
  | 'verified'
  | 'unavailable';

export type LeadStatus =
  | 'new'
  | 'not_contacted'
  | 'contacted'
  | 'interested'
  | 'not_interested'
  | 'follow_up_required'
  | 'visit_scheduled'
  | 'visited'
  | 'converted'
  | 'installation_completed';

export type VisitStatus =
  | 'pending'
  | 'on_the_way'
  | 'visited'
  | 'follow_up_required'
  | 'not_interested'
  | 'installation_completed';

export type EmailCampaignStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'scheduled'
  | 'sending'
  | 'sent'
  | 'paused'
  | 'failed';

export type NotificationType =
  | 'new_discovery'
  | 'opening_announcement'
  | 'business_info_change'
  | 'lead_assigned'
  | 'upcoming_visit'
  | 'follow_up_reminder'
  | 'campaign_result'
  | 'agent_activity';

export type MonitoringFrequency = 'hourly' | 'daily' | 'weekly';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  industryFocus: string;
  country: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  role: UserRole;
  organizationId: string;
  organizationName: string;
  assignedAreas: string[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessCategory {
  id: string;
  name: string;
  slug: string;
  isCustom: boolean;
  organizationId?: string | null;
}

export interface BusinessSource {
  id: string;
  key: string;
  name: string;
  sourceType: 'licensed_directory' | 'places_api' | 'public_website' | 'public_announcement' | 'manual_entry';
  attributionText: string;
  isConfigured: boolean;
}

export interface Business {
  id: string;
  organizationId: string;
  name: string;
  normalizedName: string;
  category: string;
  isCustomCategory: boolean;
  address: string;
  locality: string;
  district: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  sourceId: string;
  sourceName: string;
  sourceReferenceUrl?: string | null;
  externalPlaceId?: string | null;
  discoveryDate: string;
  lastVerificationDate: string;
  discoveryState: DiscoveryState;
  contactVerificationStatus: ContactVerificationStatus;
  isNewBusiness: boolean;
  isSampleData: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GooglePlaceReference {
  id: string;
  organizationId: string;
  placeId: string;
  cachedLatitude: number | null;
  cachedLongitude: number | null;
  coordinatesCachedAt: string | null;
  coordinatesExpiresAt: string | null;
  linkedBusinessId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessWithOperationalContext extends Business {
  leadId?: string | null;
  leadStatus?: LeadStatus | null;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  visitCount: number;
  lastVisitAt?: string | null;
  lastVisitStatus?: VisitStatus | null;
}

export interface MonitoredArea {
  id: string;
  organizationId: string;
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
  frequency: MonitoringFrequency;
  isActive: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
  totalDiscovered: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryEvent {
  id: string;
  organizationId: string;
  monitoredAreaId?: string | null;
  businessId: string;
  businessName: string;
  category: string;
  city: string;
  discoveryState: DiscoveryState;
  sourceName: string;
  sourceReference: string;
  confidenceNote: string;
  isDuplicatePrevented: boolean;
  isSampleData: boolean;
  discoveredAt: string;
}

export interface LeadNote {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface Lead {
  id: string;
  organizationId: string;
  businessId: string;
  businessName: string;
  businessCategory: string;
  businessAddress: string;
  businessCity: string;
  businessState: string;
  businessPhone?: string | null;
  businessEmail?: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  status: LeadStatus;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  followUpDate?: string | null;
  lastContactedAt?: string | null;
  notes: LeadNote[];
  isSampleData: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VisitRecord {
  id: string;
  organizationId: string;
  leadId: string;
  businessId: string;
  businessName: string;
  businessAddress: string;
  businessCity: string;
  agentId: string;
  agentName: string;
  status: VisitStatus;
  scheduledFor?: string | null;
  visitedAt?: string | null;
  notes?: string | null;
  installationReference?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  isSampleData: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RouteStop {
  id: string;
  routePlanId: string;
  stopOrder: number;
  businessId: string;
  leadId?: string | null;
  businessName: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  visitStatus: VisitStatus;
  notes?: string | null;
}

export interface RoutePlan {
  id: string;
  organizationId: string;
  agentId: string;
  agentName: string;
  name: string;
  plannedDate: string;
  optimizationMode: 'manual_order' | 'provider_optimized';
  optimizationNote: string;
  stops: RouteStop[];
  createdAt: string;
  updatedAt: string;
}

export interface EmailRecipientRecord {
  id: string;
  campaignId: string;
  leadId?: string | null;
  businessId: string;
  businessName: string;
  email: string;
  status: 'pending' | 'sent' | 'delivered' | 'bounced' | 'replied' | 'unsubscribed' | 'suppressed' | 'failed';
  sentAt?: string | null;
  errorMessage?: string | null;
}

export interface EmailCampaign {
  id: string;
  organizationId: string;
  name: string;
  subject: string;
  bodyTemplate: string;
  targetCategories: string[];
  targetCities: string[];
  status: EmailCampaignStatus;
  consentConfirmed: boolean;
  lawfulSourceNote: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  scheduledFor?: string | null;
  sentAt?: string | null;
  providerUsed: 'resend' | 'ses' | 'none';
  recipientCount: number;
  deliveredCount: number;
  bouncedCount: number;
  replyCount: number;
  unsubscribedCount: number;
  aiAssisted: boolean;
  isSampleData: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  organizationId: string;
  userId?: string | null;
  type: NotificationType;
  title: string;
  message: string;
  relatedEntityType?: 'business' | 'lead' | 'visit' | 'campaign' | 'radar' | null;
  relatedEntityId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  organizationId: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface UnsubscribeRecord {
  id: string;
  organizationId: string;
  email: string;
  reason?: string | null;
  unsubscribedAt: string;
}

export interface OsmMapBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export type OsmElementType = 'node' | 'way' | 'relation';

export interface OsmDiscoveryCandidate {
  osmType: OsmElementType;
  osmId: number;
  osmIdentifier: string;
  name: string;
  category: string;
  osmTags: Record<string, string>;
  address: string;
  locality: string;
  city: string;
  state: string;
  country: string;
  postalCode?: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  sourceReferenceUrl: string;
  attribution: string;
  license: 'ODbL-1.0';
  displayOnly: true;
  alreadyInCrm?: boolean;
  existingBusinessId?: string | null;
  duplicateReason?: string | null;
}

export interface IntegrationStatus {
  database: {
    mode: 'supabase' | 'local_sandbox';
    configured: boolean;
    label: string;
  };
  ai: {
    configured: boolean;
    provider: 'openai' | 'none';
    model?: string;
  };
  discovery: {
    googlePlacesConfigured: boolean;
    osmDiscoveryConfigured?: boolean;
    osmAttribution?: string;
    licensedDirectoryConfigured: boolean;
    activeAdapters: string[];
    coverageNote: string;
  };
  maps: {
    googleMapsConfigured: boolean;
    mapboxConfigured: boolean;
    routeOptimizationAvailable: boolean;
    defaultMapProvider: string;
  };
  email: {
    configured: boolean;
    provider: 'resend' | 'ses' | 'none';
    fromAddress?: string;
  };
}

export interface DashboardSummary {
  isSampleDataIncluded: boolean;
  metrics: {
    totalBusinesses: number;
    newlyDiscoveredBusinesses: number;
    businessesWithEmail: number;
    totalSavedLeads: number;
    pendingVisits: number;
    completedVisits: number;
    activeEmailCampaigns: number;
    convertedLeads: number;
    installationsCompleted: number;
  };
  recentDiscoveries: DiscoveryEvent[];
  recentActivity: ActivityLog[];
  discoveryTrend: Array<{ label: string; count: number }>;
  categoryBreakdown: Array<{ category: string; count: number }>;
}

export interface AnalyticsReport {
  isSampleDataIncluded: boolean;
  businessesByArea: Array<{ area: string; count: number }>;
  businessesByCategory: Array<{ category: string; count: number }>;
  discoveriesOverTime: Array<{ period: string; newBusinesses: number; confirmedOpen: number }>;
  funnel: {
    discovered: number;
    leadsSaved: number;
    contacted: number;
    visited: number;
    converted: number;
    installationsCompleted: number;
  };
  emailPerformance: {
    totalCampaigns: number;
    totalRecipients: number;
    delivered: number;
    bounced: number;
    replied: number;
    unsubscribed: number;
  };
  agentPerformance: Array<{
    agentId: string;
    agentName: string;
    assignedLeads: number;
    visitsCompleted: number;
    installationsCompleted: number;
    conversions: number;
  }>;
}
