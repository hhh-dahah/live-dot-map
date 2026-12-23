import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const shotDir = process.env.BROWSER_SCREENSHOTS || resolve(root, '..', '程序实训分支', '截图', 'U1b');
const shouldSaveShots = process.env.U1B_SHOTS === '1';
if (shouldSaveShots) {
  await mkdir(shotDir, { recursive: true });
}

const appHtml = await readFile(resolve(root, 'app.html'));
const swJs = await readFile(resolve(root, 'sw.js'));
const manifest = await readFile(resolve(root, 'manifest.webmanifest'));
const icon192 = await readFile(resolve(root, 'icons/icon-192.png'));
const icon512 = await readFile(resolve(root, 'icons/icon-512.png'));

function makeSampleDoc(name = '云端返修测试图', extraNodes = []) {
  const now = '2026-12-23T09:00:00.000Z';
  return {
    version: 2,
    mapId: 'map-u1b',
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
      { id: 'n1', num: '01', name: '起点', type: '目标', kind: 'goal', route: 'r1', x: 0, y: 0, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
      { id: 'n2', num: '02', name: '终点', type: '结果', kind: 'result', route: 'r1', x: 260, y: 0, createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
      ...extraNodes,
    ],
    edges: [
      { id: 'e1', from: 'n1', to: 'n2', name: '推进', status: 'success', route: 'r1', createdAt: now, updatedAt: now, updatedBy: 'human', updatedRevision: 1 },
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
    getMapCalls: [],
    putHandler: null,
    getMapHandler: null,
    postHandler: null,
    patchHandler: null,
    activePuts: 0,
    maxConcurrentPuts: 0,
    activePatches: 0,
    maxConcurrentPatches: 0,
    nextCreatedId: 200,
  };

  const reset = () => {
    state.maps.clear();
    state.maps.set('m1', {
      id: 'm1',
      title: '返修测试地图',
      version: 1,
      document: makeSampleDoc('返修测试地图'),
      createdAt: '2026-12-23T09:00:00.000Z',
      updatedAt: '2026-12-23T09:00:00.000Z',
    });
    state.putCalls.length = 0;
    state.postCalls.length = 0;
    state.patchCalls.length = 0;
    state.getMapCalls.length = 0;
    state.putHandler = null;
    state.getMapHandler = null;
    state.postHandler = null;
    state.patchHandler = null;
    state.authenticated = true;
    state.activePuts = 0;
    state.maxConcurrentPuts = 0;
    state.activePatches = 0;
    state.maxConcurrentPatches = 0;
  };
  reset();

  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const sendJson = (status, body, extraHeaders = {}) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders,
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
      res.end(swJs);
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
    if (url.pathname === '/api/auth/me') {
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
      readBody().then(async (body) => {
        state.postCalls.push({ headers: req.headers, body, at: Date.now() });
        if (state.postHandler) {
          await state.postHandler({ body, sendJson, res, req, state });
          return;
        }
        if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '请重新登录' } }); return; }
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
        state.getMapCalls.push({ mapId, at: Date.now() });
        if (state.getMapHandler) {
          void state.getMapHandler({ mapId, sendJson, res, req, state });
          return;
        }
        if (!state.authenticated) { sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '未登录' } }); return; }
        const item = state.maps.get(mapId);
        if (!item) { sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在或无权访问' } }); return; }
        sendJson(200, item);
        return;
      }
      if (req.method === 'PUT') {
        readBody().then(async (body) => {
          state.activePuts += 1;
          state.maxConcurrentPuts = Math.max(state.maxConcurrentPuts, state.activePuts);
          state.putCalls.push({ mapId, headers: req.headers, body, at: Date.now() });
          try {
            if (state.putHandler) {
              await state.putHandler({ mapId, body, sendJson, res, req, state });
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
          } finally {
            state.activePuts -= 1;
          }
        });
        return;
      }
      if (req.method === 'PATCH') {
        readBody().then(async (body) => {
          state.activePatches += 1;
          state.maxConcurrentPatches = Math.max(state.maxConcurrentPatches, state.activePatches);
          state.patchCalls.push({ mapId, body, at: Date.now() });
          try {
            if (state.patchHandler) {
              await state.patchHandler({ mapId, body, sendJson, res, req, state });
              return;
            }
            const item = state.maps.get(mapId);
            if (!item) { sendJson(404, { error: { code: 'NOT_FOUND', message: '地图不存在' } }); return; }
            item.title = body.title;
            item.updatedAt = new Date().toISOString();
            sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
          } finally {
            state.activePatches -= 1;
          }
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
      ok({ server, baseUrl: `http://127.0.0.1:${addr.port}`, state, reset });
    });
  });
}

async function openCloudMap(browser, baseUrl, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');
  return { ctx, page, errors };
}

const browsers = [
  ['chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
];
const selectedBrowsers = process.env.ONLY_CHROME === '1' ? browsers.slice(0, 1) : browsers;

const scenarios = [
  {
    name: '1a-切后台keepalive保存与普通保存单飞',
    async run({ browser, mock }) {
      mock.reset();
      let releaseFirst;
      const firstArrived = new Promise((r) => {
        mock.state.putHandler = async ({ body, sendJson, state }) => {
          const item = state.maps.get('m1');
          if (state.putCalls.length === 1) {
            r();
            await new Promise((res) => { releaseFirst = res; });
          }
          if (body.baseVersion !== item.version) {
            sendJson(409, { error: { code: 'VERSION_CONFLICT', message: '版本冲突' }, currentVersion: item.version });
            return;
          }
          item.version += 1;
          item.document = body.document;
          sendJson(200, { version: item.version, updatedAt: new Date().toISOString() });
        };
      });

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          pushHistory(); addNodeAt(100, 100); render();
          // 模拟切后台触发 keepalive 保存
          Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await firstArrived;

        // 切回前台并继续编辑，同时尝试立即保存
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
          pushHistory(); addNodeAt(220, 140); render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForTimeout(150);

        assert.equal(mock.state.putCalls.length, 1, '切后台 keepalive 请求未返回前不得并发第二个 PUT');
        assert.equal(mock.state.maxConcurrentPuts, 1, '任何时刻并发 PUT 数必须为 1');

        releaseFirst();
        await page.waitForFunction(() => window.LiveDotCloud.version === 3 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });

        assert.equal(mock.state.maxConcurrentPuts, 1);
        assert.equal(mock.state.putCalls.length, 2);
        assert.equal(mock.state.putCalls[0].body.baseVersion, 1);
        assert.equal(mock.state.putCalls[1].body.baseVersion, 2);
        assert.equal(mock.state.maps.get('m1').document.nodes.length, 4);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '1b-超过keepalive上限写本机暂存且回前台自动重试',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          // 构造超过 60KB 的合法文档内容（大量节点，绕开单字段长度限制）
          pushHistory();
          for (let i = 0; i < 260; i++) {
            addNodeAt(120 + (i % 20) * 140, 120 + Math.floor(i / 20) * 90);
            S.nodes[S.nodes.length - 1].name = `超大测试节点_${i}_` + '填充内容'.repeat(20);
          }
          render();
          Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });

        await page.waitForTimeout(1000);
        assert.equal(mock.state.putCalls.length, 0, '超过 keepalive 上限且停留在后台时不应发 PUT');
        const draftLen = await page.evaluate(() => (localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')) || '').length);
        assert.ok(draftLen > 60 * 1024, `超过上限时应可靠写入本机暂存，实际长度 ${draftLen}`);

        // 切回前台后应自动重试保存
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        assert.equal(mock.state.putCalls.length, 1);
        assert.equal(mock.state.maps.get('m1').document.nodes.length, 262);
        const draftAfter = await page.evaluate(() => localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.equal(draftAfter, null, '回前台保存成功后应清除暂存');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '2a-保存成功但响应丢失后重试不误判冲突',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.putHandler = async ({ body, sendJson, state }) => {
        const item = state.maps.get('m1');
        if (state.putCalls.length === 1) {
          // 服务端实际已提交成 v2，但网关超时返回 502（客户端未收到成功响应）
          item.version += 1;
          item.document = body.document;
          item.updatedAt = new Date().toISOString();
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '网关超时' } });
          return;
        }
        if (body.baseVersion !== item.version) {
          sendJson(409, { error: { code: 'VERSION_CONFLICT', message: '版本已更新' }, currentVersion: item.version });
          return;
        }
        item.version += 1;
        item.document = body.document;
        item.updatedAt = new Date().toISOString();
        sendJson(200, { version: item.version, updatedAt: item.updatedAt });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        // 第一次编辑 A：服务端已保存成 v2，但返回 502 丢响应
        await page.evaluate(() => {
          pushHistory(); addNodeAt(100, 100); S.nodes[S.nodes.length - 1].name = '节点A'; render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'error', null, { timeout: 4000 });
        assert.equal(mock.state.maps.get('m1').version, 2);

        // 用户继续编辑 B，再触发保存（带 baseVersion: 1） -> 409 -> 读取云端发现是自己刚发的 A -> 采用 v2 并继续保存 B 成 v3
        await page.evaluate(() => {
          pushHistory(); addNodeAt(240, 100); S.nodes[S.nodes.length - 1].name = '节点B'; render();
          void window.LiveDotCloud.flushSaveNow();
        });

        await page.waitForFunction(() => window.LiveDotCloud.version === 3 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        assert.equal(mock.state.maps.get('m1').document.nodes.length, 4);
        assert.equal(mock.state.maps.get('m1').document.nodes.some((n) => n.name === '节点B'), true);
        assert.ok(mock.state.getMapCalls.length >= 2, '收到 409 后应先读取云端最新内容');
        assert.equal(mock.state.putCalls.length, 3);
        assert.equal(mock.state.putCalls[2].body.baseVersion, 2);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '2c-云端内容与本地及未确认内容都不同时仍判定真冲突',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        const item = mock.state.maps.get('m1');
        item.version = 2;
        item.document = makeSampleDoc('返修测试地图', [
          { id: 'n-real-remote', num: '77', name: '别处真正修改', type: '目标', kind: 'goal', route: 'r1', x: 520, y: 0, createdAt: item.updatedAt, updatedAt: item.updatedAt, updatedBy: 'human', updatedRevision: 2 },
        ]);
        await page.evaluate(() => {
          pushHistory(); addNodeAt(120, 120); S.nodes[S.nodes.length - 1].name = '本地修改'; render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'conflict', null, { timeout: 5000 });
        assert.ok(mock.state.getMapCalls.length >= 2, '409 后应先读取云端');
        assert.equal(mock.state.putCalls.length, 1, '真冲突不得覆盖云端');
        assert.equal(mock.state.maps.get('m1').document.nodes.some((n) => n.id === 'n-real-remote'), true);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '2b-409读取云端失败时不丢本地也不覆盖云端',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        // 加载 v1 之后，模拟云端已经被别处改成了 v2
        const item = mock.state.maps.get('m1');
        item.version = 2;
        item.document = makeSampleDoc('返修测试地图', [
          { id: 'n-remote', num: '99', name: '云端远端', type: '目标', kind: 'goal', route: 'r1', x: 500, y: 0, createdAt: item.updatedAt, updatedAt: item.updatedAt, updatedBy: 'human', updatedRevision: 2 },
        ]);
        mock.state.getMapHandler = ({ sendJson, state }) => {
          if (state.getMapCalls.length >= 2) {
            sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '后端不可用' } });
            return;
          }
          sendJson(200, state.maps.get('m1'));
        };

        await page.evaluate(() => {
          pushHistory(); addNodeAt(120, 120); S.nodes[S.nodes.length - 1].name = '本地新节点'; render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar') && ['error', 'offline', 'conflict'].includes(document.querySelector('#cloud-bar').dataset.state), null, { timeout: 4000 });
        assert.ok(mock.state.getMapCalls.length >= 2, `409 后应尝试读取云端，实际 GET ${mock.state.getMapCalls.length} 次`);
        assert.notEqual(await page.evaluate(() => window.LiveDotCloud.status), 'conflict', '读取失败不应武断判定冲突');
        assert.equal(mock.state.maps.get('m1').document.nodes.some((n) => n.id === 'n-remote'), true, '不得覆盖云端');
        const draftRaw = await page.evaluate(() => localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.ok(draftRaw && draftRaw.includes('本地新节点'), '不得丢失本地暂存');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '3-冲突后另存为新地图不弹离开提示且不残留旧暂存，失败保留冲突',
    async run({ browser, mock }) {
      mock.reset();
      // 先让 POST 失败一次，验证仍保持冲突和暂存
      mock.state.postHandler = ({ sendJson }) => {
        sendJson(500, { error: { code: 'INTERNAL_ERROR', message: '创建副本失败' } });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        // 加载 v1 后再让云端变成 v2，制造真实冲突
        const item = mock.state.maps.get('m1');
        item.version = 2;
        item.document = makeSampleDoc('返修测试地图', [
          { id: 'n-other', num: '88', name: '别处改动', type: '目标', kind: 'goal', route: 'r1', x: 400, y: 0, createdAt: item.updatedAt, updatedAt: item.updatedAt, updatedBy: 'human', updatedRevision: 2 },
        ]);

        let dialogCount = 0;
        page.on('dialog', async (d) => {
          dialogCount += 1;
          await d.accept();
        });

        await page.evaluate(() => {
          pushHistory(); addNodeAt(100, 120); S.nodes[S.nodes.length - 1].name = '冲突本地节点'; render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'conflict', null, { timeout: 6000 });

        // 第一次另存失败
        await page.locator('#cloud-bar button', { hasText: '另存为新云端地图' }).click();
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => window.LiveDotCloud.status), 'conflict', '另存失败应保持冲突状态');
        const draftWhileFailed = await page.evaluate(() => localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.ok(draftWhileFailed && draftWhileFailed.includes('冲突本地节点'), '另存失败应保留本机暂存');

        // 恢复 POST 成功，另存并跳转
        mock.state.postHandler = null;
        await page.locator('#cloud-bar button', { hasText: '另存为新云端地图' }).click();
        await page.waitForURL((u) => u.pathname === '/app.html' && (u.searchParams.get('cloud') || '').startsWith('m-new-'), { timeout: 6000 });
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');

        assert.equal(dialogCount, 0, '另存成功后跳转不应弹离开确认对话框');
        const oldDraft = await page.evaluate(() => localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.equal(oldDraft, null, '另存成功后旧地图不应残留本机暂存');
        assert.equal(mock.state.postCalls.length, 2);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '4-暂存写入失败时如实提示并提供导出',
    async run({ browser, mock, browserName }) {
      mock.reset();
      mock.state.putHandler = ({ sendJson }) => {
        sendJson(500, { error: { code: 'INTERNAL_ERROR', message: '服务器异常，改动已暂存在本机。' } });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          const origSet = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (String(k).startsWith('ldm-cloud-draft:v1:')) {
              throw new DOMException('Quota exceeded', 'QuotaExceededError');
            }
            return origSet.call(this, k, v);
          };
          pushHistory(); addNodeAt(120, 120); render();
          void window.LiveDotCloud.flushSaveNow();
        });

        await page.waitForFunction(() => document.querySelector('#cloud-bar') && document.querySelector('#cloud-bar .msg')?.textContent.includes('没能暂存'), null, { timeout: 5000 });
        const barInfo = await page.evaluate(() => ({
          text: document.querySelector('#cloud-bar .msg')?.textContent || '',
          buttons: Array.from(document.querySelectorAll('#cloud-bar button')).map((b) => b.textContent),
        }));
        assert.match(barInfo.text, /没能暂存，请不要关闭页面/);
        assert.doesNotMatch(barInfo.text, /已暂存在本机/);
        assert.ok(barInfo.buttons.some((t) => t.includes('导出')), `应提供导出按钮，实际按钮: ${barInfo.buttons.join(', ')}`);

        if (shouldSaveShots && browserName === 'chrome') {
          await page.locator('#panel button[aria-label="关闭"], #panel header button').last().click().catch(() => {});
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-draft-failed.png') });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'mobile-390x844-draft-failed.png') });
          await page.setViewportSize({ width: 1440, height: 900 });
        }

        // 点击导出按钮能真实触发下载
        const dlPromise = page.waitForEvent('download', { timeout: 4000 });
        await page.locator('#cloud-bar button', { hasText: '导出' }).click();
        const dl = await dlPromise;
        assert.equal(dl.suggestedFilename(), 'map.json');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '5a-5xx逐步退避自动重试且400-403-404-413不自动重试',
    async run({ browser, mock, browserName }) {
      mock.reset();
      mock.state.putHandler = ({ body, sendJson, state }) => {
        const item = state.maps.get('m1');
        if (state.putCalls.length <= 2) {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '后端休眠中' } });
          return;
        }
        item.version += 1;
        item.document = body.document;
        sendJson(200, { version: item.version, updatedAt: new Date().toISOString() });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          pushHistory(); addNodeAt(120, 120); render();
          void window.LiveDotCloud.flushSaveNow();
        });

        await page.waitForFunction(() => document.querySelector('#cloud-bar .retry-hint')?.textContent.includes('自动重试'), null, { timeout: 4000 });
        if (shouldSaveShots && browserName === 'chrome') {
          await page.locator('#panel button[aria-label="关闭"], #panel header button').last().click().catch(() => {});
          await page.setViewportSize({ width: 1440, height: 900 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'desktop-1440x900-retrying.png') });
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'mobile-390x844-retrying.png') });
          await page.setViewportSize({ width: 1440, height: 900 });
        }

        // 等待自动重试直到成功（第 3 次成功，前两次 502）
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 10000 });
        assert.equal(mock.state.putCalls.length, 3);
        const gap1 = mock.state.putCalls[1].at - mock.state.putCalls[0].at;
        const gap2 = mock.state.putCalls[2].at - mock.state.putCalls[1].at;
        assert.ok(gap2 > gap1, `退避间隔应逐步加长，实际 gap1=${gap1}ms gap2=${gap2}ms`);
        assert.equal(mock.state.maps.get('m1').document.nodes.length, 3);

        // 验证 403 / 400 / 404 / 413 不自动重试
        for (const status of [400, 403, 404, 413]) {
          mock.state.putCalls.length = 0;
          mock.state.putHandler = ({ sendJson }) => {
            sendJson(status, { error: { code: 'ERR', message: `拒绝 ${status}` } });
          };
          await page.evaluate(() => {
            pushHistory(); addNodeAt(130 + Math.random() * 50, 140); render();
            void window.LiveDotCloud.flushSaveNow();
          });
          await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'error', null, { timeout: 4000 });
          await page.waitForTimeout(1800);
          assert.equal(mock.state.putCalls.length, 1, `HTTP ${status} 不得自动重试，实际请求 ${mock.state.putCalls.length} 次`);
          // 恢复正常保存以便下一轮状态码从干净的 saved 状态开始
          mock.state.putHandler = null;
          await page.locator('#cloud-bar button', { hasText: '重试' }).click();
          await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 4000 });
        }
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '5b-429按Retry-After等待重试',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.putHandler = ({ body, sendJson, state }) => {
        const item = state.maps.get('m1');
        if (state.putCalls.length === 1) {
          sendJson(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: '请求太快' } }, { 'Retry-After': '2' });
          return;
        }
        item.version += 1;
        item.document = body.document;
        sendJson(200, { version: item.version, updatedAt: new Date().toISOString() });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          pushHistory(); addNodeAt(150, 150); render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 6000 });
        assert.equal(mock.state.putCalls.length, 2);
        const gap = mock.state.putCalls[1].at - mock.state.putCalls[0].at;
        assert.ok(gap >= 1700, `429 应按 Retry-After: 2 等待约 2s，实际 ${gap}ms`);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '5c-首次读取慢响应显示正在连接并最终成功',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.getMapHandler = ({ sendJson, state }) => {
        setTimeout(() => {
          sendJson(200, state.maps.get('m1'));
        }, 2200);
      };

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(300);
        const labelEarly = await page.evaluate(() => document.querySelector('#sync-label')?.textContent || '');
        assert.match(labelEarly, /正在连接/);
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 8000 });
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '6a-改名进行中再次改名不丢失且最终以最后一次为准',
    async run({ browser, mock }) {
      mock.reset();
      let releaseFirst;
      const firstArrived = new Promise((r) => {
        mock.state.patchHandler = async ({ body, sendJson, state }) => {
          const item = state.maps.get('m1');
          if (state.patchCalls.length === 1) {
            r();
            await new Promise((res) => { releaseFirst = res; });
          }
          item.title = body.title;
          item.updatedAt = new Date().toISOString();
          sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
        };
      });

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          void window.LiveDotCloud.rename('第一次改名');
        });
        await firstArrived;
        await page.evaluate(() => {
          void window.LiveDotCloud.rename('第二次改名');
          void window.LiveDotCloud.rename('最终名称');
        });
        releaseFirst();
        await page.waitForFunction(() => window.LiveDotCloud.title === '最终名称' && document.querySelector('#proj-name')?.textContent === '最终名称', null, { timeout: 5000 });
        await page.waitForTimeout(200);
        assert.equal(mock.state.maps.get('m1').title, '最终名称');
        assert.equal(mock.state.patchCalls[mock.state.patchCalls.length - 1].body.title, '最终名称');
        assert.ok(mock.state.patchCalls.length >= 2, '第二次改名不得被丢弃');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '6b-重新登录暂存成功不弹离开确认，暂存失败留在页面并说明',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        let dialogCount = 0;
        page.on('dialog', async (d) => {
          dialogCount += 1;
          await d.accept();
        });

        mock.state.authenticated = false;
        await page.evaluate(() => {
          pushHistory(); addNodeAt(100, 100); S.nodes[S.nodes.length - 1].name = '待重新登录保存'; render();
          void window.LiveDotCloud.flushSaveNow();
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'auth', null, { timeout: 5000 });

        // 先模拟暂存失败再点“重新登录” -> 必须留在页面并说明
        await page.evaluate(() => {
          window.__origSetItem = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (String(k).startsWith('ldm-cloud-draft:v1:')) throw new DOMException('Quota exceeded', 'QuotaExceededError');
            return window.__origSetItem.call(this, k, v);
          };
        });
        await page.locator('#cloud-bar button', { hasText: '重新登录' }).click();
        await page.waitForTimeout(400);
        assert.match(page.url(), /\/app\.html\?cloud=m1/, '暂存失败时必须留在原页面');
        const failText = await page.evaluate(() => document.querySelector('#cloud-bar .msg')?.textContent || '');
        assert.match(failText, /没能暂存/);

        // 恢复暂存成功再点“重新登录” -> 直接跳转登录页，不弹离开确认，暂存在本机
        await page.evaluate(() => {
          Storage.prototype.setItem = window.__origSetItem;
        });
        await page.locator('#cloud-bar button', { hasText: '重新登录' }).click();
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash.startsWith('#/login?next='), { timeout: 5000 });
        assert.equal(dialogCount, 0, '暂存成功后点重新登录不应触发浏览器离开确认');
        const savedDraft = await page.evaluate(() => localStorage.getItem('ldm-cloud-draft:v1:u1:m1'));
        assert.ok(savedDraft && savedDraft.includes('待重新登录保存'), '跳转登录页前必须已写入暂存');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7a-断网改名保留标题并在恢复联网后自动重试且期间有离开提示',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await ctx.setOffline(true);
        await page.evaluate(async () => {
          await window.LiveDotCloud.rename('断网后的新标题');
        });
        assert.equal(mock.state.maps.get('m1').title, '返修测试地图', '断网期间服务端仍为旧标题');
        const leaveInfo = await page.evaluate(() => {
          const ev = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(ev);
          return {
            hasUnsaved: window.LiveDotCloud.hasUnsavedChanges(),
            prevented: ev.defaultPrevented,
          };
        });
        assert.equal(leaveInfo.hasUnsaved, true, '标题未同步完时 hasUnsavedChanges 必须为 true');
        assert.equal(leaveInfo.prevented, true, '标题未同步完时关闭页面必须有离开提示');

        await ctx.setOffline(false);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.waitForFunction(() => !window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 6000 });
        assert.equal(mock.state.patchCalls.length, 1, '恢复联网后应发送 PATCH');
        assert.equal(mock.state.patchCalls[0].body.title, '断网后的新标题');
        assert.equal(mock.state.maps.get('m1').title, '断网后的新标题');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7b-改名5xx退避重试、回前台重试与429按Retry-After等待',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.patchHandler = ({ body, sendJson, state }) => {
        const item = state.maps.get('m1');
        if (state.patchCalls.length <= 2) {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '后端休眠中' } });
          return;
        }
        item.title = body.title;
        item.updatedAt = new Date().toISOString();
        sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => { void window.LiveDotCloud.rename('退避重试标题'); });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '已保存' && !window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 9000 });
        assert.equal(mock.state.patchCalls.length, 3, '前两次 502 后应退避重试到第 3 次成功');
        const gap1 = mock.state.patchCalls[1].at - mock.state.patchCalls[0].at;
        const gap2 = mock.state.patchCalls[2].at - mock.state.patchCalls[1].at;
        assert.ok(gap2 > gap1, `改名退避间隔应逐步加长，实际 gap1=${gap1}ms gap2=${gap2}ms`);
        assert.equal(mock.state.maps.get('m1').title, '退避重试标题');

        // 429 按 Retry-After: 2 等待
        mock.state.patchCalls.length = 0;
        mock.state.patchHandler = ({ body, sendJson, state }) => {
          const item = state.maps.get('m1');
          if (state.patchCalls.length === 1) {
            sendJson(429, { error: { code: 'TOO_MANY_ATTEMPTS', message: '请求过于频繁' } }, { 'Retry-After': '2' });
            return;
          }
          item.title = body.title;
          item.updatedAt = new Date().toISOString();
          sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
        };
        await page.evaluate(() => { void window.LiveDotCloud.rename('限流后新标题'); });
        await page.waitForTimeout(300);
        // 冷却期内回到前台不应提前抢跑
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => !window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 6000 });
        assert.equal(mock.state.patchCalls.length, 2);
        const gap429 = mock.state.patchCalls[1].at - mock.state.patchCalls[0].at;
        assert.ok(gap429 >= 1700, `改名 429 应按 Retry-After: 2 等待约 2s，实际 ${gap429}ms`);
        assert.equal(mock.state.maps.get('m1').title, '限流后新标题');

        // 断网后回到前台（visibilitychange: visible）触发自动重试
        mock.state.patchCalls.length = 0;
        mock.state.patchHandler = null;
        await ctx.setOffline(true);
        await page.evaluate(async () => { await window.LiveDotCloud.rename('回前台重试标题'); });
        await ctx.setOffline(false);
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => !window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 6000 });
        assert.equal(mock.state.patchCalls.length, 1);
        assert.equal(mock.state.maps.get('m1').title, '回前台重试标题');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7c-改名400-403-404不重试且提示如实说明没有改成',
    async run({ browser, mock }) {
      mock.reset();
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        for (const status of [400, 403, 404]) {
          mock.state.patchCalls.length = 0;
          mock.state.patchHandler = ({ sendJson }) => {
            sendJson(status, { error: { code: 'ERR', message: `服务端拒绝 ${status}` } });
          };
          const prevTitle = mock.state.maps.get('m1').title;
          await page.evaluate(async (s) => {
            await window.LiveDotCloud.rename(`会被拒绝_${s}`);
          }, status);
          await page.waitForTimeout(1500);
          assert.equal(mock.state.patchCalls.length, 1, `改名 HTTP ${status} 不得自动重试，实际 ${mock.state.patchCalls.length} 次`);
          assert.equal(mock.state.maps.get('m1').title, prevTitle, `改名 HTTP ${status} 服务端标题应保持不变`);
          const toastText = await page.evaluate(() => document.querySelector('#toast')?.textContent || '');
          assert.match(toastText, /没有改成/, `HTTP ${status} 提示应如实说明没有改成，实际: ${toastText}`);
          assert.doesNotMatch(toastText, /自动重试/, `HTTP ${status} 提示不得声称会自动重试`);
          assert.equal(await page.evaluate(() => window.LiveDotCloud.title), prevTitle, `HTTP ${status} 后本地标题应回滚为未改前的标题`);
          assert.equal(await page.evaluate(() => window.LiveDotCloud.hasUnsavedChanges()), false, `HTTP ${status} 不重试后不应卡住离开提示`);
        }
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7d-改名401暂存并提示标题还没同步且重新登录不弹离开确认',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.patchHandler = ({ sendJson }) => {
        sendJson(401, { error: { code: 'UNAUTHENTICATED', message: '登录已过期，请重新登录。' } });
      };
      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        let dialogCount = 0;
        page.on('dialog', async (d) => {
          dialogCount += 1;
          await d.accept();
        });
        await page.evaluate(async () => {
          await window.LiveDotCloud.rename('未同步的新标题');
        });
        await page.waitForFunction(() => document.querySelector('#cloud-bar')?.dataset.state === 'auth', null, { timeout: 5000 });
        const barMsg = await page.evaluate(() => document.querySelector('#cloud-bar .msg')?.textContent || '');
        assert.match(barMsg, /标题/, `401 提示应提到标题，实际: ${barMsg}`);
        assert.match(barMsg, /还没同步|尚未同步/, `401 提示应说明标题还没同步，实际: ${barMsg}`);
        const draftRaw = await page.evaluate(() => localStorage.getItem(window.LiveDotCloud.draftKeyFor('u1', 'm1')));
        assert.ok(draftRaw && draftRaw.includes('未同步的新标题'), '401 时暂存应保留最新标题');
        const prevented = await page.evaluate(() => {
          const ev = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(ev);
          return ev.defaultPrevented;
        });
        assert.equal(prevented, true, '401 标题未同步时直接关页面应有离开提示');

        await page.locator('#cloud-bar button', { hasText: '重新登录' }).click();
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash.startsWith('#/login?next='), { timeout: 5000 });
        assert.equal(dialogCount, 0, '点重新登录不应弹离开确认');
        assert.equal(mock.state.patchCalls.length, 1, '401 不得自动重试 PATCH');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7e-重试期间再次改名以最后一次为准且单飞不影响正文保存',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.patchHandler = ({ body, sendJson, state }) => {
        const item = state.maps.get('m1');
        if (state.patchCalls.length === 1) {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '网关波动' } });
          return;
        }
        item.title = body.title;
        item.updatedAt = new Date().toISOString();
        sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: item.updatedAt });
      };

      const { ctx, page, errors } = await openCloudMap(browser, mock.baseUrl);
      try {
        await page.evaluate(() => {
          void window.LiveDotCloud.rename('第一次会失败');
        });
        await page.waitForFunction(() => window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 4000 });
        await page.waitForTimeout(100);
        // 重试等待期间同时改正文并多次改名
        await page.evaluate(() => {
          pushHistory(); addNodeAt(120, 120); S.nodes[S.nodes.length - 1].name = '正文新节点'; render();
          void window.LiveDotCloud.flushSaveNow();
          void window.LiveDotCloud.rename('中间标题');
          void window.LiveDotCloud.rename('最后一次标题');
        });

        await page.waitForFunction(() => window.LiveDotCloud.version === 2 && !window.LiveDotCloud.hasUnsavedChanges(), null, { timeout: 6000 });
        assert.equal(mock.state.putCalls.length, 1, '正文保存不应受改名重试影响');
        assert.equal(mock.state.maps.get('m1').document.nodes.length, 3);
        assert.equal(mock.state.maxConcurrentPatches, 1, '任何时刻并发 PATCH 数必须为 1');
        assert.equal(mock.state.patchCalls.at(-1).body.title, '最后一次标题');
        assert.equal(mock.state.maps.get('m1').title, '最后一次标题');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
  {
    name: '7f-改名重试次数用完如实提示且不无限重试，超时也会重试',
    async run({ browser, mock }) {
      mock.reset();
      mock.state.patchHandler = ({ body, sendJson, state }) => {
        if (state.patchCalls.length <= 7) {
          sendJson(502, { error: { code: 'BACKEND_UNAVAILABLE', message: '持续故障' } });
          return;
        }
        const item = state.maps.get('m1');
        item.title = body.title;
        sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: new Date().toISOString() });
      };

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await page.clock.install();
        await page.goto(`${mock.baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');

        await page.evaluate(() => { void window.LiveDotCloud.rename('会耗尽的标题'); });
        // 逐步推进退避窗口：1s, 2s, 4s, 8s, 16s, 30s
        for (const ms of [500, 1200, 2200, 4200, 8200, 16200, 30200, 60000]) {
          await page.clock.runFor(ms);
          await page.waitForTimeout(30);
        }
        // 即使再触发 online 事件也不应绕过次数上限
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await page.clock.runFor(35000);
        await page.waitForTimeout(50);

        assert.equal(mock.state.patchCalls.length, 7, `首次 1 次 + 最多自动重试 6 次 = 7 次，实际 ${mock.state.patchCalls.length} 次`);
        assert.equal(mock.state.maps.get('m1').title, '返修测试地图', '全部失败后服务端标题仍为旧标题');
        const statusText = await page.evaluate(() => (document.querySelector('#cloud-bar')?.innerText || '') + ' ' + (document.querySelector('#toast')?.textContent || ''));
        assert.match(statusText, /仍未成功|已自动重试\s*6\s*次/, `耗尽后应如实提示，实际: ${statusText}`);
        assert.doesNotMatch(statusText, /将在.*自动重试/, `耗尽后不得再说会自动重试，实际: ${statusText}`);
        const prevented = await page.evaluate(() => {
          const ev = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(ev);
          return ev.defaultPrevented;
        });
        assert.equal(prevented, true, '重试耗尽但标题仍未同步，关页面应有离开提示');

        // 再验证请求超时（30s）也会保留标题并自动重试
        mock.state.patchCalls.length = 0;
        let hungRes = null;
        mock.state.patchHandler = ({ body, sendJson, res, state }) => {
          if (state.patchCalls.length === 1) {
            hungRes = res;
            return; // 故意挂住触发客户端 30s 超时
          }
          const item = state.maps.get('m1');
          item.title = body.title;
          sendJson(200, { id: item.id, title: item.title, version: item.version, updatedAt: new Date().toISOString() });
        };
        await page.evaluate(() => { void window.LiveDotCloud.rename('超时后重试成功'); });
        await page.waitForTimeout(50);
        assert.equal(mock.state.patchCalls.length, 1);
        await page.clock.runFor(31000);
        await page.waitForTimeout(50);
        await page.clock.runFor(2000);
        await page.waitForTimeout(100);
        if (hungRes && !hungRes.writableEnded) hungRes.destroy();
        assert.equal(mock.state.patchCalls.length, 2, '超时后应自动重试 PATCH');
        assert.equal(mock.state.maps.get('m1').title, '超时后重试成功');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    },
  },
];

const mock = await startMockServer();
const results = [];

try {
  for (const [browserName, executablePath] of selectedBrowsers) {
    const browser = await chromium.launch({ executablePath, headless: true });
    let passed = 0;
    let failed = 0;
    try {
      for (const sc of scenarios) {
        try {
          await sc.run({ browser, mock, browserName });
          passed += 1;
          results.push({ browser: browserName, test: sc.name, ok: true });
        } catch (err) {
          failed += 1;
          results.push({ browser: browserName, test: sc.name, ok: false, error: err?.message || String(err) });
          console.error(`FAIL [${browserName}] ${sc.name}: ${err?.message || err}`);
        }
      }
    } finally {
      await browser.close();
    }
    console.log(`SUMMARY [${browserName}]: ${passed} passed, ${failed} failed / ${scenarios.length}`);
  }
} finally {
  mock.server.close();
}

const totalFailed = results.filter((r) => !r.ok).length;
if (totalFailed > 0) {
  process.exitCode = 1;
}
