import { createHash } from "node:crypto";
import type { Plugin } from "vite";

/** Production-only public shell cache. Never caches APIs, uploads, documents or auth responses. */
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
const CACHE = ${JSON.stringify("keystone-field-shell-" + version)};
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(['/field-offline', ...ASSETS]);
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('keystone-field-shell-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && url.pathname === '/field-offline') {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(CACHE)).match('/field-offline')));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith((async () => (await (await caches.open(CACHE)).match(url.pathname)) || fetch(event.request))());
  }
});
`;
      this.emitFile({ type: "asset", fileName: "field-sw.js", source });
    },
  };
}
