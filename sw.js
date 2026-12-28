// 离线缓存。公开网站的 VERSION 由 tools/deploy_pages.py 按内容自动填。
const VERSION = '0e00b2ea8dbf';
// 同一个 github.io 域名下的网站共用缓存空间，所以带前缀，只清理自己的
const PREFIX = 'rebar-cut-';
const CACHE = PREFIX + VERSION;
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/app.js', 'js/core.js', 'js/import.js', 'js/solver.js', 'js/viewport.js', 'js/worker.js',
  'vendor/xlsx.full.min.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
