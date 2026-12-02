/* Service worker de la app de revisión
   - Abre al instante y sin conexión muestra la última versión.
   - Recibe las notificaciones push (Firebase Cloud Messaging) aunque la app esté cerrada.
   Los videos (Drive) y el sheet nunca se guardan en caché. */
importScripts('config.js');
const CFG = self.REVIEW_CONFIG || {};
if (CFG.firebase && CFG.firebase.apiKey) {
  importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
                'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
  firebase.initializeApp(CFG.firebase);
  const messaging = firebase.messaging();
  // Mensajes solo-datos: se muestran aquí (los que traen "notification" los muestra Firebase solo)
  messaging.onBackgroundMessage((m) => {
    if (m.notification) return;
    const d = m.data || {};
    return self.registration.showNotification(d.title || 'Revisión de videos', {
      body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: d.tag, data: { url: d.url || './' }
    });
  });
}

const CACHE = 'revision-v4';
const SHELL = ['./', './index.html', './opcion-1-estudio.html', './opcion-2-editorial.html', './opcion-3-inmersivo.html',
  './core.js', './config.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Drive, Sheets, Firebase: directo a la red
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html'))));
});

// Tocar una notificación abre la app en el video correspondiente
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  const target = new URL((d.FCM_MSG && d.FCM_MSG.notification && d.FCM_MSG.notification.click_action) || d.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if (c.url.split('#')[0] === target.split('#')[0] && 'focus' in c) { c.navigate(target); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
