import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  Compass,
  LayoutDashboard,
  Mail,
  MapPin,
  Navigation,
  Radar,
  Settings,
  Users,
  LogOut,
} from 'lucide-react';
import { ROLE_LABELS, type UserRole } from '@samadhan/shared';
import { useAuth } from '../../lib/auth';

export interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: UserRole[];
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', shortLabel: 'Home', icon: LayoutDashboard },
  { to: '/discovery', label: 'Business Discovery', shortLabel: 'Discover', icon: Compass },
  { to: '/radar', label: 'AI Business Radar', shortLabel: 'Radar', icon: Radar },
  { to: '/leads', label: 'Leads Pipeline', shortLabel: 'Leads', icon: Users },
  {
    to: '/campaigns',
    label: 'Email Campaigns',
    shortLabel: 'Email',
    icon: Mail,
    roles: ['super_admin', 'organization_admin', 'sales_manager'],
  },
  { to: '/field-ops', label: 'Field Operations', shortLabel: 'Field', icon: MapPin },
  { to: '/routes', label: 'Route Planner', shortLabel: 'Routes', icon: Navigation },
  { to: '/notifications', label: 'Notifications', shortLabel: 'Alerts', icon: Bell },
  {
    to: '/analytics',
    label: 'Analytics',
    shortLabel: 'Stats',
    icon: BarChart3,
    roles: ['super_admin', 'organization_admin', 'sales_manager'],
  },
  {
    to: '/settings',
    label: 'Admin & Setup',
    shortLabel: 'Admin',
    icon: Settings,
    roles: ['super_admin', 'organization_admin', 'sales_manager'],
  },
];

export function Sidebar({ unreadCount }: { unreadCount: number }) {
  const { user, logout, integrationStatus } = useAuth();
  if (!user) return null;

  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.roles || item.roles.includes(user.role),
  );

  return (
    <aside className="hidden lg:flex lg:w-72 lg:shrink-0 lg:flex-col lg:justify-between border-r border-[#01472e]/12 bg-[#e9edc9]/65 px-5 py-6">
      <div className="space-y-6">
        <div className="px-2">
          <div className="flex items-center justify-between">
            <span className="font-display text-3xl tracking-wide text-[#01472e]">
              SAMADHAN
            </span>
            <span className="rounded-full bg-[#01472e] px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#fefae0]">
              {integrationStatus?.database.mode === 'supabase' ? 'Live DB' : 'Sandbox'}
            </span>
          </div>
          <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.14em] text-[#01472e]/70">
            {user.organizationName}
          </p>
        </div>

        <nav aria-label="Primary Sidebar Navigation" className="space-y-1.5">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.11em] editorial-transition ${
                    isActive
                      ? 'bg-[#01472e] text-[#fefae0] editorial-shadow-sm'
                      : 'text-[#01472e]/80 hover:bg-[#ccd5ae]/70 hover:text-[#01472e]'
                  }`
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.to === '/notifications' && unreadCount > 0 && (
                  <span className="rounded-full bg-[#ccd5ae] px-2 py-0.5 text-[10px] font-bold text-[#01472e]">
                    {unreadCount}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>
      </div>

      <div className="space-y-3 rounded-[1.75rem] border border-[#01472e]/12 bg-[#fefae0] p-4">
        <div>
          <p className="truncate text-sm font-semibold text-[#01472e]">{user.fullName}</p>
          <p className="truncate text-[11px] text-[#01472e]/70">{user.email}</p>
          <span className="mt-2 inline-block rounded-full bg-[#ccd5ae] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#01472e]">
            {ROLE_LABELS[user.role]}
          </span>
        </div>
        <button
          type="button"
          onClick={logout}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-[#01472e]/20 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#01472e] hover:bg-[#e9edc9] cursor-pointer editorial-transition"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>
      </div>
    </aside>
  );
}
