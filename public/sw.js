/**
 * IKGPTU Attendance System Service Worker
 * ─────────────────────────────────────────────────────────────────────────────
 * This minimal service worker satisfies Chrome's PWA installability requirement.
 * Without a registered SW, the browser never fires `beforeinstallprompt`.
 *
 * Strategy: Network-first for all requests.
 * - No offline caching (Firebase handles its own offline persistence).
 * - Immediately activates and takes control of all clients.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const CACHE_NAME = 'ikgptu attendance system-v1';

// Install: skip waiting so the new SW activates immediately
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// Activate: claim all open clients immediately
self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      clients.claim(),
      // Clean up old caches from previous versions
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      ),
    ])
  );
});

// Fetch: network-first strategy
// Falls back to cache only for navigation requests (so the app shell loads offline)
self.addEventListener('fetch', (event) => {
  // Only handle GET requests — never intercept POST/PUT/DELETE (Firebase writes)
  if (event.request.method !== 'GET') return;

  // Skip cross-origin requests (Firebase, Cloudinary, Gemini, Google Auth)
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // Cache successful responses for the app shell (HTML, JS, CSS)
        if (response.ok && response.type === 'basic') {
          const responseClone = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return response;
      })
      .catch(() => {
        // Network failed — serve from cache if available
        return caches.match(event.request).then(
          (cached) => cached || new Response('Offline — please check your connection.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          })
        );
      })
  );
});
