// 离线缓存。公开网站的 VERSION 由 tools/deploy_pages.py 按内容自动填。
const VERSION = 'b4f731d881fa';
// 同一个 github.io 域名下的网站共用缓存空间，所以带前缀，只清理自己的
const PREFIX = 'rebar-cut-';
const CACHE = PREFIX + VERSION;
const FILES = ['./', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/app.js', 'js/core.js', 'js/import.js', 'js/sheet.js', 'js/solver.js', 'js/viewport.js', 'js/worker.js',
  'vendor/xlsx.full.min.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(FILES.map(async (u) => {
      // 带上版本号去取，绕开 GitHub 最长 10 分钟的缓存，免得新旧文件混在一起
      const res = await fetch(`${u}?v=${VERSION}`, { cache: 'reload' });
      if (!res.ok) throw new Error(`${u} ${res.status}`);
      if (u === './' && !(await res.clone().text()).includes(`name="app-version" content="${VERSION}"`)) throw new Error('网页还是旧的，下次再装');
      await c.put(u, res);
    })))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 网页来问现在接管的是哪一版
self.addEventListener('message', (e) => {
  if (e.data === 'version') e.ports[0].postMessage(VERSION);
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(e.request, { ignoreSearch: true }))
    .then((hit) => hit || fetch(e.request)));
});
