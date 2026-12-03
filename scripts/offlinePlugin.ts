import { createHash } from "node:crypto";
import type { Plugin } from "vite";

/**
 * The app's service worker (production builds only): shows push notifications on every device, and on devices
 * set up for Field offline keeps the app's own files for use with no signal. Never caches APIs, uploads,
 * documents or auth responses.
 */
export function offlineFieldPlugin(): Plugin {
  return {
    name: "keystone-field-offline-shell",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        .filter(
          name => name.startsWith("assets/") && /\.(js|css|woff2?)$/.test(name)
        )
        .map(name => "/" + name);
      const version = createHash("sha256")
        .update(JSON.stringify(assets))
        .digest("hex")
        .slice(0, 16);
      const source = `
const PREFIX = 'keystone-field-shell-';
const CACHE = ${JSON.stringify("keystone-field-shell-" + version)};
const ASSETS = ${JSON.stringify(assets)};
// The app's files are saved for offline use only on a device that asked for it (Field offline), never on
// install: every phone registers this worker for notifications, and most must not download the whole app.
const fill = async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(['/field-offline', ...ASSETS]);
};
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const old = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE);
  // A device already set up for offline gets the new version's files before the old ones go.
  if (old.length) {
    try { await fill(); } catch (error) { return; }
    for (const key of old) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('message', event => {
  if (!event.data || event.data.type !== 'prepare-offline') return;
  const port = event.ports && event.ports[0];
  event.waitUntil(fill().then(
    () => port && port.postMessage({ ok: true }),
    () => port && port.postMessage({ ok: false })
  ));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/field-offline') {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(CACHE)).match('/field-offline')));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(event.request))());
  }
});
// Notifications. The message carries a title, a line of text and an in-app path, nothing else.
self.addEventListener('push', event => {
  let note = {};
  try { note = event.data ? event.data.json() : {}; } catch (error) { note = {}; }
  const link = typeof note.link === 'string' && note.link.startsWith('/') && !note.link.startsWith('//') ? note.link : '/';
  event.waitUntil(self.registration.showNotification(String(note.title || 'SteelBuild Pro').slice(0, 120), {
    body: String(note.body || '').slice(0, 300),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { link },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(link).catch(() => undefined);
        return;
      }
    }
    await self.clients.openWindow(link);
  })());
});
`;
      this.emitFile({ type: "asset", fileName: "field-sw.js", source });
    },
  };
}
