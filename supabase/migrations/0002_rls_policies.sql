-- ============================================================================
-- SAMADHAN Row Level Security (RLS) & Organization Tenant Isolation Policies
-- ============================================================================

-- Helper functions to evaluate membership & role cleanly
CREATE OR REPLACE FUNCTION public.is_super_admin(uid UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = uid AND p.is_super_admin = TRUE AND p.is_active = TRUE
  );
$$ LANGUAGE sql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.is_org_member(uid UUID, org_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.profile_id = uid AND om.organization_id = org_id AND om.is_active = TRUE
  ) OR public.is_super_admin(uid);
$$ LANGUAGE sql STABLE SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.has_org_role(uid UUID, org_id UUID, allowed_roles TEXT[])
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_members om
    WHERE om.profile_id = uid
      AND om.organization_id = org_id
      AND om.is_active = TRUE
      AND om.role_key = ANY(allowed_roles)
  ) OR public.is_super_admin(uid);
$$ LANGUAGE sql STABLE SECURITY DEFINER;

-- Enable RLS across all tenant-scoped tables
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitored_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.discovery_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.route_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unsubscribe_records ENABLE ROW LEVEL SECURITY;

-- Profiles: users can view/insert/update own profile without self-escalating is_super_admin
CREATE POLICY "profiles_select_own_or_org" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR public.is_super_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.organization_members m1
      JOIN public.organization_members m2 ON m1.organization_id = m2.organization_id
      WHERE m1.profile_id = auth.uid() AND m2.profile_id = public.profiles.id
    )
  );

CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT WITH CHECK (
    id = auth.uid() AND is_super_admin = FALSE
  );

CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.is_super_admin(auth.uid()))
  WITH CHECK (
    public.is_super_admin(auth.uid())
    OR (id = auth.uid() AND is_super_admin = FALSE)
  );

-- Organizations: visible only to active members or super admin; managed by super admin
CREATE POLICY "orgs_select_member" ON public.organizations
  FOR SELECT USING (public.is_org_member(auth.uid(), id));

CREATE POLICY "orgs_manage_super_admin" ON public.organizations
  FOR ALL USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

-- Organization members: only organization_admin / super_admin may grant/change roles; sales_manager may only update areas
CREATE POLICY "org_members_select" ON public.organization_members
  FOR SELECT USING (public.is_org_member(auth.uid(), organization_id));

CREATE POLICY "org_members_insert_admin" ON public.organization_members
  FOR INSERT WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin'])
    AND role_key IN ('organization_admin', 'sales_manager', 'field_agent')
  );

CREATE POLICY "org_members_update_admin" ON public.organization_members
  FOR UPDATE USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin']))
  WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin'])
    AND (public.is_super_admin(auth.uid()) OR role_key <> 'super_admin')
  );

CREATE POLICY "org_members_delete_admin" ON public.organization_members
  FOR DELETE USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin']));

-- Field agents
CREATE POLICY "field_agents_select" ON public.field_agents
  FOR SELECT USING (public.is_org_member(auth.uid(), organization_id));

CREATE POLICY "field_agents_manage" ON public.field_agents
  FOR ALL USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']))
  WITH CHECK (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

-- Business categories (global categories readable by authenticated users; custom categories org-scoped)
CREATE POLICY "business_categories_select" ON public.business_categories
  FOR SELECT USING (organization_id IS NULL OR public.is_org_member(auth.uid(), organization_id));

CREATE POLICY "business_categories_insert_org" ON public.business_categories
  FOR INSERT WITH CHECK (organization_id IS NOT NULL AND public.is_org_member(auth.uid(), organization_id));

-- Businesses: strict org isolation
CREATE POLICY "businesses_org_isolation" ON public.businesses
  FOR ALL USING (public.is_org_member(auth.uid(), organization_id))
  WITH CHECK (public.is_org_member(auth.uid(), organization_id));

-- Monitored areas
CREATE POLICY "monitored_areas_select" ON public.monitored_areas
  FOR SELECT USING (public.is_org_member(auth.uid(), organization_id));

CREATE POLICY "monitored_areas_manage" ON public.monitored_areas
  FOR ALL USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']))
  WITH CHECK (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

-- Discovery events: append-only for members via backend/service role, readable within org
CREATE POLICY "discovery_events_org_isolation" ON public.discovery_events
  FOR SELECT USING (public.is_org_member(auth.uid(), organization_id));

-- Leads: Field agents see & update status/notes only on their own assigned leads (cannot reassign or delete)
CREATE POLICY "leads_select_scoped" ON public.leads
  FOR SELECT USING (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND assigned_agent_id = auth.uid())
  );

CREATE POLICY "leads_insert_scoped" ON public.leads
  FOR INSERT WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (
      public.is_org_member(auth.uid(), organization_id)
      AND (assigned_agent_id IS NULL OR assigned_agent_id = auth.uid())
    )
  );

CREATE POLICY "leads_update_scoped" ON public.leads
  FOR UPDATE USING (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND assigned_agent_id = auth.uid())
  )
  WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND assigned_agent_id = auth.uid())
  );

CREATE POLICY "leads_delete_admin" ON public.leads
  FOR DELETE USING (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
  );

CREATE POLICY "lead_assignments_org" ON public.lead_assignments
  FOR ALL USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']))
  WITH CHECK (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

CREATE POLICY "visits_org_scoped" ON public.visits
  FOR ALL USING (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND agent_id = auth.uid())
  )
  WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND agent_id = auth.uid())
  );

CREATE POLICY "route_plans_org_scoped" ON public.route_plans
  FOR ALL USING (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND agent_id = auth.uid())
  )
  WITH CHECK (
    public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager'])
    OR (public.is_org_member(auth.uid(), organization_id) AND agent_id = auth.uid())
  );

CREATE POLICY "route_stops_org_scoped" ON public.route_stops
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.route_plans rp
      WHERE rp.id = route_plan_id
        AND (
          public.has_org_role(auth.uid(), rp.organization_id, ARRAY['organization_admin', 'sales_manager'])
          OR (public.is_org_member(auth.uid(), rp.organization_id) AND rp.agent_id = auth.uid())
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.route_plans rp
      WHERE rp.id = route_plan_id
        AND (
          public.has_org_role(auth.uid(), rp.organization_id, ARRAY['organization_admin', 'sales_manager'])
          OR (public.is_org_member(auth.uid(), rp.organization_id) AND rp.agent_id = auth.uid())
        )
    )
  );

CREATE POLICY "email_campaigns_org" ON public.email_campaigns
  FOR ALL USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']))
  WITH CHECK (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

CREATE POLICY "email_recipients_org" ON public.email_recipients
  FOR ALL USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']))
  WITH CHECK (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

CREATE POLICY "email_events_org" ON public.email_events
  FOR SELECT USING (public.has_org_role(auth.uid(), organization_id, ARRAY['organization_admin', 'sales_manager']));

CREATE POLICY "notifications_org_user" ON public.notifications
  FOR ALL USING (
    public.is_org_member(auth.uid(), organization_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  )
  WITH CHECK (
    public.is_org_member(auth.uid(), organization_id)
    AND (user_id IS NULL OR user_id = auth.uid())
  );

CREATE POLICY "activity_logs_org_select" ON public.activity_logs
  FOR SELECT USING (public.is_org_member(auth.uid(), organization_id));

CREATE POLICY "unsubscribe_records_org" ON public.unsubscribe_records
  FOR ALL USING (public.is_org_member(auth.uid(), organization_id))
  WITH CHECK (public.is_org_member(auth.uid(), organization_id));
