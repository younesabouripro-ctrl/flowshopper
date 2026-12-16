/* Flowshopper — service worker (mode hors ligne, bonus Web, ARCHITECTURE.md « Hors ligne »).
 *
 * - Pages : le réseau d'abord ; hors ligne, la dernière version de l'application (index.html).
 * - Fichiers de l'application (JS, CSS, polices, illustrations, photos) : le cache d'abord, ils ne changent pas
 *   (noms avec empreinte) ; mis en cache au premier passage.
 * - API (lecture seulement) : le réseau d'abord ; hors ligne, la dernière réponse reçue (pages déjà vues).
 *   Jamais mis en cache : paiement, webhooks, back-office, simulateur, export « Mes données ».
 * - Les écritures (POST, PUT, DELETE) ne passent jamais par le cache : le panier hors ligne est géré par le site
 *   (file d'attente envoyée au retour de la connexion, web/src/lib/cart.tsx).
 * - À la déconnexion, le site demande d'effacer le cache de l'API (données personnelles : panier, commandes…).
 */
const VERSION = 'v1';
const SHELL = `flowshopper-shell-${VERSION}`;
const API = `flowshopper-api-${VERSION}`;
const NEVER = /^\/(api\/(checkout|webhooks|admin|simulator|me\/data)|ws)(\/|$|\?)/;
const API_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      await cache.addAll(['/', '/manifest.webmanifest', '/icons/icon-192.png']);
      // Les fichiers de l'application cités par index.html (noms avec empreinte, connus seulement après le build).
      const html = await (await cache.match('/')).text();
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll(assets);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [SHELL, API];
      for (const name of await caches.keys()) if (name.startsWith('flowshopper-') && !keep.includes(name)) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'clear-personal-data') event.waitUntil(caches.delete(API));
});

const offlineJson = () =>
  new Response(
    JSON.stringify({ error: 'offline', message: 'Vous êtes hors ligne et cette information n’a pas encore été consultée sur cet appareil.' }),
    { status: 503, headers: { 'Content-Type': 'application/json', 'X-Flowshopper-Offline': '1' } },
  );

async function networkFirst(request, cacheName, fallbackKey) {
  const cache = await caches.open(cacheName);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), API_TIMEOUT_MS)),
    ]);
    if (response.ok) {
      await cache.put(request, response.clone());
      if (fallbackKey) await cache.put(fallbackKey, response.clone());
    }
    return response;
  } catch {
    const cached = (await cache.match(request)) ?? (fallbackKey ? await cache.match(fallbackKey) : undefined);
    if (cached) return cached;
    return cacheName === API ? offlineJson() : Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || NEVER.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request, SHELL, '/'));
  } else if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(request, API));
  } else if (/^\/(assets|produits|icons|illustrations)\//.test(url.pathname) || url.pathname === '/manifest.webmanifest') {
    event.respondWith(cacheFirst(request));
  }
});
