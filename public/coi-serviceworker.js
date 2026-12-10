/*
 * Cross-origin isolation service worker (the "coi-serviceworker" technique), written for this demo.
 *
 * Static hosts often cannot send the two headers that make a page cross-origin isolated:
 *   Cross-Origin-Opener-Policy: same-origin
 *   Cross-Origin-Embedder-Policy: require-corp
 * Without isolation there is no SharedArrayBuffer, so no wasm threads. This worker re-serves every
 * response of its scope with those headers added. The page registers it and reloads once; from then
 * on the page (and the pthread workers it starts) are served through it and are isolated.
 *
 * If the host does send the headers, the page is isolated already and never registers this worker.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  // a quirk of devtools: only-if-cached requests must be same-origin
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  // only our own origin: cross-origin responses would need CORS/CORP anyway
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.status === 0 || response.type === 'opaque') return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }),
  );
});
