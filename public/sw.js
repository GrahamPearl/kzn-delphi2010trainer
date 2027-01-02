/* Network first, so updates show at once; the saved copy is used only when the network fails. Same-site files only. */
const CACHE = "inft-v1";
self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) e.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (err) {
      const saved = await cache.match(request);
      if (saved) return saved;
      throw err;
    }
  })());
});
