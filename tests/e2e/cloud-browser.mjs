import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const shotDir = process.env.BROWSER_SCREENSHOTS || resolve(root, '..', '程序实训分支', '截图', 'U1');
await mkdir(shotDir, { recursive: true });

const appHtml = await readFile(resolve(root, 'app.html'));
const swJs = await readFile(resolve(root, 'sw.js'));
const manifest = await readFile(resolve(root, 'manifest.webmanifest'));
const icon192 = await readFile(resolve(root, 'icons/icon-192.png'));
const icon512 = await readFile(resolve(root, 'icons/icon-512.png'));

function makeSampleDoc(name = '云端测试图', extraNodes = []) {
  const now = '2026-12-23T08:00:00.000Z';
  return {
    version: 2,
    mapId: 'map-1',
    name,
    revision: 1,
    lastEventId: 0,
    createdAt: now,
    updatedAt: now,
    mapDir: '.live-dot-map',
    view: { x: 0, y: 0, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 3, edge: 2, ann: 1, nodeName: 3, edgeName: 2, routeName: 2 },
    routes: [{ id: 'r1', name: '主路线', source: null, main: true, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 }],
    nodes: [
      { id: 'n1', num: '01', name: '起点目标', type: '目标', kind: 'goal', route: 'r1', x: 0, y: 0, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
      { id: 'n2', num: '02', name: '云端保存方案', type: '结果', kind: 'result', route: 'r1', x: 260, y: 0, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
      ...extraNodes,
    ],
    edges: [
      { id: 'e1', from: 'n1', to: 'n2', name: '同步到服务器', status: 'success', route: 'r1', createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
    ],
    anns: [],
  };
}

function startMockServer() {
  const state = {
    authenticated: true,
    user: { id: 'u1', username: 'alice' },
    maps: new Map(),
    putCalls: [],
    postCalls: [],
    patchCalls: [],
    putHandler: null,
    getMapCount: 0,
    swServeLegacy: false,
    apiMeCount: 0,
    failMeStatus: 0,
    nextCreatedId: 100,
    mapLimitReached: false,
  };

  const resetMaps = () => {
    state.maps.clear();
    state.maps.set('m1', {
      id: 'm1',
      title: '产品探索地图',
      version: 1,
      document: makeSampleDoc('产品探索地图'),
      createdAt: '2026-12-23T08:00:00.000Z',
      updatedAt: '2026-12-23T08:00:00.000Z',
    });
    state.putCalls.length = 0;
    state.postCalls.length = 0;
    state.patchCalls.length = 0;
    state.putHandler = null;
    state.authenticated = true;
    state.getMapCount = 0;
    state.apiMeCount = 0;
    state.failMeStatus = 0;
    state.mapLimitReached = false;
  };
  resetMaps();

  const legacySw = `
    const CACHE = 'live-dot-map-v8';
    self.addEventListener('install', e => {
      e.waitUntil(caches.open(CACHE).then(c => c.put('/api/maps/sw-test', new Response(JSON.stringify({ source: 'cache' }), { headers: { 'Content-Type': 'application/json' } }))).then(() => self.skipWaiting()));
    });
    self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', e => {
      if (e.request.method !== 'GET') return;
      e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
    });
  `;

  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const sendJson = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/app.html' || url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(appHtml);
      return;
    }
    if (url.pathname === '/sw.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(state.swServeLegacy ? legacySw : swJs);
      return;
    }
    if (url.pathname === '/manifest.webmanifest') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
      res.end(manifest);
      return;
    }
    if (url.pathname === '/icons/icon-192.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(icon192);
      return;
    }
    if (url.pathname === '/icons/icon-512.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(icon512);
      return;
    }
    if (url.pathname === '/cloud/' || url.pathname === '/cloud') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><meta charset="utf-8"><body><div id="mock-cloud">MOCK_CLOUD_PAGE</div></body></html>');
      return;
    }
    if (url.pathname === '/api/maps/sw-test') {
      sendJson(200, { source: 'network' });
      return;
    }
    if (url.pathname === '/api/auth/me') {
      state.apiMeCount += 1;
      if (state.failMeStatus) { sendJson(state.failMeStatus, { error: { code: 'ERR', message: '服务异常' } }); return; }
      if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '未登录' } }); return; }
      sendJson(200, state.user);
      return;
    }

    const readBody = () => new Promise((ok) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { ok(text ? JSON.parse(text) : {}); } catch { ok({}); }
      });
    });

    if (url.pathname === '/api/maps' && req.method === 'POST') {
      if (req.headers['x-ldm-request'] !== '1') {
        sendJson(403, { error: { code: 'CSRF_REJECTED', message: '缺少 CSRF 头' } });
        return;
      }
      readBody().then((body) => {
        state.postCalls.push({ headers: req.headers, body });
        if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '请重新登录' } }); return; }
        if (state.mapLimitReached) { sendJson(409, { error: { code: 'MAP_LIMIT_REACHED', message: '已达到 50 张地图上限' } }); return; }
        const id = `m-new-${state.nextCreatedId++}`;
        const now = new Date().toISOString();
        const item = { id, title: body.title, version: 1, document: body.document, createdAt: now, updatedAt: now };
        state.maps.set(id, item);
        sendJson(201, { id, title: item.title, version: 1, createdAt: now, updatedAt: now });
      });
      return;
    }

    const m = /^\/api\/maps\/([^/]+)$/.exec(url.pathname);
    if (m) {
      const mapId = decodeURIComponent(m[1]);
      if (req.method === 'GET') {
        state.getMapCount += 1;
        if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '未登录' } }); return; }
        const item = state.maps.get(mapId);
        if (!item) { sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在或无权访问' } }); return; }
        sendJson(200, item);
        return;
      }
      if (req.method === 'PUT') {
        if (req.headers['x-ldm-request'] !== '1') {
          sendJson(403, { error: { code: 'CSRF_REJECTED', message: '缺少 CSRF 头' } });
          return;
        }
        readBody().then(async (body) => {
          state.putCalls.push({ mapId, headers: req.headers, body, at: Date.now() });
          if (state.putHandler) {
            await state.putHandler({ mapId, body, sendJson, res, state });
            return;
          }
          if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '登录已过期，请重新登录' } }); return; }
          const item = state.maps.get(mapId);
          if (!item) { sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在' } }); return; }
          if (body.baseVersion !== item.version) {
            sendJson(409, { error: { code: 'VERSION_CONFLICT', message: '云端版本已更新' }, currentVersion: item.version });
            return;
          }
          item.version += 1;
          item.document = body.document;
          item.updatedAt = new Date().toISOString();
          sendJson(200, { version: item.version, updatedAt: item.updatedAt });
        });
        return;
      }
      if (req.method === 'PATCH') {
        if (req.headers['x-ldm-request'] !== '1') {
          sendJson(403, { error: { code: 'CSRF_REJECTED', message: '缺少 CSRF 头' } });
          return;
        }
        readBody().then((body) => {
          state.patchCalls.push({ mapId, body });
          const item = state.maps.get(mapId);
          if (!item) { sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在' } }); return; }
          item.title = body.title;
          item.updatedAt = new Date().toISOString();
          sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
        });
        return;
      }
    }

    res.writeHead(404);
    res.end('not found');
  });

  return new Promise((ok) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      ok({ server, baseUrl: `http://127.0.0.1:${addr.port}`, state, resetMaps });
    });
  });
}

const browsers = [
  ['chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
];

const mock = await startMockServer();
const summary = [];

try {
  for (const [name, executablePath] of browsers) {
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const makePage = async (viewport = { width: 1440, height: 900 }) => {
        const ctx = await browser.newContext({ viewport, serviceWorkers: 'allow' });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        return { ctx, page, errors };
      };

      // 1. 未登录跳转登录页并带安全 next
      {
        mock.resetMaps();
        mock.state.authenticated = false;
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash.startsWith('#/login?next='));
        const nextVal = new URL(page.url().replace('/cloud/#', '/cloud')).searchParams.get('next');
        assert.equal(nextVal, '/app.html?cloud=m1');
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 2. 正常读写、标题显示“云端”、不连本地桥、safeNextPath 校验、截图
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage({ width: 1440, height: 900 });
        await page.evaluate(() => { sessionStorage.setItem('live-dot-map-project', 'C:/fake'); }).catch(() => {});
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');

        const info = await page.evaluate(() => {
          const check = (x) => window.LiveDotCloud.safeNextPath(x);
          return {
            folderLabel: document.querySelector('#proj-folder-name')?.textContent,
            mapTitle: document.querySelector('#proj-name')?.textContent,
            bridgeActive: Boolean(window.LiveDotBridge?.active),
            guideOpen: document.querySelector('#first-map-guide')?.classList.contains('on'),
            badgeHidden: !document.querySelector('[data-dotmap-sync]'),
            nextValid1: check('/app.html?cloud=abc'),
            nextValid2: check('/cloud/#/maps'),
            nextBad1: check('https://evil.com/app.html'),
            nextBad2: check('//evil.com/app.html'),
            nextBad3: check('javascript:alert(1)'),
            nextBad4: check('/other/page'),
            nextBad5: check('/app.html\\@evil.com'),
          };
        });
        assert.equal(info.folderLabel, '云端');
        assert.equal(info.mapTitle, '产品探索地图');
        assert.equal(info.bridgeActive, false);
        assert.equal(info.guideOpen, false);
        assert.equal(info.badgeHidden, true);
        assert.equal(info.nextValid1, '/app.html?cloud=abc');
        assert.equal(info.nextValid2, '/cloud/#/maps');
        for (const k of ['nextBad1', 'nextBad2', 'nextBad3', 'nextBad4', 'nextBad5']) {
          assert.equal(info[k], '/cloud/#/maps', `${name}: ${k} should be rejected`);
        }

        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-saved.png') });
        }

        // 编辑并等待自动保存
        await page.evaluate(() => {
          pushHistory();
          addNodeAt(130, 140);
          render();
        });
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        assert.equal(mock.state.putCalls.length, 1);
        assert.equal(mock.state.putCalls[0].headers['x-ldm-request'], '1');
        assert.equal(mock.state.putCalls[0].body.baseVersion, 1);
        assert.equal(mock.state.putCalls[0].body.document.nodes.length, 3);

        // 重命名触发 PATCH
        await page.evaluate(async () => { await window.LiveDotCloud.rename('新云端标题'); });
        assert.equal(mock.state.patchCalls.length, 1);
        assert.equal(mock.state.patchCalls[0].body.title, '新云端标题');

        // 手机 390×844 截图
        if (name === 'chrome') {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'mobile-390x844-saved.png') });
        }
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 3. 保存中继续编辑：单飞 + 返回后用新版本号再存
      {
        mock.resetMaps();
        let activePuts = 0;
        let maxConcurrentPuts = 0;
        let releaseFirst;
        mock.state.putHandler = async ({ body, sendJson, state }) => {
          activePuts += 1;
          maxConcurrentPuts = Math.max(maxConcurrentPuts, activePuts);
          const item = state.maps.get('m1');
          if (state.putCalls.length === 1) {
            await new Promise((r) => { releaseFirst = r; });
          }
          if (body.baseVersion !== item.version) {
            activePuts -= 1;
            sendJson(409, { error: { code: 'VERSION_CONFLICT', message: '版本冲突' }, currentVersion: item.version });
            return;
          }
          item.version += 1;
          item.document = body.document;
          activePuts -= 1;
          sendJson(200, { version: item.version, updatedAt: new Date().toISOString() });
        };

        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);

        await page.evaluate(() => {
          pushHistory(); addNodeAt(100, 120); render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => window.LiveDotCloud.status === 'saving');

        // 第一次 PUT 仍在飞，继续做第二次编辑并触发保存
        await page.evaluate(() => {
          pushHistory(); addNodeAt(200, 220); render();
        });
        await page.waitForTimeout(100);
        assert.equal(mock.state.putCalls.length, 1, '保存中不得并发第二个 PUT');
        releaseFirst();

        await page.waitForFunction(() => window.LiveDotCloud.version === 3 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        assert.equal(maxConcurrentPuts, 1);
        assert.equal(mock.state.putCalls.length, 2);
        assert.equal(mock.state.putCalls[0].body.baseVersion, 1);
        assert.equal(mock.state.putCalls[1].body.baseVersion, 2);
        assert.equal(mock.state.putCalls[1].body.document.nodes.length, 4);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 4. 断网后恢复：暂存本机 + 未保存提示 + online 后自动重试并清暂存
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);

        await ctx.setOffline(true);
        await page.evaluate(() => {
          pushHistory(); addNodeAt(80, 180); render();
        });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '未保存' && document.querySelector('#cloud-bar')?.dataset.state === 'offline', null, { timeout: 6000 });
        const draftExists = await page.evaluate(() => Boolean(localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1'))));
        assert.equal(draftExists, true);

        await ctx.setOffline(false);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        const draftCleared = await page.evaluate(() => !localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.equal(draftCleared, true);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 5. 保存时 401：停自动保存 + 暂存本机 + 状态“需要重新登录”
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);
        mock.state.authenticated = false;
        await page.evaluate(() => {
          pushHistory(); addNodeAt(50, 50); render();
        });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '需要重新登录' && document.querySelector('#cloud-bar')?.dataset.state === 'auth', null, { timeout: 6000 });
        const draftAfter401 = await page.evaluate(() => Boolean(localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1'))));
        assert.equal(draftAfter401, true);
        // 再次编辑不再发 PUT
        await page.evaluate(() => { pushHistory(); addNodeAt(90, 90); render(); });
        await page.waitForTimeout(1000);
        assert.equal(mock.state.putCalls.length, 1);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 6. 409 冲突的两个选择：载入云端最新版（含确认） & 另存为新云端地图
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);

        // 模拟别处已更新云端版本为 2
        const remote = mock.state.maps.get('m1');
        remote.version = 2;
        remote.document = makeSampleDoc('产品探索地图', [{ id: 'n99', num: '99', name: '云端远端节点', type: '目标', kind: 'goal', route: 'r1', x: 500, y: 0, createdAt: remote.updatedAt, updatedAt: remote.updatedAt, updatedBy: 'human', updatedRevision: 2 }]);

        await page.evaluate(() => { pushHistory(); addNodeAt(100, 150); render(); });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '有冲突' && document.querySelector('#cloud-bar')?.dataset.state === 'conflict', null, { timeout: 6000 });

        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-conflict.png') });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'mobile-390x844-conflict.png') });
          await page.setViewportSize({ width: 1440, height: 900 });
        }

        // 冲突时继续编辑不得再发 PUT
        await page.evaluate(() => { pushHistory(); addNodeAt(120, 160); render(); });
        await page.waitForTimeout(1000);
        assert.equal(mock.state.putCalls.length, 1);

        // 选择 1：点“载入云端最新版” -> 弹出警告说明会丢弃当前改动 -> 取消保留现场 -> 再确认载入
        await page.locator('#cloud-bar button', { hasText: '载入云端最新版' }).click();
        await page.waitForSelector('.ld-dialog');
        const dialogText = await page.locator('.ld-dialog').innerText();
        assert.match(dialogText, /丢弃/);
        await page.locator('.ld-dialog button', { hasText: '取消' }).click();
        assert.equal(await page.evaluate(() => S.nodes.length), 4);

        await page.locator('#cloud-bar button', { hasText: '载入云端最新版' }).click();
        await page.locator('.ld-dialog button', { hasText: '丢弃改动并载入最新版' }).click();
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存');
        const hasRemote = await page.evaluate(() => S.nodes.some((n) => n.id === 'n99'));
        assert.equal(hasRemote, true);

        // 再次制造冲突 -> 选择 2：另存为新云端地图
        remote.version = 3;
        await page.evaluate(() => { pushHistory(); addNodeAt(180, 180); render(); });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '有冲突', null, { timeout: 6000 });
        await page.locator('#cloud-bar button', { hasText: '另存为新云端地图' }).click();
        await page.waitForURL((u) => u.pathname === '/app.html' && (u.searchParams.get('cloud') || '').startsWith('m-new-'));
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');
        assert.equal(mock.state.postCalls.length, 1);
        assert.equal(mock.state.postCalls[0].headers['x-ldm-request'], '1');
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 7. 404 地图不存在：显示说明 + 返回列表按钮
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=missing-id`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#cloud-state-overlay');
        const text = await page.locator('#cloud-state-overlay').innerText();
        assert.match(text, /地图不存在/);
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-404.png') });
        }
        await page.locator('#cloud-state-overlay button', { hasText: '返回云端地图列表' }).click();
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash === '#/maps');
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 8. 暂存恢复：同基准版本提示恢复/丢弃，不自动覆盖；基准版本落后按冲突处理
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);

        // 预设同基准版本（1）但内容不同的暂存
        await page.evaluate(() => {
          const doc = window.LiveDotApp.serialize();
          doc.nodes.push({ id: 'n-draft', num: '03', name: '暂存节点', type: '目标', kind: 'goal', route: 'r1', x: 80, y: 120, createdAt: doc.updatedAt, updatedAt: doc.updatedAt, updatedBy: 'human', updatedRevision: 1 });
          localStorage.setItem(window.LiveDotCloud.draftKeyFor('u1', 'm1'), JSON.stringify({
            userId: 'u1', mapId: 'm1', title: '产品探索地图', baseVersion: 1,
            cloudUpdatedAt: '2026-12-23T08:00:00.000Z', savedAt: new Date().toISOString(), document: doc,
          }));
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#cloud-state-overlay');
        assert.equal(await page.evaluate(() => S.nodes.some((n) => n.id === 'n-draft')), false, '重开不得自动覆盖');
        await page.locator('#cloud-state-overlay button', { hasText: '恢复暂存改动' }).click();
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && S.nodes.some((n) => n.id === 'n-draft'), null, { timeout: 6000 });

        // 预设基准版本落后（1 < 云端 2）的暂存 -> 按冲突处理
        await page.evaluate(() => {
          const doc = window.LiveDotApp.serialize();
          doc.nodes.push({ id: 'n-old-draft', num: '04', name: '旧基准暂存', type: '目标', kind: 'goal', route: 'r1', x: 180, y: 120, createdAt: doc.updatedAt, updatedAt: doc.updatedAt, updatedBy: 'human', updatedRevision: 1 });
          localStorage.setItem(window.LiveDotCloud.draftKeyFor('u1', 'm1'), JSON.stringify({
            userId: 'u1', mapId: 'm1', title: '产品探索地图', baseVersion: 1,
            cloudUpdatedAt: '2026-12-23T08:00:00.000Z', savedAt: new Date().toISOString(), document: doc,
          }));
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '有冲突' && document.querySelector('#cloud-bar')?.dataset.state === 'conflict');
        assert.equal(await page.evaluate(() => S.nodes.some((n) => n.id === 'n-old-draft')), true);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 9. XSS 安全：标题和错误信息均纯文本显示
      {
        mock.resetMaps();
        const xssItem = mock.state.maps.get('m1');
        xssItem.title = '<img src=x onerror="window.__xss=1">恶意标题';
        xssItem.document.name = xssItem.title;
        mock.state.putHandler = ({ sendJson }) => {
          sendJson(400, { error: { code: 'INVALID_DOCUMENT', message: '<img src=x onerror="window.__xss=2">错误提示' } });
        };
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active);
        await page.evaluate(() => { pushHistory(); addNodeAt(10, 10); render(); });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'error', null, { timeout: 6000 });
        const xssCheck = await page.evaluate(() => ({
          executed: Boolean(window.__xss),
          titleText: document.querySelector('#proj-name')?.textContent,
          barText: document.querySelector('#cloud-bar .msg')?.textContent,
          barHasImg: Boolean(document.querySelector('#cloud-bar img')),
        }));
        assert.equal(xssCheck.executed, false);
        assert.equal(xssCheck.titleText, '<img src=x onerror="window.__xss=1">恶意标题');
        assert.equal(xssCheck.barText, '<img src=x onerror="window.__xss=2">错误提示');
        assert.equal(xssCheck.barHasImg, false);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 10. 首次引导“登录 / 云端地图”入口（既有单机模式提示弹窗可能先弹出，关闭后验证引导入口）
      {
        mock.resetMaps();
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#first-map-guide.on');
        const standaloneClose = page.locator('.ld-dialog button', { hasText: '知道了' });
        if (await standaloneClose.isVisible().catch(() => false)) {
          await standaloneClose.click();
        }
        const href = await page.locator('#first-guide-cloud a').getAttribute('href');
        assert.equal(href, '/cloud/#/maps');
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-guide.png') });
        }
        await page.locator('#first-guide-cloud a').click();
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash === '#/maps');
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      // 11. 老 sw.js 用户升级到新 sw.js 后，/api/* 不再来自缓存
      // （127.0.0.1 上页面默认跳过 SW 注册，此处显式注册以模拟线上老用户）
      {
        mock.resetMaps();
        mock.state.swServeLegacy = true;
        const { ctx, page, errors } = await makePage();
        await page.goto(`${mock.baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.evaluate(async () => {
          await navigator.serviceWorker.register('/sw.js');
          await navigator.serviceWorker.ready;
        });
        await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 8000 });
        const fromLegacy = await page.evaluate(() => fetch('/api/maps/sw-test').then((r) => r.json()));
        assert.equal(fromLegacy.source, 'cache', '老 SW 确实缓存了 /api/*');

        mock.state.swServeLegacy = false;
        // 注意：不要用 page.waitForFunction(async () => ...)，当前 Playwright 版本会直接按 Promise 为真值立即放行。
        await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          if (!reg) throw new Error('missing SW registration');
          await reg.update();
          const target = reg.installing || reg.waiting;
          if (target && target.state !== 'installed' && target.state !== 'activated') {
            await new Promise((resolve, reject) => {
              const timer = setTimeout(() => reject(new Error('waiting for new SW install timed out')), 8000);
              const onState = () => {
                if (target.state === 'installed' || target.state === 'activated') {
                  clearTimeout(timer);
                  target.removeEventListener('statechange', onState);
                  resolve();
                } else if (target.state === 'redundant') {
                  clearTimeout(timer);
                  target.removeEventListener('statechange', onState);
                  reject(new Error('new SW became redundant'));
                }
              };
              target.addEventListener('statechange', onState);
              onState();
            });
          }
          const keys = await caches.keys();
          if (!keys.includes('live-dot-map-v12')) {
            throw new Error(`expected live-dot-map-v12 in caches, got: ${keys.join(',')}`);
          }
        });
        // 旧页面未关闭时刷新不应卡死
        await page.reload({ waitUntil: 'domcontentloaded' });
        // 模拟老用户关闭旧标签页后重新打开，等待中的 v9 激活并清理旧缓存 v8
        await page.close();
        const page2 = await ctx.newPage();
        page2.on('pageerror', (e) => errors.push(e.message));
        await page2.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page2.evaluate(async () => {
          await navigator.serviceWorker.ready;
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            const keys = await caches.keys();
            if (navigator.serviceWorker.controller && keys.includes('live-dot-map-v12') && !keys.includes('live-dot-map-v8')) {
              return;
            }
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error(`new SW did not activate in time, caches=${(await caches.keys()).join(',')}`);
        });
        await page2.reload({ waitUntil: 'domcontentloaded' });
        const fromNew = await page2.evaluate(() => fetch('/api/maps/sw-test').then((r) => r.json()));
        assert.equal(fromNew.source, 'network', '升级后 /api/* 必须直接走网络');
        // 确认 /cloud/ 仍不走 SW 缓存
        const cloudRes = await page2.evaluate(() => fetch('/cloud/').then((r) => r.text()));
        assert.match(cloudRes, /MOCK_CLOUD_PAGE/);
        // 断网时仍能打开已缓存的 /app.html
        await ctx.setOffline(true);
        await page2.goto(`${mock.baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        const offlineReady = await page2.evaluate(() => Boolean(document.querySelector('#project-pill')));
        assert.equal(offlineReady, true, '断网时应能打开已缓存的页面');
        await ctx.setOffline(false);
        assert.deepEqual(errors, []);
        await ctx.close();
      }

      summary.push({ browser: name, ok: true, scenarios: 11 });
    } finally {
      await browser.close();
    }
  }
} finally {
  mock.server.close();
}

console.log(JSON.stringify(summary, null, 2));
