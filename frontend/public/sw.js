self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('push', event => {
  let data = {}
  try { data = event.data?.json() || {} } catch {}
  event.waitUntil(self.registration.showNotification(data.title || "Net N' Paddle", {
    body: data.body || 'You have a new admin notification.',
    icon: '/logo.jpg', tag: data.tag || 'admin-alert', data: { url: '/admin' }
  }))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const admin = clients.find(c => new URL(c.url).pathname.startsWith('/admin'))
    if (admin) return admin.focus()
    return self.clients.openWindow('/admin')
  })())
})
