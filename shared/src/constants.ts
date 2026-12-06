import type {
  DiscoveryState,
  LeadStatus,
  UserRole,
  VisitStatus,
} from './types.js';

export const STANDARD_BUSINESS_CATEGORIES: string[] = [
  'Hospitals & Clinics',
  'Restaurants & Cafes',
  'Grocery & Kirana Stores',
  'Shopping Malls',
  'Retail Shops',
  'Medical Stores & Pharmacies',
  'Electronics Stores',
  'Mobile Shops',
  'Clothing Stores',
  'Hotels & Hospitality',
  'Schools & Colleges',
  'Offices & Corporate',
  'Automobile Dealerships',
  'Salons & Wellness',
  'Wholesalers & Distributors',
  'Warehouses & Logistics',
  'Real Estate Businesses',
  'Startups & Tech',
];

export interface StatusOption<T extends string> {
  value: T;
  label: string;
}

export interface GeographyPreset {
  country: string;
  state: string;
  city: string;
  districts: string[];
  localities: string[];
  center: { lat: number; lng: number };
}

export const LEAD_STATUS_OPTIONS: Array<StatusOption<LeadStatus>> = [
  { value: 'new', label: 'New' },
  { value: 'not_contacted', label: 'Not Contacted' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'follow_up_required', label: 'Follow-Up Required' },
  { value: 'visit_scheduled', label: 'Visit Scheduled' },
  { value: 'visited', label: 'Visited' },
  { value: 'converted', label: 'Converted' },
  { value: 'installation_completed', label: 'Installation Completed' },
];

export const VISIT_STATUS_OPTIONS: Array<StatusOption<VisitStatus>> = [
  { value: 'pending', label: 'Pending' },
  { value: 'on_the_way', label: 'On the Way' },
  { value: 'visited', label: 'Visited' },
  { value: 'follow_up_required', label: 'Follow-Up Required' },
  { value: 'not_interested', label: 'Not Interested' },
  { value: 'installation_completed', label: 'Installation Completed' },
];

export const DISCOVERY_STATE_LABELS: Record<DiscoveryState, string> = {
  newly_listed_online: 'Newly Listed Online',
  opening_announced: 'Opening Announced',
  confirmed_physically_open: 'Confirmed Physically Open',
  existing_updated: 'Existing Business Updated',
};

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  organization_admin: 'Organization Admin',
  sales_manager: 'Sales Manager',
  field_agent: 'Field Agent',
};

export const GEOGRAPHY_PRESETS: GeographyPreset[] = [
  {
    country: 'India',
    state: 'Karnataka',
    city: 'Bengaluru',
    districts: ['Bengaluru Urban'],
    localities: ['Indiranagar', 'Koramangala', 'Jayanagar', 'Whitefield', 'HSR Layout', 'MG Road'],
    center: { lat: 12.9716, lng: 77.5946 },
  },
  {
    country: 'India',
    state: 'Maharashtra',
    city: 'Mumbai',
    districts: ['Mumbai Suburban', 'Mumbai City'],
    localities: ['Bandra West', 'Andheri East', 'Lower Parel', 'Powai', 'Dadar'],
    center: { lat: 19.076, lng: 72.8777 },
  },
  {
    country: 'India',
    state: 'Delhi',
    city: 'New Delhi',
    districts: ['South Delhi', 'Central Delhi'],
    localities: ['Connaught Place', 'Saket', 'Hauz Khas', 'Karol Bagh', 'Lajpat Nagar'],
    center: { lat: 28.6139, lng: 77.209 },
  },
  {
    country: 'India',
    state: 'Telangana',
    city: 'Hyderabad',
    districts: ['Hyderabad', 'Rangareddy'],
    localities: ['Jubilee Hills', 'Banjara Hills', 'Madhapur', 'Gachibowli', 'Secunderabad'],
    center: { lat: 17.385, lng: 78.4867 },
  },
  {
    country: 'United States',
    state: 'California',
    city: 'San Francisco',
    districts: ['San Francisco County'],
    localities: ['SoMa', 'Mission District', 'Financial District', 'Marina'],
    center: { lat: 37.7749, lng: -122.4194 },
  },
];
