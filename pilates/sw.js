// Keeps a copy of the Pilates app on the phone so it opens without internet.
const CACHE = 'pilates15-v7';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const FONTS = 'https://fonts.googleapis.com/css2?family=Sofia+Sans+Condensed:wght@800&family=Instrument+Sans:wght@400;600&display=swap';

// Fonts are a nice extra: if they can't be saved, the app still works.
async function saveFonts(cache) {
  try {
    const res = await fetch(FONTS);
    if (!res.ok) return;
    const css = await res.clone().text();
    await cache.put(FONTS, res);
    const urls = [...css.matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]);
    await Promise.all(urls.map(u => cache.add(u).catch(() => {})));
  } catch (e) {}
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // Only clear this app's own old copies, never those of other apps on the same site.
    for (const k of await caches.keys()) if (k.startsWith('pilates15-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
    await saveFonts(await caches.open(CACHE));
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const mine = url.href.startsWith(self.registration.scope);
  const font = url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com';
  if (e.request.method !== 'GET' || !(mine || font)) return;
  // Open the saved copy straight away, and quietly fetch any newer one for next time.
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: mine });
    if (saved && font) return saved;
    const fresh = fetch(e.request).then(async r => {
      if (r.ok) await cache.put(e.request, r.clone());
      return r;
    });
    if (saved) { e.waitUntil(fresh.catch(() => {})); return saved; }
    return fresh;
  })());
});
