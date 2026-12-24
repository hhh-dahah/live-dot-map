import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appHtml = await readFile(new URL('../../app.html', import.meta.url), 'utf8');
const swJs = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
const cloudSrc = await readFile(new URL('../../src/web/app/main/11b-cloud.js', import.meta.url), 'utf8');

test('构建产物包含云端模块、引导入口与准确文案', () => {
  assert.match(appHtml, /const LiveDotCloud = /);
  assert.match(appHtml, /window\.LiveDotCloud = LiveDotCloud/);
  assert.match(appHtml, /登录 \/ 云端地图/);
  assert.match(appHtml, /\/cloud\/#\/maps/);
  assert.match(appHtml, /本地模式下文件都在你自己的文件夹里，不上传；云端地图会保存在服务器/);
  assert.match(appHtml, /本地模式存本机 · 云端地图存服务器/);
  assert.doesNotMatch(appHtml, /不上传任何服务器/);
});

test('云端模块源文件不使用 innerHTML，并携带 CSRF 头与安全路径检查', () => {
  assert.doesNotMatch(cloudSrc, /\.innerHTML\s*=/);
  assert.match(cloudSrc, /X-LDM-Request/);
  assert.match(cloudSrc, /safeNextPath/);
  assert.match(cloudSrc, /ldm-cloud-draft:v1:/);
});

test('sw.js 升级缓存版本且放行 /api/* 与 /cloud/', () => {
  assert.match(swJs, /const CACHE = 'live-dot-map-v12'/);
  assert.match(swJs, /url\.pathname === '\/api' \|\| url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(swJs, /url\.pathname === '\/cloud' \|\| url\.pathname\.startsWith\('\/cloud\/'\)/);
});

test('sw.js fetch 监听逻辑不对 /api/* 和 /cloud/* 调 respondWith', async () => {
  const listeners = {};
  const fakeSelf = {
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() {},
    clients: { claim() {} },
  };
  const fakeCaches = {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
    match: async () => new Response('cached'),
  };
  const fn = new Function('self', 'location', 'caches', 'fetch', swJs);
  fn(fakeSelf, { origin: 'https://example.com' }, fakeCaches, async () => new Response('net'));

  const bypassedPaths = [
    '/api',
    '/api/auth/me',
    '/api/maps/123',
    '/cloud',
    '/cloud/',
    '/cloud/#/login',
    '/cloud/api/maps',
  ];
  for (const path of bypassedPaths) {
    let responded = false;
    listeners.fetch({
      request: { method: 'GET', url: `https://example.com${path}`, mode: 'cors' },
      respondWith() { responded = true; },
    });
    assert.equal(responded, false, `${path} 不应被 sw.js 拦截`);
  }

  let appResponded = false;
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.com/app.html?cloud=abc', mode: 'navigate' },
    respondWith() { appResponded = true; },
  });
  assert.equal(appResponded, true, '/app.html 应由 sw.js 网络优先处理');
});

test('sw.js install 不自动 skipWaiting，且断网导航可回落缓存', async () => {
  const listeners = {};
  let skipWaitingCalled = false;
  let installPromise = null;
  const fakeSelf = {
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() { skipWaitingCalled = true; },
    clients: { claim() {} },
  };
  const cachedPage = new Response('<html>offline-shell</html>', { status: 200 });
  const fakeCaches = {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
    match: async (req) => (req === './app.html' || String(req?.url || req).includes('/app.html') ? cachedPage : undefined),
  };
  const fn = new Function('self', 'location', 'caches', 'fetch', swJs);
  fn(fakeSelf, { origin: 'https://example.com' }, fakeCaches, async () => { throw new TypeError('offline'); });

  listeners.install({ waitUntil(p) { installPromise = p; } });
  await installPromise;
  assert.equal(skipWaitingCalled, false, 'install 阶段不得调用 skipWaiting()');

  let responsePromise = null;
  listeners.fetch({
    request: { method: 'GET', url: 'https://example.com/app.html?cloud=abc', mode: 'navigate' },
    respondWith(p) { responsePromise = p; },
  });
  const res = await responsePromise;
  assert.equal(await res.text(), '<html>offline-shell</html>');
});
