import { NavLink } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { NAV_ITEMS } from './Sidebar';

export function MobileBottomNav({ unreadCount }: { unreadCount: number }) {
  const { user } = useAuth();
  if (!user) return null;

  // Mobile prioritizes field essentials cleanly while keeping full drawer menu in TopBar
  const mobileOrder = ['/', '/discovery', '/field-ops', '/routes', '/leads'];
  const items = mobileOrder
    .map((path) => NAV_ITEMS.find((i) => i.to === path))
    .filter((i): i is NonNullable<typeof i> => Boolean(i));

  return (
    <nav
      aria-label="Mobile Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 z-40 flex items-center justify-around border-t border-[#01472e]/15 bg-[#fefae0]/95 px-2 py-2 backdrop-blur-md lg:hidden"
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              `relative flex min-w-14 flex-col items-center gap-1 rounded-2xl px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] editorial-transition ${
                isActive ? 'bg-[#01472e] text-[#fefae0]' : 'text-[#01472e]/75'
              }`
            }
          >
            <Icon className="h-4 w-4" />
            <span>{item.shortLabel}</span>
            {item.to === '/notifications' && unreadCount > 0 && (
              <span className="absolute right-2 top-1 h-2 w-2 rounded-full bg-[#7c2d12]" />
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}
