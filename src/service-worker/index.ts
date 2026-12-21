// Offline-first service worker. The app is a static SPA that generates puzzles client-side
// (with a baked fallback bundle), so once the shell + assets are cached it works fully offline.
//
// Strategy: precache this build's app shell, hashed assets, static files (incl.
// puzzles.bundle.json), and prerendered pages. Play and daily links use the cached
// shell of the active worker even while a new version waits for acceptance.

import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { self as sw } from '$app/service-worker';
import { checkGame } from '../bridge/bind';

const CACHE = `ml-cache-${version}`;
// Manifest paths are relative to the base path (none here: the app is served from the root).
const PRECACHE = [...new Set([...immutable, ...assets, ...prerendered].map(({ path }) => `/${path}`))];

async function install() {
  const cache = await caches.open(CACHE);
  try {
    // A failed installation can leave bad bytes in the HTTP cache even
    // after we delete the new service worker cache.
    await cache.addAll(PRECACHE.map(path =>
      path.endsWith('.wasm') ? new Request(path, { cache: 'reload' }) : path
    ));
    for (const path of PRECACHE.filter(url => url.endsWith('.wasm'))) {
      const file = await cache.match(path);
      if (file?.headers.get('content-type') !== 'application/wasm') {
        throw new Error('Invalid cached game module');
      }
      checkGame(await WebAssembly.compile(await file.arrayBuffer()));
    }
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
}

sw.addEventListener('install', (event) => {
  event.waitUntil(install());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('ml-cache-') && key !== CACHE) await caches.delete(key);
      }
      await sw.clients.claim();
    })()
  );
});

// A new build installs but waits (we never auto-skipWaiting). The client shows an "update
// available" prompt and, only if the user accepts, asks this waiting worker to take over now.
sw.addEventListener('message', (event) => {
  if ((event.data as { type?: string } | null)?.type === 'SKIP_WAITING') sw.skipWaiting();
});

sw.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return; // never touch cross-origin requests

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);

      // Build/static/prerendered assets are versioned per build — serve them cache-first.
      if (PRECACHE.includes(url.pathname)) {
        const hit = await cache.match(url.pathname);
        if (hit) return hit;
      }

      if (event.request.mode === 'navigate' && /^\/(?:play|daily)\//.test(url.pathname)) {
        const shell = await cache.match('/');
        if (shell) return shell;
      }

      try {
        const response = await fetch(event.request);
        // Runtime-cache non-navigation assets only (e.g. the lazily-loaded generator worker
        // chunk), so an HTML page is never served stale and the cache can't grow per visited
        // route. Best-effort — a full quota must not reject the response.
        if (response.status === 200 && event.request.mode !== 'navigate') {
          cache.put(event.request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const hit = await cache.match(event.request);
        if (hit) return hit;
        // Offline deep link to a client-rendered route → serve the cached app shell (`/` is
        // prerendered + precached); the SPA router then renders the requested route.
        if (event.request.mode === 'navigate') {
          const shell = await cache.match('/');
          if (shell) return shell;
        }
        throw new Error('offline and not in cache');
      }
    })()
  );
});
