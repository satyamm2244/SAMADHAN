import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { MobileBottomNav } from './MobileBottomNav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const syncUnread = () => {
      api
        .getNotifications()
        .then((res) => {
          if (active) setUnreadCount(res.unreadCount);
        })
        .catch(() => {});
    };
    syncUnread();
    window.addEventListener('samadhan:notifications-updated', syncUnread);
    return () => {
      active = false;
      window.removeEventListener('samadhan:notifications-updated', syncUnread);
    };
  }, [user]);

  return (
    <div className="flex min-h-screen bg-[#fefae0] text-[#01472e]">
      <Sidebar unreadCount={unreadCount} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar unreadCount={unreadCount} />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-24 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-7">
          {children}
        </main>
      </div>
      <MobileBottomNav unreadCount={unreadCount} />
    </div>
  );
}
