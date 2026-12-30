// Keeps a complete copy of the app on the device. Each time the app opens online it compares every file with the
// website and swaps in the new set only when all of it has arrived, so there is no version number to maintain.
const CACHE = 'teamrow', FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/core.js', 'js/erg.js', 'js/store.js', 'js/audio.js', 'js/charts.js', 'js/results.js',
  'fonts/barlow-latin-500-normal.woff2', 'fonts/barlow-latin-700-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2', 'fonts/baloo-2-latin-600-normal.woff2', 'fonts/baloo-2-latin-800-normal.woff2',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-mask-512.png',
  'sounds/alarm.mp3', 'sounds/fanfare.mp3', 'sounds/finale.mp3', 'sounds/chime.mp3'];
const same = (a, b) => { if (a.byteLength !== b.byteLength) return false; const x = new Uint8Array(a), y = new Uint8Array(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
async function refresh() {
  const c = await caches.open(CACHE);
  const got = await Promise.all(FILES.map(async f => {
    const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok || (r.redirected && new URL(r.url).origin !== location.origin)) throw new Error(f);
    const body = await r.arrayBuffer(), old = await c.match(f), changed = !old || !same(body, await old.arrayBuffer());
    return { f, changed, res: changed && new Response(body, { headers: { 'content-type': r.headers.get('content-type') || 'application/octet-stream' } }) };
  }));
  const diff = got.filter(x => x.changed); await Promise.all(diff.map(x => c.put(x.f, x.res))); return diff.length;
}
self.addEventListener('install', e => e.waitUntil(refresh().then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('message', e => { if (e.data === 'refresh') e.waitUntil(refresh().then(n => { if (n) e.source.postMessage('updated'); }).catch(() => {})); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
