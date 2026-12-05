import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck } from 'lucide-react';
import type { AppNotification } from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';

export function NotificationsPage() {
  const { notify } = useToast();
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filterType, setFilterType] = useState('');
  const [loading, setLoading] = useState(true);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getNotifications();
      setNotifications(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load notifications', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  async function handleMarkRead(id: string) {
    try {
      await api.markNotificationRead(id);
      window.dispatchEvent(new Event('samadhan:notifications-updated'));
      void loadNotifications();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update notification', 'error');
    }
  }

  async function handleMarkAllRead() {
    try {
      await api.markAllNotificationsRead();
      notify('All notifications marked as read', 'success');
      window.dispatchEvent(new Event('samadhan:notifications-updated'));
      void loadNotifications();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to mark notifications read', 'error');
    }
  }

  const visible = filterType
    ? notifications.filter((n) => n.type === filterType)
    : notifications;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            Operational Alert Stream
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">
            Notifications ({unreadCount} Unread)
          </h1>
        </div>
        {unreadCount > 0 && (
          <Button
            size="sm"
            variant="secondary"
            icon={<CheckCheck className="h-4 w-4" />}
            onClick={handleMarkAllRead}
          >
            Mark All Read
          </Button>
        )}
      </div>

      <DataStateBanner
        tone="info"
        title="Notification Channels"
        description="In-app notifications are live for discoveries, opening announcements, lead assignments, visits, campaigns, and agent activity. Email and Web Push delivery channels can be attached via the notification adapter."
      />

      <div className="flex flex-wrap gap-2">
        {[
          { value: '', label: 'All' },
          { value: 'new_discovery', label: 'Discoveries' },
          { value: 'opening_announcement', label: 'Openings' },
          { value: 'lead_assigned', label: 'Lead Assignments' },
          { value: 'upcoming_visit', label: 'Visits' },
          { value: 'campaign_result', label: 'Campaigns' },
          { value: 'agent_activity', label: 'Agent Activity' },
        ].map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => setFilterType(chip.value)}
            className={`rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] cursor-pointer ${
              filterType === chip.value
                ? 'bg-[#01472e] text-[#fefae0]'
                : 'bg-[#e9edc9] text-[#01472e]'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {loading ? (
        <Skeleton className="h-60 w-full" />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" />}
          title="No Notifications"
          description="You are caught up on all alerts in this category."
        />
      ) : (
        <div className="space-y-3">
          {visible.map((item) => (
            <Card
              key={item.id}
              tone={item.isRead ? 'cream' : 'olive'}
              className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {!item.isRead && <span className="h-2.5 w-2.5 rounded-full bg-[#01472e]" />}
                  <span className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-70">
                    {item.type.replace(/_/g, ' ')}
                  </span>
                  <span className="text-[11px] opacity-60">
                    · {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
                <h2 className="text-base font-bold">{item.title}</h2>
                <p className="text-sm text-[#01472e]/85">{item.message}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {item.relatedEntityType === 'business' && item.relatedEntityId && (
                  <Link to={`/businesses/${item.relatedEntityId}`}>
                    <Button size="sm" variant="outline">
                      Open Business
                    </Button>
                  </Link>
                )}
                {!item.isRead && (
                  <Button size="sm" onClick={() => handleMarkRead(item.id)}>
                    Mark Read
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
