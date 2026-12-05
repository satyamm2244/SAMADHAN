import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Bell, LogOut, Menu, X } from 'lucide-react';
import { ROLE_LABELS } from '@samadhan/shared';
import { useAuth } from '../../lib/auth';
import { NAV_ITEMS } from './Sidebar';

export function TopBar({ unreadCount }: { unreadCount: number }) {
  const { user, logout, integrationStatus } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  if (!user) return null;

  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.roles || item.roles.includes(user.role),
  );

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#01472e]/12 bg-[#fefae0]/90 px-4 py-3 backdrop-blur-md lg:px-8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-[#01472e]/20 bg-[#e9edc9] text-[#01472e] lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="lg:hidden">
            <span className="font-display text-2xl tracking-wide text-[#01472e]">SAMADHAN</span>
          </div>
          <div className="hidden lg:flex lg:items-center lg:gap-3">
            <span className="rounded-full bg-[#e9edc9] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]">
              Every Business. Every Opportunity. One Platform.
            </span>
            {integrationStatus && (
              <span className="text-[11px] font-medium text-[#01472e]/70">
                {integrationStatus.database.label}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/notifications"
            aria-label="Notifications"
            className="relative flex h-10 w-10 items-center justify-center rounded-full border border-[#01472e]/15 bg-[#e9edc9]/70 text-[#01472e] hover:bg-[#ccd5ae] editorial-transition"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#01472e] px-1 text-[10px] font-bold text-[#fefae0]">
                {unreadCount}
              </span>
            )}
          </Link>
        </div>
      </header>

      {menuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-[#01472e]/40 backdrop-blur-xs"
            onClick={() => setMenuOpen(false)}
          />
          <div className="relative z-10 flex w-80 max-w-[85vw] flex-col justify-between bg-[#fefae0] p-6 text-[#01472e] shadow-2xl">
            <div className="space-y-5 overflow-y-auto">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-display text-3xl text-[#01472e]">SAMADHAN</div>
                  <div className="text-[11px] uppercase tracking-[0.12em] text-[#01472e]/70">
                    {user.organizationName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e9edc9]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-1.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMenuOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center justify-between rounded-full px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.11em] ${
                          isActive ? 'bg-[#01472e] text-[#fefae0]' : 'hover:bg-[#e9edc9]'
                        }`
                      }
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4" />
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
              </div>
            </div>

            <div className="space-y-3 border-t border-[#01472e]/12 pt-4">
              <div>
                <p className="text-sm font-semibold">{user.fullName}</p>
                <p className="text-[11px] text-[#01472e]/70">{ROLE_LABELS[user.role]}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  logout();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-full border border-[#01472e]/25 py-2.5 text-xs font-semibold uppercase tracking-[0.12em]"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
