// Keeps a copy of the invoice app on the phone so it opens without internet.
const CACHE = 'invoices-v3';
const FILES = ['./', 'index.html', 'cloud.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'logo.jpg'];
const SHARED = ['../db-board/config.js', 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js'];
const FONTS = 'https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap';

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
    await Promise.all(SHARED.map(f => cache.add(f).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    // Only clear this app's own old copies, never those of other apps on the same site.
    for (const k of await caches.keys()) if (k.startsWith('invoices-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
    await saveFonts(await caches.open(CACHE));
  })());
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const mine = url.href.startsWith(self.registration.scope);
  const font = SHARED.some(f => new URL(f, self.registration.scope).href === url.href) || url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com';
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
