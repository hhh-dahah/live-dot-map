import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const appHtml = await readFile(resolve(root, 'app.html'));
const shotDir = process.env.BROWSER_SCREENSHOTS || resolve(root, '..', '程序实训分支', '截图', 'U1e');
await mkdir(shotDir, { recursive: true });

const browsers = {
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
};

function makeCloudDoc(title, nodeName) {
  const now = new Date().toISOString();
  return {
    version: 2,
    mapId: 'm1',
    name: title,
    revision: 1,
    lastEventId: 0,
    createdAt: now,
    updatedAt: now,
    mapDir: '.live-dot-map',
    view: { x: 400, y: 300, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 2, edge: 1, ann: 1, nodeName: 2, edgeName: 1, routeName: 1 },
    routes: [{ id: 'r1', name: '云路线', source: null, main: true, createdAt: now, updatedAt: now, createdBy: 'human', updatedBy: 'human', updatedRevision: 1 }],
    nodes: [{ id: 'n1', num: '01', name: nodeName, kind: 'goal', route: 'r1', x: 0, y: 0, createdAt: now, updatedAt: now, createdBy: 'human', updatedBy: 'human', updatedRevision: 1 }],
    edges: [],
    anns: [],
  };
}

function createServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/app.html' || url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(appHtml);
      return;
    }
    if (url.pathname === '/manifest.webmanifest') {
      res.writeHead(200, { 'content-type': 'application/manifest+json' });
      res.end(JSON.stringify({ name: '活点地图' }));
      return;
    }
    if (url.pathname.startsWith('/icons/')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
      return;
    }
    if (url.pathname === '/api/auth/me') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ id: 'u1', username: 'cloud-user' }));
      return;
    }
    if (url.pathname.startsWith('/api/maps/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/maps/'.length));
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({
        id,
        title: '云端专属地图',
        version: 1,
        updatedAt: new Date().toISOString(),
        document: makeCloudDoc('云端专属地图', '云端节点'),
      }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return server;
}

const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const fileAppUrl = pathToFileURL(resolve(root, 'app.html')).href;
const summary = [];

async function seedRichDraftOnPage(page, mapName) {
  await page.evaluate((title) => {
    pushHistory();
    S.name = title;
    S.routes = [
      { id: 'r1', name: '主线探索', source: null, main: true, createdAt: today(), updatedAt: today() },
      { id: 'r2', name: '备选支线', source: 'n2', createdAt: today(), updatedAt: today() },
    ];
    S.nodes = [
      { id: 'n1', num: '01', name: '目标起点', type: '目标', kind: 'goal', route: 'r1', x: -160, y: 0, r: 34, md: mdPath('nodes', 'n1'), createdAt: today(), updatedAt: today() },
      { id: 'n2', num: '02', name: '验证方案', type: '结果', kind: 'result', route: 'r1', x: 140, y: 0, r: 34, md: mdPath('nodes', 'n2'), createdAt: today(), updatedAt: today() },
    ];
    S.edges = [
      { id: 'e1', from: 'n1', to: 'n2', name: '连线成功', status: 'success', route: 'r1', md: mdPath('routes', 'e1'), createdAt: today(), updatedAt: today() },
      { id: 'e2', from: 'n2', to: null, name: '悬空方案', status: 'pending', route: 'r2', dx: 150, dy: 90, md: mdPath('routes', 'e2'), createdAt: today(), updatedAt: today() },
    ];
    S.anns = [
      { id: 'a1', target: { kind: 'node', id: 'n1' }, text: '关键标注内容', hidden: false, createdAt: today(), updatedAt: today() },
    ];
    S.nextNum = 3;
    S.nextEdge = 3;
    S.nextAnn = 2;
    S.nextNodeName = 3;
    applyName();
    render();
    fitView();
    window.LiveDotLocalDraft.flushDraft();
  }, mapName);
}

try {
  for (const [name, executablePath] of Object.entries(browsers)) {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-proxy-server'],
    });
    try {
      // 1. 线上未登录：编辑(节点/连线/方案线/标注/地图名) -> 截图 -> 真刷新 -> 继续编辑 -> 关标签页重开 -> 截图 + 未上传读取函数
      {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft));
        // 初始无草稿，引导可出现；关掉引导后编辑
        await page.waitForSelector('#tour-welcome[open]');
        await page.getByRole('button', { name:'直接开始' }).click();
        await page.locator('#tour-welcome').waitFor({ state:'detached' });
        await page.evaluate(() => localStorage.removeItem('dotmap-tour-seen:v1'));
        await seedRichDraftOnPage(page, '我的探索草稿');

        const savedInfo = await page.evaluate(() => {
          const check = window.LiveDotLocalDraft.readUnuploadedLocalDraft();
          return {
            hasDraft: check.hasDraft,
            name: check.name,
            nodeCount: check.nodeCount,
            edgeCount: check.edgeCount,
            annCount: check.annCount,
            syncLabel: document.querySelector('#sync-label')?.textContent,
          };
        });
        assert.equal(savedInfo.hasDraft, true, `${name}: readUnuploadedLocalDraft 应检测到草稿`);
        assert.equal(savedInfo.name, '我的探索草稿');
        assert.equal(savedInfo.nodeCount, 2);
        assert.equal(savedInfo.edgeCount, 2);
        assert.equal(savedInfo.annCount, 1);
        assert.equal(savedInfo.syncLabel, '本地草稿');

        if (name === 'chrome') {
          await page.waitForTimeout(150);
          await page.screenshot({ path: resolve(shotDir, 'before-refresh-1440x900.png') });
        }

        // 未登录小面板：能存时写“内容只存在这个浏览器里。”
        await page.locator('#sync-label').click();
        await page.waitForSelector('#status-popover');
        const popText = await page.locator('#status-popover').innerText();
        assert.match(popText, /内容只存在这个浏览器里。/, `${name}: 能存时小面板文案不对`);
        assert.doesNotMatch(popText, /现在刷新页面会丢失内容。/);
        await page.getByRole('button', { name: '先不登录' }).click();

        // 真正刷新
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotLocalDraft?.wasRestored?.());
        await page.waitForTimeout(200);
        const afterReload = await page.evaluate(() => ({
          name: S.name,
          projName: document.querySelector('#proj-name')?.textContent,
          nodes: S.nodes.map((n) => n.name),
          edges: S.edges.map((e) => ({ name: e.name, to: e.to, status: e.status })),
          routes: S.routes.map((r) => r.name),
          anns: S.anns.map((a) => a.text),
          guideOn: Boolean(document.querySelector('#tour-welcome[open],#first-map-guide.on')),
          hasDialog: Boolean(document.querySelector('.ld-dialog-ov')),
          hasPopover: Boolean(document.querySelector('#status-popover')),
          syncLabel: document.querySelector('#sync-label')?.textContent,
          dotBg: document.querySelector('#sync-dot')?.style.background,
        }));
        assert.equal(afterReload.name, '我的探索草稿');
        assert.equal(afterReload.projName, '我的探索草稿');
        assert.deepEqual(afterReload.nodes, ['目标起点', '验证方案']);
        assert.deepEqual(afterReload.edges, [
          { name: '连线成功', to: 'n2', status: 'success' },
          { name: '悬空方案', to: null, status: 'pending' },
        ]);
        assert.deepEqual(afterReload.routes, ['主线探索', '备选支线']);
        assert.deepEqual(afterReload.anns, ['关键标注内容']);
        assert.equal(afterReload.guideOn, false, `${name}: 恢复后不应弹首次引导`);
        assert.equal(afterReload.hasDialog, false, `${name}: 恢复后不应弹弹窗`);
        assert.equal(afterReload.hasPopover, false, `${name}: 恢复后不应弹状态面板`);
        assert.equal(afterReload.syncLabel, '本地草稿');
        assert.equal(afterReload.dotBg, 'var(--pending)');

        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'after-refresh-1440x900.png') });
        }

        // 恢复后继续编辑，再关闭标签页并重新打开
        await page.evaluate(() => {
          pushHistory();
          addNodeAt(320, -80);
          S.name = '继续编辑后的草稿';
          select(null);
          applyName();
          render();
          fitView();
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => {
          select(null);
          fitView();
          window.LiveDotLocalDraft.flushDraft();
        });
        await page.waitForTimeout(200);
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'before-refresh-390x844.png') });
        }
        await page.close();

        const page2 = await ctx.newPage();
        await page2.setViewportSize({ width: 390, height: 844 });
        await page2.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page2.waitForFunction(() => window.LiveDotLocalDraft?.wasRestored?.());
        await page2.waitForTimeout(200);
        const afterReopen = await page2.evaluate(() => ({
          name: S.name,
          nodeCount: S.nodes.length,
          syncLabel: document.querySelector('#sync-label')?.textContent,
          guideOn: Boolean(document.querySelector('#tour-welcome[open],#first-map-guide.on')),
        }));
        assert.equal(afterReopen.name, '继续编辑后的草稿');
        assert.equal(afterReopen.nodeCount, 3);
        assert.equal(afterReopen.syncLabel, '本地草稿');
        assert.equal(afterReopen.guideOn, false);
        if (name === 'chrome') {
          await page2.screenshot({ path: resolve(shotDir, 'after-refresh-390x844.png') });
        }

        // 新建空白地图 / 打开示例：会顶掉已有内容时必须先确认，取消保留，确认替换
        await page2.evaluate(() => { void newBlankMap(); });
        await page2.waitForSelector('.ld-dialog');
        assert.equal(await page2.locator('.ld-dialog-title').textContent(), '新建空白地图');
        await page2.getByRole('button', { name: '取消' }).click();
        assert.equal(await page2.evaluate(() => S.nodes.length), 3, `${name}: 取消新建后应保留内容`);

        await page2.evaluate(() => { void loadDemoMap(); });
        await page2.waitForSelector('.ld-dialog');
        assert.equal(await page2.locator('.ld-dialog-title').textContent(), '打开简单示例');
        await page2.getByRole('button', { name: '取消' }).click();
        assert.equal(await page2.evaluate(() => S.name), '继续编辑后的草稿', `${name}: 取消打开示例后应保留内容`);

        await page2.evaluate(() => { void newBlankMap(); });
        await page2.waitForSelector('.ld-dialog');
        await page2.getByRole('button', { name: '新建空白地图' }).click();
        await page2.waitForFunction(() => S.nodes.length === 0 && S.name === '未命名地图');

        assert.deepEqual(errors, [], `${name}: 线上恢复场景不应有 JS 报错`);
        await ctx.close();
      }

      // 2. 本机双击打开 (file://)：恢复草稿、不弹引导、不弹“仅存本机”弹窗、关闭重开仍在
      {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(fileAppUrl, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#first-map-guide.on');
        await page.evaluate(() => {
          document.querySelector('#first-map-guide')?.classList.remove('on');
          localStorage.removeItem('dotmap-guide-seen');
          localStorage.removeItem('dotmap-standalone-seen');
        });
        await seedRichDraftOnPage(page, '本机直开草稿');
        await page.close();

        const page2 = await ctx.newPage();
        await page2.goto(fileAppUrl, { waitUntil: 'domcontentloaded' });
        await page2.waitForFunction(() => window.LiveDotLocalDraft?.wasRestored?.());
        await page2.waitForTimeout(250);
        const localRestored = await page2.evaluate(() => ({
          name: S.name,
          nodes: S.nodes.length,
          edges: S.edges.length,
          anns: S.anns.length,
          syncLabel: document.querySelector('#sync-label')?.textContent,
          guideOn: document.querySelector('#first-map-guide')?.classList.contains('on'),
          hasDialog: Boolean(document.querySelector('.ld-dialog-ov')),
        }));
        assert.equal(localRestored.name, '本机直开草稿');
        assert.equal(localRestored.nodes, 2);
        assert.equal(localRestored.edges, 2);
        assert.equal(localRestored.anns, 1);
        assert.equal(localRestored.syncLabel, '仅存本机');
        assert.equal(localRestored.guideOn, false, `${name}: file:// 恢复后不应弹首次引导`);
        assert.equal(localRestored.hasDialog, false, `${name}: file:// 恢复后不应弹仅存本机提示`);
        await ctx.close();
      }

      // 3. 只打开示例不编辑：不存成用户草稿，刷新不恢复示例
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => { window.__LIVEDOT_FORCE_ONLINE__ = true; });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html?demo=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => S.nodes.length > 0 && window.LiveDotLocalDraft);
        await page.waitForTimeout(450);
        const hasSavedDemo = await page.evaluate(() => localStorage.getItem('live-dot-map:map'));
        assert.equal(hasSavedDemo, null, `${name}: 只打开示例不应写入本地草稿`);
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#tour-welcome[open]');
        assert.equal(await page.evaluate(() => S.nodes.length), 0);
        await ctx.close();
      }

      // 4. 云端模式 / 项目文件夹 / 桥启动参数 / 只读：旧草稿不覆盖、不被覆盖或清除
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft));
        await seedRichDraftOnPage(page, '旧本地草稿');
        const originalRaw = await page.evaluate(() => localStorage.getItem('live-dot-map:map'));
        assert.ok(originalRaw);

        // 4a. 打开云端地图并编辑：不应用旧草稿，也不覆盖/删除旧草稿
        await page.goto(`${baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.LiveDotCloud?.active && S.name === '云端专属地图');
        await page.evaluate(() => { pushHistory(); addNodeAt(100, 100); });
        await page.waitForTimeout(450);
        const afterCloud = await page.evaluate(() => ({
          projName: S.name,
          raw: localStorage.getItem('live-dot-map:map'),
        }));
        assert.equal(afterCloud.projName, '云端专属地图');
        assert.equal(afterCloud.raw, originalRaw, `${name}: 云端模式不得覆盖或清除本地旧草稿`);

        // 4b. 模拟桥启动 URL：不恢复旧草稿
        await page.goto(`${baseUrl}/app.html?project=C%3A%5Cfake-proj`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(350);
        assert.equal(await page.evaluate(() => S.name), '未命名地图', `${name}: 桥启动模式不应恢复旧草稿`);
        assert.equal(await page.evaluate(() => localStorage.getItem('live-dot-map:map')), originalRaw);

        // 4c. 项目文件夹已打开(IO.mapFile)：不覆盖也不清除旧草稿
        await page.goto(`${baseUrl}/app.html?blank=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft));
        await page.evaluate(() => {
          IO.mapFile = { mock: true };
          pushHistory();
          S.name = '项目文件夹地图';
          addNodeAt(10, 10);
        });
        await page.waitForTimeout(450);
        assert.equal(await page.evaluate(() => localStorage.getItem('live-dot-map:map')), originalRaw, `${name}: 打开项目文件夹时不得覆盖旧草稿`);

        // 4d. 只读未来版本：不恢复、不覆盖、不清除旧草稿
        await page.goto(`${baseUrl}/app.html?blank=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft));
        await page.evaluate(() => {
          acceptMapDocument({ version: 99, name: '只读未来图', future: true, routes: [], nodes: [], edges: [], anns: [] }, 'import');
          pushHistory();
          S.name = '试图修改只读';
        });
        await page.waitForTimeout(450);
        assert.equal(await page.evaluate(() => localStorage.getItem('live-dot-map:map')), originalRaw, `${name}: 只读模式不得覆盖或清除旧草稿`);
        await ctx.close();
      }

      // 5. 草稿损坏：不白屏、不删除原数据、进入空白画布并给提示（JSON 损坏 + 校验失败/未来版本）
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          localStorage.setItem('dotmap-tour-seen:v1', '1');
          localStorage.setItem('live-dot-map:map', '{corrupt-raw-keep-me');
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft?.getStatus?.()?.corrupt));
        const corruptInfo = await page.evaluate(() => ({
          name: S.name,
          nodes: S.nodes.length,
          raw: localStorage.getItem('live-dot-map:map'),
          toastText: document.querySelector('#toast')?.textContent || '',
        }));
        assert.equal(corruptInfo.name, '未命名地图');
        assert.equal(corruptInfo.nodes, 0);
        assert.equal(corruptInfo.raw, '{corrupt-raw-keep-me', `${name}: 损坏草稿不得被直接删除`);
        assert.match(corruptInfo.toastText, /草稿已损坏/);
        assert.deepEqual(errors, []);
        await ctx.close();
      }
      {
        const invalidRaw = JSON.stringify({ schema: 1, savedAt: new Date().toISOString(), document: { version: 99, name: '未来损坏' } });
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript((raw) => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          localStorage.setItem('dotmap-tour-seen:v1', '1');
          localStorage.setItem('live-dot-map:map', raw);
        }, invalidRaw);
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(window.LiveDotLocalDraft?.getStatus?.()?.corrupt));
        assert.equal(await page.evaluate(() => S.nodes.length), 0);
        assert.equal(await page.evaluate(() => localStorage.getItem('live-dot-map:map')), invalidRaw, `${name}: 校验失败的草稿不得被直接删除`);
        assert.match(await page.evaluate(() => document.querySelector('#toast')?.textContent || ''), /草稿已损坏/);
        await ctx.close();
      }

      // 6. 浏览器禁止存储 / 写满：状态如实显示“未保存”，小面板写“现在刷新页面会丢失内容。”
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          const deny = () => { throw new DOMException('Blocked', 'SecurityError'); };
          Object.defineProperty(window, 'localStorage', {
            configurable: true,
            get() {
              return { getItem: deny, setItem: deny, removeItem: deny, key: () => null, length: 0, clear: deny };
            },
          });
        });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '未保存');
        const blocked = await page.evaluate(() => ({
          label: document.querySelector('#sync-label')?.textContent,
          dotBg: document.querySelector('#sync-dot')?.style.background,
        }));
        assert.equal(blocked.label, '未保存');
        assert.equal(blocked.dotBg, 'var(--danger)');
        if (await page.locator('#tour-welcome[open]').count()) {
          await page.getByRole('button', { name:'直接开始' }).click();
        }
        await page.locator('#sync-label').click();
        await page.waitForSelector('#status-popover');
        const blockedPop = await page.locator('#status-popover').innerText();
        assert.match(blockedPop, /现在刷新页面会丢失内容。/, `${name}: 存不上时应提示刷新丢失内容`);
        assert.doesNotMatch(blockedPop, /内容只存在这个浏览器里。/);
        await ctx.close();
      }
      {
        // 6b. 初始探测能写，但真正保存时 QuotaExceededError
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          localStorage.setItem('dotmap-tour-seen:v1', '1');
        });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '本地草稿');
        await page.evaluate(() => {
          const origSet = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (k === 'live-dot-map:map') throw new DOMException('Quota exceeded', 'QuotaExceededError');
            return origSet.call(this, k, v);
          };
          pushHistory();
          S.name = '写满配额';
          addNodeAt(20, 20);
          window.LiveDotLocalDraft.flushDraft();
        });
        assert.equal(await page.evaluate(() => document.querySelector('#sync-label')?.textContent), '未保存', `${name}: 配额写满后应显示未保存`);
        await page.locator('#sync-label').click();
        await page.waitForSelector('#status-popover');
        assert.match(await page.locator('#status-popover').innerText(), /现在刷新页面会丢失内容。/);
        await ctx.close();
      }

      // 7. 两个标签页同时开着：后写的不悄悄覆盖先写的新内容
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          localStorage.setItem('dotmap-tour-seen:v1', '1');
        });
        const tabA = await ctx.newPage();
        const tabB = await ctx.newPage();
        await tabA.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await tabB.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await tabA.waitForFunction(() => Boolean(window.LiveDotLocalDraft));
        await tabB.waitForFunction(() => Boolean(window.LiveDotLocalDraft));

        // 7a. 都从空白开始：Tab A 先写，Tab B 后写不应覆盖 Tab A
        await tabA.evaluate(() => {
          pushHistory();
          S.name = '标签A的新内容';
          addNodeAt(0, 0);
          applyName();
          window.LiveDotLocalDraft.flushDraft();
        });
        await tabB.evaluate(() => {
          pushHistory();
          S.name = '标签B的旧覆盖尝试';
          addNodeAt(50, 50);
          applyName();
          window.LiveDotLocalDraft.flushDraft();
        });
        const multiTab = await tabA.evaluate(() => ({
          savedName: JSON.parse(localStorage.getItem('live-dot-map:map') || '{}').document?.name,
        }));
        const tabBStatus = await tabB.evaluate(() => ({
          conflict: window.LiveDotLocalDraft.getStatus().conflict,
          label: document.querySelector('#sync-label')?.textContent,
        }));
        assert.equal(multiTab.savedName, '标签A的新内容', `${name}: Tab B 不得悄悄覆盖 Tab A 的新内容`);
        assert.equal(tabBStatus.conflict, true);
        assert.equal(tabBStatus.label, '冲突');

        // 7b. 都恢复同一份草稿：Tab A 更新后，Tab B 再改不应覆盖 Tab A
        await tabA.reload({ waitUntil: 'domcontentloaded' });
        await tabB.reload({ waitUntil: 'domcontentloaded' });
        await tabA.waitForFunction(() => window.LiveDotLocalDraft?.wasRestored?.());
        await tabB.waitForFunction(() => window.LiveDotLocalDraft?.wasRestored?.());
        await tabA.evaluate(() => {
          pushHistory();
          S.name = '标签A二次更新';
          applyName();
          window.LiveDotLocalDraft.flushDraft();
        });
        await tabB.evaluate(() => {
          pushHistory();
          S.name = '标签B基于旧稿覆盖';
          applyName();
          window.LiveDotLocalDraft.flushDraft();
        });
        assert.equal(
          await tabA.evaluate(() => JSON.parse(localStorage.getItem('live-dot-map:map') || '{}').document?.name),
          '标签A二次更新',
          `${name}: 同草稿双开时 Tab B 不得悄悄覆盖 Tab A`
        );
        assert.equal(await tabB.evaluate(() => document.querySelector('#sync-label')?.textContent), '冲突');
        await ctx.close();
      }

      summary.push({ browser: name, ok: true });
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}

console.log(JSON.stringify(summary, null, 2));
