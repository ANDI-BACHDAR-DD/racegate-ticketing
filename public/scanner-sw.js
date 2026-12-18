// RaceGate scanner: keeps the scanner page and its scripts on the device, so a basecamp desk can reopen it with no
// signal. Only pages under /scanner/ are controlled (the scope set at registration). Data is not cached here: the
// manifest and check-ins live in IndexedDB, written by the page itself.
const CACHE = "racegate-scanner-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("racegate-scanner-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

/** The network first, with a short wait: weak basecamp signal should fall back to the copy, not hang. */
async function pageFirstFromNetwork(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ]);
    // A redirect to the login page is not the scanner: keep the last good copy instead.
    if (response.ok && !response.redirected) await cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) ?? Response.error();
  }
}

/** Build files never change under the same name, so the stored copy is always right. */
async function fileFromCache(request) {
  const cache = await caches.open(CACHE);
  const stored = await cache.match(request);
  if (stored) return stored;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && url.pathname.startsWith("/scanner/")) event.respondWith(pageFirstFromNetwork(request));
  else if (url.pathname.startsWith("/_next/static/")) event.respondWith(fileFromCache(request));
});
