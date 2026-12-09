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
  IntegrationStatus,
  Lead,
  LeadStatus,
  MonitoredArea,
  Organization,
  OsmDiscoveryCandidate,
  OsmMapBounds,
  RoutePlan,
  UnsubscribeRecord,
  UserProfile,
  UserRole,
  VisitRecord,
  VisitStatus,
} from '@samadhan/shared';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  const activeToken = token ?? localStorage.getItem('samadhan_token');
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code: string | undefined;
    try {
      const errBody = (await res.json()) as {
        error?: string;
        code?: string;
        details?: Array<{ path: string; message: string }>;
      };
      if (errBody.error) message = errBody.error;
      if (errBody.details?.length) {
        message = errBody.details.map((d) => `${d.path}: ${d.message}`).join('; ');
      }
      code = errBody.code;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(message, res.status, code);
  }

  return (await res.json()) as T;
}

export const api = {
  // Auth
  login: (email: string, password: string) =>
    request<{ token: string; user: UserProfile }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  register: (payload: {
    email: string;
    password: string;
    fullName: string;
    organizationName: string;
    role?: UserRole;
    phone?: string;
  }) =>
    request<{ token: string; user: UserProfile; organization: Organization }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: (token?: string) => request<{ user: UserProfile }>('/auth/me', {}, token),

  // Integrations & Dashboard
  getIntegrationStatus: () => request<IntegrationStatus>('/integrations/status'),
  getDashboard: () => request<DashboardSummary>('/dashboard'),

  // Businesses & Discovery
  getCategories: () => request<{ categories: BusinessCategory[] }>('/businesses/categories'),
  addCustomCategory: (name: string) =>
    request<{ category: BusinessCategory }>('/businesses/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  getSources: () => request<{ sources: BusinessSource[] }>('/businesses/sources'),

  searchBusinesses: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) {
        qs.set(k, String(v));
      }
    }
    return request<{
      items: BusinessWithOperationalContext[];
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
      coverageDisclosure: string;
    }>(`/businesses?${qs.toString()}`);
  },

  getBusinessDetail: (id: string) =>
    request<{
      business: BusinessWithOperationalContext;
      lead: Lead | null;
      visits: VisitRecord[];
    }>(`/businesses/${id}`),

  createBusiness: (payload: Record<string, unknown>) =>
    request<{ business: Business; duplicatePrevented: boolean; message?: string }>('/businesses', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  discoverOsm: (payload: {
    country?: string;
    state?: string;
    city?: string;
    locality?: string | null;
    categories?: string[];
    customQuery?: string;
    centerLat?: number | null;
    centerLng?: number | null;
    radiusKm?: number;
    bounds?: OsmMapBounds | null;
    limit?: number;
  }) =>
    request<{
      configured: boolean;
      persistedToCrm: boolean;
      retentionPolicy: string;
      statusMessage: string;
      attribution: string;
      license: 'ODbL-1.0';
      coverageDisclosure: string;
      cacheHit: boolean;
      fallbackUsed?: boolean;
      partialResults?: boolean;
      incompleteCoverage?: boolean;
      tilesExpected?: number | null;
      tilesAttempted?: number | null;
      tilesSucceeded?: number | null;
      tilesSkipped?: number | null;
      queryAreaDescription: string;
      duplicatesFound: number;
      candidates: OsmDiscoveryCandidate[];
    }>('/businesses/discover/osm', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  discoverGooglePlaces: (payload: {
    mode?: 'text' | 'nearby';
    country?: string;
    state?: string;
    city?: string;
    locality?: string | null;
    categories?: string[];
    includeAllCategories?: boolean;
    centerLat?: number | null;
    centerLng?: number | null;
    radiusKm?: number;
    pageToken?: string | null;
    maxResultsPerCategory?: number;
    saveToRegistry?: boolean;
  }) =>
    request<{
      configured: boolean;
      statusMessage: string;
      attribution: string;
      persistedToCrm?: boolean;
      retentionPolicy?: string;
      placeIdsRetained?: number;
      candidates: Array<{
        name: string;
        category: string;
        address: string;
        city: string;
        state: string;
        country: string;
        latitude: number | null;
        longitude: number | null;
        coordinatesVerified: boolean;
        phone?: string | null;
        email?: string | null;
        website?: string | null;
        sourceReferenceUrl?: string | null;
        externalPlaceId?: string | null;
        alreadyInCrm?: boolean;
        existingBusinessId?: string | null;
        duplicateReason?: string | null;
      }>;
      savedBusinesses: Business[];
      savedCount: number;
      duplicatesPrevented: number;
      nextPageToken: string | null;
    }>('/businesses/discover/google-places', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getGooglePlaceDetails: (placeId: string) =>
    request<{
      configured: boolean;
      attribution?: string;
      persistedToCrm?: boolean;
      statusMessage: string;
      candidate: {
        name: string;
        category: string;
        address: string;
        city: string;
        state: string;
        country: string;
        latitude: number | null;
        longitude: number | null;
        coordinatesVerified: boolean;
        phone?: string | null;
        email?: string | null;
        website?: string | null;
        sourceReferenceUrl?: string | null;
        externalPlaceId?: string | null;
      } | null;
    }>(`/businesses/discover/google-places/${encodeURIComponent(placeId)}`),

  exportBusinessesCsvUrl: (params?: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== '' && v !== false) {
          qs.set(k, String(v));
        }
      }
    }
    const queryStr = qs.toString();
    return `${API_BASE}/businesses/export/csv${queryStr ? `?${queryStr}` : ''}`;
  },

  // Radar
  getRadarAreas: () =>
    request<{
      areas: MonitoredArea[];
      adapterStatuses: Array<{ key: string; name: string; configured: boolean }>;
    }>('/radar/areas'),

  createRadarArea: (payload: Record<string, unknown>) =>
    request<{ area: MonitoredArea }>('/radar/areas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  toggleRadarArea: (id: string, isActive: boolean) =>
    request<{ area: MonitoredArea }>(`/radar/areas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),

  runRadarArea: (id: string) =>
    request<{
      area: MonitoredArea;
      adapterReports: Array<{
        adapterKey: string;
        adapterName: string;
        configured: boolean;
        statusMessage: string;
        candidateCount: number;
      }>;
      discoveredCount: number;
      duplicatesPrevented: number;
    }>(`/radar/areas/${id}/run`, { method: 'POST' }),

  getRadarEvents: () => request<{ events: DiscoveryEvent[] }>('/radar/events'),

  // Leads
  getLeads: (params?: { status?: string; assignedAgentId?: string; q?: string; sortBy?: string }) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v) qs.set(k, v);
      }
    }
    return request<{ leads: Lead[] }>(`/leads?${qs.toString()}`);
  },

  saveLead: (payload: {
    businessId: string;
    status?: LeadStatus;
    assignedAgentId?: string | null;
    followUpDate?: string | null;
    note?: string;
  }) =>
    request<{ lead: Lead }>('/leads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateLead: (
    id: string,
    payload: {
      status?: LeadStatus;
      assignedAgentId?: string | null;
      followUpDate?: string | null;
      note?: string;
    },
  ) =>
    request<{ lead: Lead }>(`/leads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  bulkUpdateLeads: (payload: {
    leadIds: string[];
    status?: LeadStatus;
    assignedAgentId?: string | null;
  }) =>
    request<{ updatedCount: number; leads: Lead[] }>('/leads/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Field Ops
  getAgents: () => request<{ agents: UserProfile[] }>('/field-ops/agents'),
  getVisits: () => request<{ visits: VisitRecord[] }>('/field-ops/visits'),
  createVisit: (payload: {
    leadId: string;
    status: VisitStatus;
    scheduledFor?: string | null;
    notes?: string | null;
    installationReference?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }) =>
    request<{ visit: VisitRecord }>('/field-ops/visits', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateVisit: (
    id: string,
    payload: {
      status?: VisitStatus;
      notes?: string | null;
      installationReference?: string | null;
    },
  ) =>
    request<{ visit: VisitRecord }>(`/field-ops/visits/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Routes
  getRoutes: () =>
    request<{
      plans: RoutePlan[];
      optimizationAvailable: boolean;
      optimizationLimitationNote: string;
    }>('/routes'),

  createRoute: (payload: {
    name: string;
    plannedDate: string;
    agentId?: string;
    businessIds: string[];
  }) =>
    request<{ plan: RoutePlan }>('/routes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateRouteStopStatus: (planId: string, stopId: string, visitStatus: VisitStatus) =>
    request<{ plan: RoutePlan }>(`/routes/${planId}/stops/${stopId}`, {
      method: 'PATCH',
      body: JSON.stringify({ visitStatus }),
    }),

  reorderRouteStops: (planId: string, stopIds: string[]) =>
    request<{ plan: RoutePlan }>(`/routes/${planId}/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ stopIds }),
    }),

  // Campaigns
  getCampaigns: () => request<{ campaigns: EmailCampaign[] }>('/campaigns'),
  getCampaignDetail: (id: string) =>
    request<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] }>(`/campaigns/${id}`),
  generateAiEmail: (payload: {
    businessCategory: string;
    city: string;
    offeringSummary: string;
    tone: 'editorial' | 'direct' | 'consultative';
    sampleBusinessName?: string;
  }) =>
    request<{
      aiProviderConfigured: boolean;
      provider: 'openai' | 'template_fallback';
      model?: string;
      subject: string;
      bodyTemplate: string;
      notice: string;
    }>('/campaigns/ai-generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createCampaign: (payload: Record<string, unknown>) =>
    request<{ campaign: EmailCampaign; recipients: EmailRecipientRecord[] }>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveCampaign: (id: string) =>
    request<{ campaign: EmailCampaign }>(`/campaigns/${id}/approve`, { method: 'POST' }),
  sendCampaign: (id: string) =>
    request<{ campaign: EmailCampaign }>(`/campaigns/${id}/send`, { method: 'POST' }),
  getUnsubscribes: () =>
    request<{ unsubscribes: UnsubscribeRecord[] }>('/campaigns/unsubscribes/list'),
  addUnsubscribe: (email: string, reason?: string) =>
    request<{ unsubscribe: UnsubscribeRecord }>('/campaigns/unsubscribes', {
      method: 'POST',
      body: JSON.stringify({ email, reason }),
    }),

  // Notifications
  getNotifications: () =>
    request<{ notifications: AppNotification[]; unreadCount: number }>('/notifications'),
  markNotificationRead: (id: string) =>
    request<{ notification: AppNotification }>(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () =>
    request<{ markedCount: number }>('/notifications/read-all', { method: 'POST' }),

  // Analytics & Admin
  getAnalytics: () => request<AnalyticsReport>('/analytics'),
  getOrganizations: () => request<{ organizations: Organization[] }>('/admin/organizations'),
  getMembers: () => request<{ members: UserProfile[] }>('/admin/members'),
  updateMember: (
    id: string,
    payload: { role?: UserRole; assignedAreas?: string[]; isActive?: boolean },
  ) =>
    request<{ member: UserProfile }>(`/admin/members/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getAuditLogs: () => request<{ logs: ActivityLog[] }>('/admin/audit-logs'),
};
