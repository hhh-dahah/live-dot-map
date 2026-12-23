import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from '@playwright/test';
import { validateMapDocument } from '../../src/shared/index.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const CLOUD_DIST = process.env.CLOUD_WEB_DIST || resolve(ROOT, '.edgeone-deploy/cloud');
const SHOT_DIR = process.env.BROWSER_SCREENSHOTS || resolve(ROOT, '..', '程序实训分支', '截图', 'U2');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function makeSeedMaps() {
  const now = Date.now();
  return [
    {
      id: 'm1',
      title: '毕业设计后端架构与压测方案对比（第二轮复盘记录）',
      version: 14,
      sizeBytes: 18842,
      createdAt: new Date(now - 3600_000 * 10).toISOString(),
      updatedAt: new Date(now - 15_000).toISOString(),
    },
    {
      id: 'm2',
      title: '活点地图线上版功能拆解',
      version: 7,
      sizeBytes: 9321,
      createdAt: new Date(now - 86_400_000 * 3).toISOString(),
      updatedAt: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: 'm3',
      title: '读书笔记',
      version: 3,
      sizeBytes: 2640,
      createdAt: new Date(now - 86_400_000 * 8).toISOString(),
      updatedAt: new Date(now - 86_400_000 * 5).toISOString(),
    },
    {
      id: 'm4',
      title: '周末杭州两日路线',
      version: 1,
      sizeBytes: 1120,
      createdAt: new Date(now - 86_400_000 * 15).toISOString(),
      updatedAt: new Date(now - 86_400_000 * 12).toISOString(),
    },
  ];
}

function makeSampleLocalDraft(name = '未登录时画的草稿图') {
  const now = '2026-12-23T08:00:00.000Z';
  const doc = {
    version: 2,
    mapId: 'local-draft-1',
    revision: 0,
    lastEventId: 0,
    name,
    mapDir: '.live-dot-map',
    createdAt: now,
    updatedAt: now,
    view: { x: 0, y: 0, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 2, edge: 1, ann: 1, nodeName: 2, edgeName: 1, routeName: 1 },
    routes: [{ id: 'r1', name: '主路线', source: null, main: true, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 0 }],
    nodes: [{ id: 'n1', num: '01', name: '随手记的想法', type: '目标', kind: 'goal', route: 'r1', x: 0, y: 0, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 0 }],
    edges: [],
    anns: [],
  };
  return {
    schema: 1,
    savedAt: now,
    hash: 'deadbeef',
    metadata: { writerId: 'tab-1', writeSeq: 1 },
    document: doc,
  };
}

function readJsonBody(req) {
  return new Promise((res, rej) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return res(null);
      try { res(JSON.parse(raw)); } catch (e) { rej(e); }
    });
    req.on('error', rej);
  });
}

function createMockServer() {
  const state = {
    authenticated: false,
    user: { id: 'u1', username: 'lin_xiaoyu' },
    maps: makeSeedMaps(),
    loginMode: 'ok',       // ok | 401 | 429 | 502
    registerMode: 'ok',    // ok | 409 | 429
    mapsMode: 'ok',        // ok | 502 | slow
    mapsDelayMs: 0,
    createMode: 'ok',      // ok | 409 | 500
    createDelayMs: 0,
    createdPayloads: [],
    patchPayloads: [],
    deletedIds: [],
    logoutCalls: 0,
    missingCsrfHeaders: [],
    nextId: 100,
    swLegacyMode: false,
    meHits: 0,
  };

  const legacySw = `
    const CACHE = 'live-dot-map-v8';
    self.addEventListener('install', e => {
      e.waitUntil(caches.open(CACHE).then(c => c.put('/api/auth/me', new Response(JSON.stringify({ id: 'stale', username: 'stale_sw_user' }), { headers: { 'Content-Type': 'application/json' } }))).then(() => self.skipWaiting()));
    });
    self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', e => {
      if (e.request.method !== 'GET') return;
      const u = new URL(e.request.url);
      if (u.pathname.startsWith('/api/')) {
        e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
      }
    });
  `;
  const freshSw = `
    const CACHE = 'live-dot-map-v10';
    self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
    self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
    self.addEventListener('fetch', e => {
      const u = new URL(e.request.url);
      if (u.pathname.startsWith('/api/') || u.pathname.startsWith('/cloud/')) return;
    });
  `;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const sendJson = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(state.swLegacyMode ? legacySw : freshSw);
      return;
    }

    if (url.pathname === '/app.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>画布占位</title><h1>APP:${url.search}</h1>`);
      return;
    }

    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><meta charset="utf-8"><title>首页占位</title><h1>HOME</h1>');
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.headers['x-ldm-request'] !== '1') {
        state.missingCsrfHeaders.push(`${req.method} ${url.pathname}`);
        sendJson(403, { error: { code: 'CSRF_REJECTED', message: '缺少防跨站请求头' } });
        return;
      }

      if (url.pathname === '/api/auth/me' && req.method === 'GET') {
        state.meHits += 1;
        if (!state.authenticated) {
          sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '请先登录' } });
          return;
        }
        sendJson(200, state.user);
        return;
      }

      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        await new Promise((r) => setTimeout(r, 80));
        if (state.loginMode === '401') {
          sendJson(401, { error: { code: 'BAD_CREDENTIALS', message: '用户名或密码不正确，请再试一次。' } });
          return;
        }
        if (state.loginMode === '429') {
          sendJson(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: '尝试次数太多，请 15 分钟后再试。' } });
          return;
        }
        if (state.loginMode === '502') {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '后端服务暂时不可用，请稍后再试。' } });
          return;
        }
        const body = await readJsonBody(req);
        state.authenticated = true;
        state.user = { id: 'u1', username: body?.username || 'lin_xiaoyu' };
        sendJson(200, state.user);
        return;
      }

      if (url.pathname === '/api/auth/register' && req.method === 'POST') {
        await new Promise((r) => setTimeout(r, 80));
        if (state.registerMode === '409') {
          sendJson(409, { error: { code: 'USERNAME_TAKEN', message: '这个用户名已经被注册了，请换一个试试。' } });
          return;
        }
        if (state.registerMode === '429') {
          sendJson(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: '注册太频繁了，请稍后再试。' } });
          return;
        }
        const body = await readJsonBody(req);
        state.authenticated = true;
        state.user = { id: 'u1', username: body?.username || 'new_user' };
        sendJson(201, state.user);
        return;
      }

      if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
        state.logoutCalls += 1;
        state.authenticated = false;
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      if (!state.authenticated) {
        sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '请先登录' } });
        return;
      }

      if (url.pathname === '/api/maps' && req.method === 'GET') {
        if (state.mapsDelayMs > 0) {
          await new Promise((r) => setTimeout(r, state.mapsDelayMs));
        }
        if (state.mapsMode === '502') {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '暂时连不上云端服务，请稍后再试。' } });
          return;
        }
        sendJson(200, { maps: state.maps });
        return;
      }

      if (url.pathname === '/api/maps' && req.method === 'POST') {
        if (state.createDelayMs > 0) {
          await new Promise((r) => setTimeout(r, state.createDelayMs));
        }
        if (state.createMode === '409') {
          sendJson(409, { error: { code: 'MAP_LIMIT_REACHED', message: '最多只能保存 50 张云端地图。' } });
          return;
        }
        if (state.createMode === '500') {
          sendJson(500, { error: { code: 'INTERNAL_ERROR', message: '服务器保存失败，请稍后重试。' } });
          return;
        }
        const body = await readJsonBody(req);
        state.createdPayloads.push(body);
        const now = new Date().toISOString();
        const created = {
          id: `m-${++state.nextId}`,
          title: body?.title || '未命名地图',
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        state.maps = [created, ...state.maps];
        sendJson(201, created);
        return;
      }

      const mapMatch = url.pathname.match(/^\/api\/maps\/([^/]+)$/);
      if (mapMatch && req.method === 'PATCH') {
        const id = decodeURIComponent(mapMatch[1]);
        const body = await readJsonBody(req);
        state.patchPayloads.push({ id, body });
        const target = state.maps.find((m) => m.id === id);
        if (!target) {
          sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在' } });
          return;
        }
        target.title = body.title;
        target.updatedAt = new Date().toISOString();
        sendJson(200, { id: target.id, title: target.title, version: target.version, updatedAt: target.updatedAt });
        return;
      }

      if (mapMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(mapMatch[1]);
        state.deletedIds.push(id);
        state.maps = state.maps.filter((m) => m.id !== id);
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      sendJson(404, { error: { code: 'NOT_FOUND', message: '接口不存在' } });
      return;
    }

    if (url.pathname === '/cloud') {
      res.writeHead(302, { Location: '/cloud/' });
      res.end();
      return;
    }

    if (url.pathname.startsWith('/cloud/')) {
      const rel = url.pathname.slice('/cloud/'.length) || 'index.html';
      const safeRel = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = join(CLOUD_DIST, safeRel);
      let body;
      try {
        body = await readFile(filePath);
      } catch {
        filePath = join(CLOUD_DIST, 'index.html');
        body = await readFile(filePath);
      }
      const type = MIME[extname(filePath)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  return { state, server };
}

async function assertMobileMetrics(page, widthLabel) {
  const result = await page.evaluate(() => {
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const smallButtons = [];
    for (const el of document.querySelectorAll('button, a.btn, a.btn-open')) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (rect.height < 43.5) {
        smallButtons.push({ text: el.textContent?.trim(), h: rect.height });
      }
    }
    const smallInputs = [];
    for (const el of document.querySelectorAll('input')) {
      if (el.type === 'file' || el.classList.contains('sr-only')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 16) smallInputs.push({ id: el.id, fontSize: fs });
    }
    return { overflow, smallButtons, smallInputs };
  });
  assert.ok(result.overflow <= 1, `${widthLabel} 出现横向滚动: overflow=${result.overflow}`);
  assert.deepEqual(result.smallButtons, [], `${widthLabel} 存在高度 < 44px 的按钮`);
  assert.deepEqual(result.smallInputs, [], `${widthLabel} 存在字号 < 16px 的输入框`);
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return candidates.find((p) => existsSync(p));
}

test('cloud-web 浏览器端到端验收与截图', { timeout: 90_000 }, async () => {
  await mkdir(SHOT_DIR, { recursive: true });
  const { state, server } = createMockServer();
  let browser;
  const pageErrors = [];

  try {
    await new Promise((res) => server.listen(0, '127.0.0.1', res));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const executablePath = findBrowserExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    // 1. 登录页：错误码、断网、恶意 next、显示密码、截图
    const loginCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginPage = await loginCtx.newPage();
    loginPage.on('pageerror', (e) => pageErrors.push(e.message));

    await loginPage.goto(`${baseUrl}/cloud/#/login?next=${encodeURIComponent('/app.html?cloud=m1')}`);
    await loginPage.getByText('登录后会继续打开刚才那张地图。').waitFor();
    await loginPage.screenshot({ path: resolve(SHOT_DIR, 'login-1440x900.png'), fullPage: true });

    await loginPage.setViewportSize({ width: 390, height: 844 });
    await loginPage.screenshot({ path: resolve(SHOT_DIR, 'login-390x844.png'), fullPage: true });
    await assertMobileMetrics(loginPage, 'login-390');
    await loginPage.setViewportSize({ width: 320, height: 568 });
    await assertMobileMetrics(loginPage, 'login-320');
    await loginPage.setViewportSize({ width: 1440, height: 900 });

    // 显示/隐藏密码
    await loginPage.fill('#login-username', 'lin_xiaoyu');
    await loginPage.fill('#login-password', 'secret1234');
    assert.equal(await loginPage.getAttribute('#login-password', 'type'), 'password');
    await loginPage.getByRole('button', { name: '显示密码' }).click();
    assert.equal(await loginPage.getAttribute('#login-password', 'type'), 'text');
    await loginPage.getByRole('button', { name: '隐藏密码' }).click();
    assert.equal(await loginPage.getAttribute('#login-password', 'type'), 'password');

    // 401 / 429 / 502 / 断网
    state.loginMode = '401';
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.getByRole('alert').filter({ hasText: '用户名或密码不正确' }).waitFor();

    state.loginMode = '429';
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.getByRole('alert').filter({ hasText: '尝试次数太多' }).waitFor();

    state.loginMode = '502';
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.getByRole('alert').filter({ hasText: '后端服务暂时不可用' }).waitFor();

    await loginPage.route('**/api/auth/login', (route) => route.abort('failed'));
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.getByRole('alert').filter({ hasText: '网络连接中断' }).waitFor();
    await loginPage.unroute('**/api/auth/login');

    // 恶意 next 被拒绝：登录后应落在 #/maps，不跳外站
    state.loginMode = 'ok';
    await loginPage.goto(`${baseUrl}/cloud/#/login?next=${encodeURIComponent('https://evil.example/steal')}`);
    assert.equal(await loginPage.getByText('登录后会继续打开刚才那张地图。').count(), 0);
    await loginPage.fill('#login-username', 'lin_xiaoyu');
    await loginPage.fill('#login-password', 'secret1234');
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.waitForURL('**/cloud/#/maps');
    await loginPage.getByText('毕业设计后端架构与压测方案对比').waitFor();

    // 合法 next：登录后跳 /app.html?cloud=m1
    state.authenticated = false;
    await loginPage.goto(`${baseUrl}/cloud/#/login?next=${encodeURIComponent('/app.html?cloud=m1')}`);
    await loginPage.fill('#login-username', 'lin_xiaoyu');
    await loginPage.fill('#login-password', 'secret1234');
    await loginPage.getByRole('button', { name: '登录', exact: true }).click();
    await loginPage.waitForURL('**/app.html?cloud=m1');
    await loginCtx.close();

    // 2. 注册页：修正文案、409、成功、截图
    const regCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const regPage = await regCtx.newPage();
    regPage.on('pageerror', (e) => pageErrors.push(e.message));
    await regPage.goto(`${baseUrl}/cloud/#/register`);
    await regPage.getByText('暂不支持找回密码，请记好。').waitFor();
    assert.doesNotMatch(await regPage.textContent('body'), /UTF-8|72\s*字节/);
    await regPage.screenshot({ path: resolve(SHOT_DIR, 'register-1440x900.png'), fullPage: true });

    await regPage.setViewportSize({ width: 390, height: 844 });
    await regPage.screenshot({ path: resolve(SHOT_DIR, 'register-390x844.png'), fullPage: true });
    await assertMobileMetrics(regPage, 'register-390');
    await regPage.setViewportSize({ width: 320, height: 568 });
    await assertMobileMetrics(regPage, 'register-320');
    await regPage.setViewportSize({ width: 1440, height: 900 });

    // 超长密码提示
    await regPage.fill('#register-username', '林小雨');
    await regPage.fill('#register-password', '密码'.repeat(13));
    await regPage.locator('#register-password').blur();
    await regPage.getByText('密码太长，请缩短一些').waitFor();

    // 409 用户名占用
    state.registerMode = '409';
    await regPage.fill('#register-password', 'goodpass123');
    await regPage.getByRole('button', { name: '注册并登录' }).click();
    await regPage.getByRole('alert').filter({ hasText: '已经被注册' }).waitFor();

    // 注册成功进空列表
    state.registerMode = 'ok';
    state.maps = [];
    await regPage.getByRole('button', { name: '注册并登录' }).click();
    await regPage.waitForURL('**/cloud/#/maps');
    await regPage.getByText('还没有云端地图').waitFor();
    assert.equal(await regPage.getByRole('link', { name:'先跟着做一遍' }).getAttribute('href'), '/app.html?tour=1&next=%2Fcloud%2F%23%2Fmaps');
    await regPage.screenshot({ path: resolve(SHOT_DIR, 'maps-empty-1440x900.png'), fullPage: true });
    await regPage.setViewportSize({ width: 390, height: 844 });
    await regPage.screenshot({ path: resolve(SHOT_DIR, 'maps-empty-390x844.png'), fullPage: true });
    await assertMobileMetrics(regPage, 'maps-empty-390');
    await regCtx.close();

    // 3. 我的地图：加载过渡（200ms 不闪、1200ms 出现、>3s 出现休眠唤醒提示无秒数）、加载失败截图
    const loadCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loadPage = await loadCtx.newPage();
    loadPage.on('pageerror', (e) => pageErrors.push(e.message));
    state.authenticated = true;
    state.maps = makeSeedMaps();

    // 3a. 200ms 内不显示 loader
    state.mapsDelayMs = 200;
    await loadPage.goto(`${baseUrl}/cloud/#/maps`);
    await loadPage.waitForTimeout(100);
    assert.equal(await loadPage.locator('.ldm-loader').count(), 0, '200ms 快请求不应闪出加载动画');
    await loadPage.getByText('毕业设计后端架构与压测方案对比').waitFor();

    // 3b. 慢请求：超过 3s 显示休眠提示（不写秒数）
    state.mapsDelayMs = 4200;
    await loadPage.reload();
    await loadPage.locator('.ldm-loader').waitFor({ timeout: 2000 });
    await loadPage.getByText('服务可能刚从休眠中醒来，请稍等，不用刷新页面。').waitFor({ timeout: 4500 });
    await loadPage.screenshot({ path: resolve(SHOT_DIR, 'maps-loading-1440x900.png'), fullPage: true });
    await loadPage.setViewportSize({ width: 390, height: 844 });
    await loadPage.screenshot({ path: resolve(SHOT_DIR, 'maps-loading-390x844.png'), fullPage: true });
    await loadPage.getByText('毕业设计后端架构与压测方案对比').waitFor({ timeout: 4000 });

    // 3c. 加载失败截图 & 重试恢复
    state.mapsDelayMs = 0;
    state.mapsMode = '502';
    await loadPage.setViewportSize({ width: 1440, height: 900 });
    await loadPage.reload();
    await loadPage.getByRole('heading', { name: '暂时连不上云端服务' }).waitFor();
    await loadPage.screenshot({ path: resolve(SHOT_DIR, 'maps-error-1440x900.png'), fullPage: true });
    await loadPage.setViewportSize({ width: 390, height: 844 });
    await loadPage.screenshot({ path: resolve(SHOT_DIR, 'maps-error-390x844.png'), fullPage: true });
    await assertMobileMetrics(loadPage, 'maps-error-390');

    state.mapsMode = 'ok';
    await loadPage.getByRole('button', { name: '重新加载' }).click();
    await loadPage.getByText('毕业设计后端架构与压测方案对比').waitFor();
    await loadCtx.close();

    // 4. 我的地图：主列表截图、XSS、本地未上传草稿提示、改名、删除、导入、新建、退出清暂存
    const mapsCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mapsPage = await mapsCtx.newPage();
    mapsPage.on('pageerror', (e) => pageErrors.push(e.message));
    state.maps = makeSeedMaps();
    state.maps.push({
      id: 'm-xss',
      title: '<img src=x onerror="window.__xss=1">安全测试',
      version: 2,
      sizeBytes: 300,
      createdAt: new Date().toISOString(),
      updatedAt: new Date(Date.now() - 86_400_000 * 2).toISOString(),
    });
    state.authenticated = true;

    // 预先写入云端暂存（m1）以显示“本机有未同步修改”徽标与退出提醒
    await mapsPage.goto(`${baseUrl}/cloud/#/maps`);
    await mapsPage.evaluate((draft) => {
      localStorage.setItem('ldm-cloud-draft:v1:u1:m1', JSON.stringify({
        userId: 'u1',
        mapId: 'm1',
        title: '毕业设计后端架构与压测方案对比（第二轮复盘记录）',
        baseVersion: 14,
        savedAt: new Date().toISOString(),
        document: draft.document,
      }));
    }, makeSampleLocalDraft());
    await mapsPage.reload();
    await mapsPage.getByText('本机有未同步修改').waitFor();
    // 验证卡片不显示版本号和大小
    const firstCardText = await mapsPage.locator('.map-card').first().textContent();
    assert.doesNotMatch(firstCardText, /第\s*\d+\s*版|KB|MB|字节/);
    // 验证 XSS 被按纯文本显示
    assert.equal(await mapsPage.evaluate(() => Boolean(window.__xss)), false);
    assert.ok(await mapsPage.getByText('<img src=x onerror="window.__xss=1">安全测试').isVisible());

    await mapsPage.screenshot({ path: resolve(SHOT_DIR, 'maps-1440x900.png'), fullPage: true });
    await mapsPage.setViewportSize({ width: 390, height: 844 });
    await mapsPage.screenshot({ path: resolve(SHOT_DIR, 'maps-390x844.png'), fullPage: true });
    await assertMobileMetrics(mapsPage, 'maps-390');
    await mapsPage.setViewportSize({ width: 320, height: 568 });
    await assertMobileMetrics(mapsPage, 'maps-320');
    await mapsPage.setViewportSize({ width: 1440, height: 900 });

    // 验证搜索框（5 张地图时自动显示）
    await mapsPage.fill('#map-search', '杭州');
    assert.equal(await mapsPage.locator('.map-card').count(), 1);
    await mapsPage.fill('#map-search', '');
    assert.equal(await mapsPage.locator('.map-card').count(), 5);

    // 4a. U1e 未上传本地草稿提示条：先测失败保留，再测双击只建一张并清除
    await mapsPage.evaluate((draft) => {
      localStorage.setItem('live-dot-map:map', JSON.stringify(draft));
    }, makeSampleLocalDraft('浏览器留下的画布图'));
    await mapsPage.reload();
    await mapsPage.getByText('这个浏览器里还有一张没保存到云端的地图').waitFor();

    // 失败时不删除本地草稿
    state.createMode = '500';
    await mapsPage.getByRole('button', { name: '保存到云端' }).click();
    await mapsPage.getByRole('alert').filter({ hasText: '服务器保存失败' }).waitFor();
    assert.ok(await mapsPage.evaluate(() => Boolean(localStorage.getItem('live-dot-map:map'))));

    // 双击“保存到云端”只发一次 POST
    state.createMode = 'ok';
    state.createDelayMs = 250;
    const beforeCount = state.createdPayloads.length;
    await mapsPage.getByRole('button', { name: '保存到云端' }).dblclick();
    await mapsPage.getByText('已保存到云端').waitFor({ timeout: 3000 });
    state.createDelayMs = 0;
    assert.equal(state.createdPayloads.length - beforeCount, 1, '重复点击不得建出两张地图');
    assert.equal(await mapsPage.evaluate(() => localStorage.getItem('live-dot-map:map')), null, '保存成功后应清除本地草稿');

    // 暂不处理不删除本地草稿
    await mapsPage.evaluate((draft) => {
      localStorage.setItem('live-dot-map:map', JSON.stringify(draft));
    }, makeSampleLocalDraft('暂不处理的草稿'));
    await mapsPage.reload();
    await mapsPage.getByText('这个浏览器里还有一张没保存到云端的地图').waitFor();
    await mapsPage.getByRole('button', { name: '暂不处理' }).click();
    assert.equal(await mapsPage.getByText('这个浏览器里还有一张没保存到云端的地图').count(), 0);
    assert.ok(await mapsPage.evaluate(() => Boolean(localStorage.getItem('live-dot-map:map'))));

    // 4b. 改名弹窗与 Esc 归还焦点
    const firstRename = mapsPage.locator('.map-card').first().getByRole('button', { name: '改名' });
    await firstRename.click();
    await mapsPage.keyboard.press('Escape');
    await mapsPage.waitForTimeout(50);
    assert.equal(await firstRename.evaluate((el) => el === document.activeElement), true, 'Esc 关闭弹窗后焦点应归还触发按钮');

    await firstRename.click();
    await mapsPage.fill('#rename-input', '改名后的测试地图');
    await mapsPage.getByRole('button', { name: '保存名称' }).click();
    await mapsPage.getByText('改名后的测试地图').waitFor();

    // 4c. 导入本地 JSON（v1 自动迁移）
    const v1Json = JSON.stringify({
      version: 1,
      name: '导入的旧版图',
      updatedAt: '2026-12-20',
      routes: [{ id: 'r1', name: '主路线', source: null, main: true }],
      nodes: [],
      edges: [],
      anns: [],
    });
    await mapsPage.locator('input[type="file"]').setInputFiles({
      name: 'legacy.json',
      mimeType: 'application/json',
      buffer: Buffer.from(v1Json, 'utf8'),
    });
    await mapsPage.getByText('已导入「导入的旧版图」').waitFor();
    assert.equal(validateMapDocument(state.createdPayloads.at(-1).document).ok, true);

    // 4d. 删除地图（确认）
    const cardToDelete = mapsPage.locator('.map-card', { hasText: '导入的旧版图' });
    await cardToDelete.getByRole('button', { name: '删除' }).click();
    await mapsPage.getByRole('dialog').getByText('导入的旧版图').waitFor();
    await mapsPage.getByRole('button', { name: '确认删除' }).click();
    await mapsPage.getByText('已删除地图').waitFor();

    // 4e. 退出登录：检测到云端暂存先提示 -> 取消保留 -> 确认清除并跳登录
    await mapsPage.getByRole('button', { name: '退出' }).click();
    await mapsPage.getByText('有未保存的内容，确定退出吗？').waitFor();
    await mapsPage.getByRole('button', { name: '先不退出' }).click();
    assert.ok(await mapsPage.evaluate(() => Boolean(localStorage.getItem('ldm-cloud-draft:v1:u1:m1'))));

    await mapsPage.getByRole('button', { name: '退出' }).click();
    await mapsPage.getByRole('button', { name: '清除暂存并退出' }).click();
    await mapsPage.waitForURL('**/cloud/#/login');
    assert.equal(await mapsPage.evaluate(() => localStorage.getItem('ldm-cloud-draft:v1:u1:m1')), null);

    // 4f. 新建地图并校验初始正文
    state.authenticated = true;
    await mapsPage.goto(`${baseUrl}/cloud/#/maps`);
    await mapsPage.getByRole('button', { name: '新建地图' }).click();
    await mapsPage.waitForURL('**/app.html?cloud=m-*');
    assert.equal(validateMapDocument(state.createdPayloads.at(-1).document).ok, true);
    await mapsCtx.close();

    // 5. 旧版 Service Worker 接管：/cloud/ 首次请求 /api 前先接管旧 SW，不被旧缓存污染
    const swCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const swPage = await swCtx.newPage();
    swPage.on('pageerror', (e) => pageErrors.push(e.message));
    state.swLegacyMode = true;
    state.authenticated = true;
    state.user = { id: 'u1', username: 'lin_xiaoyu' };
    await swPage.goto(`${baseUrl}/`);
    await swPage.evaluate(async () => {
      const reg = await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
      }
      return Boolean(reg.active);
    });
    // 服务器切到新版 v9 SW，再打开 /cloud/#/maps，验证不是 stale_sw_user 且命中真实 /api/auth/me
    state.swLegacyMode = false;
    const meHitsBefore = state.meHits;
    await swPage.goto(`${baseUrl}/cloud/#/maps`);
    await swPage.getByText('lin_xiaoyu').waitFor({ timeout: 5000 });
    assert.equal(await swPage.getByText('stale_sw_user').count(), 0);
    assert.ok(state.meHits > meHitsBefore, '应由新版 SW 放行并真实请求 /api/auth/me');
    await swCtx.close();

    assert.deepEqual(state.missingCsrfHeaders, [], '所有写请求必须携带 X-LDM-Request: 1');
    // Practice hands off to the existing create flow only after the user confirms.
    const tourContext = await browser.newContext({ serviceWorkers:'block' });
    const practiceHtml = await readFile(resolve(ROOT, 'app.html'), 'utf8');
    await tourContext.route('**/app.html?tour=*', route => route.fulfill({
      contentType:'text/html; charset=utf-8', body:practiceHtml,
    }));
    await tourContext.addInitScript(() => { window.__LIVEDOT_FORCE_ONLINE__ = true; });
    const tourPage = await tourContext.newPage();
    tourPage.on('pageerror', (e) => pageErrors.push(e.message));
    const count = state.createdPayloads.length;
    state.authenticated = true;
    state.maps = [];
    await tourPage.goto(`${baseUrl}/cloud/#/maps?new=1`);
    await tourPage.waitForURL('**/cloud/#/maps');
    assert.equal(state.createdPayloads.length, count);
    await tourPage.getByRole('link', {name:'先跟着做一遍'}).click();
    await tourPage.getByRole('dialog', {name:'项目，是你要做的一件事'}).waitFor();
    await tourPage.getByRole('button', {name:'下一步'}).click();
    await tourPage.getByRole('dialog', {name:'地图，是这件事的记忆'}).waitFor();
    await tourPage.getByRole('button', {name:'下一步'}).click();
    const skip = tourPage.getByRole('button', {name:'跳过',exact:true});
    for (let step = 1; step <= 5; step++){
      await tourPage.locator(`#practice-tour[data-step="${step}"]`).waitFor();
      await skip.click();
    }
    await tourPage.getByRole('link', {name:'新建地图',exact:true}).click();
    await tourPage.waitForURL('**/app.html?cloud=*');
    assert.equal(state.createdPayloads.length, count + 1);
    await tourPage.goBack();
    await tourPage.getByRole('heading', {name:'我的地图'}).waitFor();
    assert.equal(state.createdPayloads.length, count + 1);
    state.authenticated = false;
    await tourPage.goto(`${baseUrl}/app.html?tour=1`);
    await tourPage.getByRole('dialog', {name:'项目，是你要做的一件事'}).waitFor();
    await skip.click();
    for (let step = 1; step <= 5; step++){
      await tourPage.locator(`#practice-tour[data-step="${step}"]`).waitFor();
      await skip.click();
    }
    await tourPage.getByRole('link', {name:'登录并新建',exact:true}).click();
    await tourPage.getByText('登录后会新建一张地图。').waitFor();
    assert.equal(state.createdPayloads.length, count + 1);
    await tourPage.fill('#login-username', 'lin_xiaoyu');
    await tourPage.fill('#login-password', 'secret1234');
    await tourPage.getByRole('button', {name:'登录',exact:true}).click();
    await tourPage.waitForURL('**/app.html?cloud=*');
    assert.equal(state.createdPayloads.length, count + 2);
    await tourContext.close();
    assert.deepEqual(pageErrors, [], '页面不得出现未捕获 JS 错误');
  } finally {
    await browser?.close();
    server.closeAllConnections?.();
    server.close();
  }
});
