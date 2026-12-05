-- ============================================================================
-- SAMADHAN Seed Roles, Standard Categories & Discovery Sources
-- ============================================================================

INSERT INTO public.roles (key, display_name, description) VALUES
  ('super_admin', 'Super Admin', 'Manages platform settings, organizations, users, and system activity'),
  ('organization_admin', 'Organization Admin', 'Manages organization settings, employees, leads, campaigns, and analytics'),
  ('sales_manager', 'Sales Manager', 'Assigns geographical territories, leads, monitors agents, and reviews sales progress'),
  ('field_agent', 'Field Agent', 'Views assigned leads, navigates to shops, records visits, and updates lead status')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.business_categories (organization_id, name, slug, is_custom) VALUES
  (NULL, 'Hospitals & Clinics', 'hospitals-clinics', FALSE),
  (NULL, 'Restaurants & Cafes', 'restaurants-cafes', FALSE),
  (NULL, 'Grocery & Kirana Stores', 'grocery-kirana-stores', FALSE),
  (NULL, 'Shopping Malls', 'shopping-malls', FALSE),
  (NULL, 'Retail Shops', 'retail-shops', FALSE),
  (NULL, 'Medical Stores & Pharmacies', 'medical-stores-pharmacies', FALSE),
  (NULL, 'Electronics Stores', 'electronics-stores', FALSE),
  (NULL, 'Mobile Shops', 'mobile-shops', FALSE),
  (NULL, 'Clothing Stores', 'clothing-stores', FALSE),
  (NULL, 'Hotels & Hospitality', 'hotels-hospitality', FALSE),
  (NULL, 'Schools & Colleges', 'schools-colleges', FALSE),
  (NULL, 'Offices & Corporate', 'offices-corporate', FALSE),
  (NULL, 'Automobile Dealerships', 'automobile-dealerships', FALSE),
  (NULL, 'Salons & Wellness', 'salons-wellness', FALSE),
  (NULL, 'Wholesalers & Distributors', 'wholesalers-distributors', FALSE),
  (NULL, 'Warehouses & Logistics', 'warehouses-logistics', FALSE),
  (NULL, 'Real Estate Businesses', 'real-estate-businesses', FALSE),
  (NULL, 'Startups & Tech', 'startups-tech', FALSE)
ON CONFLICT DO NOTHING;

INSERT INTO public.business_sources (key, name, source_type, attribution_text, is_active) VALUES
  ('google_places', 'Google Places API', 'places_api', 'Powered by Google Places Platform (API key required)', TRUE),
  ('licensed_directory', 'Licensed Business Directory', 'licensed_directory', 'Authorized commercial directory partner feed', TRUE),
  ('public_website', 'Public Business Website', 'public_website', 'Verified official public business website listing', TRUE),
  ('public_announcement', 'Public Opening Announcement', 'public_announcement', 'Public press release or grand opening notice', TRUE),
  ('manual_entry', 'Field Agent / Manual Entry', 'manual_entry', 'Recorded directly by verified organization member', TRUE)
ON CONFLICT (key) DO NOTHING;
