import React, { useCallback, useEffect, useState } from 'react';

function decodeKey(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from(raw, (character) => character.charCodeAt(0));
}

export default function NotificationCenter({ apiRequest, navigate }) {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pushState, setPushState] = useState('idle');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await apiRequest('/api/v1/notifications');
      setNotifications(result?.data?.notifications || []);
      setUnreadCount(result?.data?.unreadCount || 0);
      setError('');
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [apiRequest]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let active = true;
    
    if ('serviceWorker' in navigator && 'PushManager' in window && Notification.permission === 'granted') {
      console.log(navigator,"service worker")
      navigator.serviceWorker.getRegistration('/').then((registration) => registration?.pushManager.getSubscription()).then((subscription) => {
        if (active && subscription) setPushState('enabled');
      }).catch(() => {});
    }
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const refresh = () => load();
    window.addEventListener('bebantu:notification', refresh);
    return () => window.removeEventListener('bebantu:notification', refresh);
  }, [load]);

  async function markRead(item) {
    if (!item.readAt) {
      await apiRequest(`/api/v1/notifications/${encodeURIComponent(item.id)}/read`, { method: 'PATCH' });
      setNotifications((current) => current.map((notification) => notification.id === item.id ? { ...notification, readAt: new Date().toISOString() } : notification));
      setUnreadCount((count) => Math.max(0, count - 1));
      window.dispatchEvent(new Event('bebantu:notification-read'));
    }
    if (item.payload?.url) navigate(item.payload.url);
    else if (item.payload?.conversationId) navigate('/messages');
  }

  async function enablePush() {
    setPushState('working'); setError('');
    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('Push notifications are not supported by this browser.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was not granted.');
      const config = await apiRequest('/api/v1/notifications/push/public-key');
      const publicKey = config?.data?.publicKey;
      if (!publicKey) throw new Error('Push notifications are not configured on the server yet.');
      const registration = await navigator.serviceWorker.register('/public-sw.js', {
  scope: '/'
});

await navigator.serviceWorker.ready;

const activeRegistration = await navigator.serviceWorker.getRegistration('/');

if (!activeRegistration?.active) {
  throw new Error('Bebantu service worker has not activated. Please reload and try again.');
}

const existingSubscription =
  await activeRegistration.pushManager.getSubscription();

const subscription = existingSubscription ||
  await activeRegistration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(publicKey)
  });
      await apiRequest('/api/v1/notifications/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
      setPushState('enabled');
    } catch (err) { setPushState('idle'); setError(err.message); }
  }

  async function markAllRead() {
    await apiRequest('/api/v1/notifications/read-all', { method: 'POST' });
    setNotifications((items) => items.map((item) => ({ ...item, readAt: item.readAt || new Date().toISOString() })));
    setUnreadCount(0);
    window.dispatchEvent(new Event('bebantu:notification-read'));
  }

  return <section className="bb-center-page">
    <div className="bb-center-heading"><div><p className="bb-eyebrow">STAY IN THE LOOP</p><h1>Notifications</h1><p>Your important updates from across Bebantu.</p></div><div className="bb-notification-heading-actions"><button type="button" className="bb-secondary-button" onClick={() => navigate('/connections')}>Manage connections</button><span className="bb-unread-count">{unreadCount} unread</span><button type="button" className="bb-secondary-button" onClick={markAllRead} disabled={!unreadCount}>Mark all read</button></div></div>
    <div className="bb-push-banner"><div><strong>Don't miss important updates</strong><p>Get alerts for new messages, customer orders and account activity, even when Bebantu isn't open.</p></div><button type="button" className="bb-primary-button" onClick={enablePush} disabled={pushState === 'working' || pushState === 'enabled'}>{pushState === 'working' ? 'Enabling…' : pushState === 'enabled' ? 'Push enabled' : 'Enable push alerts'}</button></div>
    {error && <p className="bb-inline-error" role="alert">{error}</p>}
    {loading ? <div className="bb-empty-state">Loading notifications…</div> : notifications.length ? <div className="bb-notification-list">{notifications.map((item) => <button type="button" key={item.id} className={`bb-notification-item ${item.readAt ? '' : 'unread'}`} onClick={() => markRead(item)}><span className="bb-notification-icon">{item.type?.includes('ORDER') ? '▣' : item.type?.includes('MESSAGE') ? '✉' : item.type?.includes('CONNECTION') ? '♧' : '✦'}</span><span className="bb-notification-copy"><strong>{item.payload?.title || 'Bebantu update'}</strong><span>{item.payload?.body || 'You have a new update.'}</span><small>{new Date(item.createdAt).toLocaleString()}</small></span>{!item.readAt && <span className="bb-notification-dot" />}</button>)}</div> : <div className="bb-empty-state"><strong>You're all caught up.</strong><span>New messages, orders and community activity will appear here.</span></div>}
  </section>;
}
