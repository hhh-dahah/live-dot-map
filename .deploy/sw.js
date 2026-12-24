/* 活点地图 PWA service worker:离线可用;不拦截 /api/* 与 /cloud/ 请求。
   HTML 走「网络优先」(拿最新版,离线回落缓存),静态资源走「缓存优先」。
   v11:刷新含线上 Markdown 编辑器和新版入口的缓存。
   v9:放行 /api/* 与 /cloud/ 请求,升级缓存版本并在 activate 时清空旧缓存;
   不在 install 阶段调用 skipWaiting(),仅在收到页面 SKIP_WAITING 消息时主动接管,
   避免 Chromium 在刷新/导航途中替换旧 SW 导致页面卡死。 */
const CACHE = 'live-dot-map-v11';
const SHELL = [
  './',
  './app.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // 接口请求与云端 Vue 应用不经过 Service Worker，避免返回过期缓存
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || url.pathname === '/cloud' || url.pathname.startsWith('/cloud/')) return;
  const isHtml = e.request.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
  if (isHtml){
    // 网络优先:有新版本立即生效;断网时回落缓存
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok){ const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
        return res;
      }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match('./app.html')))
    );
    return;
  }
  // 静态资源缓存优先
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok){ const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
      return res;
    }))
  );
});
