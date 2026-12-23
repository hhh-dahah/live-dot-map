import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const appHtml = await readFile(resolve(root, 'app.html'));
const swJs = await readFile(resolve(root, 'sw.js'));
const legacySwJs = execSync('git show master:sw.js', { cwd: root });
const shotDir = process.env.BROWSER_SCREENSHOTS || resolve(root, '..', '程序实训分支', '截图', 'U1d');
await mkdir(shotDir, { recursive: true });

const browsers = {
  chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  edge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
};

function makeDoc(name, nodeName) {
  const now = new Date().toISOString();
  return {
    version: 2,
    mapId: 'm1',
    name,
    revision: 1,
    lastEventId: 0,
    createdAt: now,
    updatedAt: now,
    mapDir: '.live-dot-map',
    view: { x: 400, y: 300, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 2, edge: 1, ann: 1, nodeName: 2, edgeName: 1, routeName: 1 },
    routes: [{ id: 'r1', name: '主路线', source: null, main: true, createdAt: now, updatedAt: now, createdBy: 'human', updatedBy: 'human', updatedRevision: 1 }],
    nodes: [{ id: 'n1', num: '01', name: nodeName, kind: 'goal', route: 'r1', x: 0, y: 0, createdAt: now, updatedAt: now, createdBy: 'human', updatedBy: 'human', updatedRevision: 1 }],
    edges: [],
    anns: [],
  };
}

function createServer() {
  const state = {
    swServeLegacy: false,
    apiVersion: 1,
    delayMs: 0,
    apiRequests: [],
    mapTitle: '动态壁纸',
    mapId: 'm1',
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/app.html' || url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(appHtml);
      return;
    }
    if (url.pathname === '/sw.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-store' });
      res.end(state.swServeLegacy ? legacySwJs : swJs);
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
    if (url.pathname === '/cloud/' || url.pathname === '/cloud') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body>MOCK_CLOUD_PAGE</body></html>');
      return;
    }
    if (url.pathname === '/api/auth/me') {
      state.apiRequests.push({ path: url.pathname, ver: state.apiVersion });
      const send = () => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({
          id: 'u1',
          username: state.apiVersion === 1 ? 'old-user' : 'new-user',
        }));
      };
      if (state.delayMs) setTimeout(send, state.delayMs);
      else send();
      return;
    }
    if (url.pathname.startsWith('/api/maps/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/maps/'.length));
      state.apiRequests.push({ path: url.pathname, ver: state.apiVersion });
      const isOld = state.apiVersion === 1;
      const title = isOld ? 'OLD_API_TITLE' : state.mapTitle;
      const nodeName = isOld ? 'OLD_NODE' : '核心节点';
      const send = () => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({
          id,
          title,
          version: isOld ? 1 : 2,
          updatedAt: new Date().toISOString(),
          document: makeDoc(title, nodeName),
        }));
      };
      if (state.delayMs) setTimeout(send, state.delayMs);
      else send();
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return { server, state };
}

function isNeutralGray(bg) {
  // var(--pending) evaluates to oklch(...) or rgb(...); must not be red!
  return Boolean(bg) && !bg.includes('--danger') && !bg.includes('27)') && !bg.includes('rgb(2');
}

const summary = [];
const { server, state } = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const fileAppUrl = pathToFileURL(resolve(root, 'app.html')).href;

try {
  for (const [name, executablePath] of Object.entries(browsers)) {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-proxy-server'],
    });
    try {
      // 1. 线上未登录：空白地图 + 示例地图 + 用户同名“动态壁纸” + 状态面板 + 键盘 + 44px + 1440/390 截图
      {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
        await ctx.addInitScript(() => {
          window.__LIVEDOT_FORCE_ONLINE__ = true;
          localStorage.setItem('dotmap-tour-seen:v1', '1');
        });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => Boolean(document.querySelector('#sync-label')?.textContent));

        const blankState = await page.evaluate(() => ({
          projName: document.querySelector('#proj-name')?.textContent,
          syncLabel: document.querySelector('#sync-label')?.textContent,
          dotBg: document.querySelector('#sync-dot')?.style.background,
          hasDialog: Boolean(document.querySelector('.ld-dialog-ov')),
          hasPopover: Boolean(document.querySelector('#status-popover')),
          labelHeight: document.querySelector('#sync-label')?.getBoundingClientRect().height || 0,
        }));
        assert.equal(blankState.projName, '未命名地图');
        assert.equal(blankState.syncLabel, '未登录');
        assert.equal(blankState.dotBg, 'var(--pending)');
        assert.equal(isNeutralGray(blankState.dotBg), true);
        assert.equal(blankState.hasDialog, false, '线上未登录不得自动弹全屏弹窗');
        assert.equal(blankState.hasPopover, false, '线上未登录不得自动弹面板');
        assert.ok(blankState.labelHeight >= 44, `状态文字点按高度应 >= 44px，实际 ${blankState.labelHeight}`);

        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'online-unauth-collapsed-1440x900.png') });
        }

        // 键盘聚焦 + 回车打开贴顶栏小面板
        await page.locator('#sync-label').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('#status-popover');
        const popInfo = await page.evaluate(() => {
          const pop = document.querySelector('#status-popover');
          const pill = document.querySelector('#project-pill')?.getBoundingClientRect();
          const pr = pop?.getBoundingClientRect();
          return {
            text: pop?.innerText || '',
            hasBackdrop: Boolean(document.querySelector('.ld-dialog-ov')),
            anchoredBelow: Boolean(pill && pr && pr.top >= pill.bottom - 1 && pr.top <= pill.bottom + 20),
          };
        });
        assert.equal(popInfo.hasBackdrop, false, '线上未登录面板不用全屏弹窗');
        assert.equal(popInfo.anchoredBelow, true, '小面板应贴着顶栏');
        assert.match(popInfo.text, /还没有保存到云端/);
        assert.match(popInfo.text, /登录后可以保存这张地图，换手机或电脑也能继续。/);
        assert.match(popInfo.text, /内容只存在这个浏览器里。/);
        assert.match(popInfo.text, /登录 \/ 注册/);
        assert.match(popInfo.text, /先不登录/);

        if (name === 'chrome') {
          await page.waitForTimeout(200);
          await page.screenshot({ path: resolve(shotDir, 'online-unauth-open-1440x900.png') });
        }

        // 点“先不登录”关闭，再验证“登录 / 注册”跳到合规 next
        await page.getByRole('button', { name: '先不登录' }).click();
        assert.equal(await page.locator('#status-popover').count(), 0);
        await page.locator('#sync-dot').click();
        await page.waitForSelector('#status-popover');
        await page.getByRole('button', { name: '登录 / 注册' }).click();
        await page.waitForURL((u) => u.pathname === '/cloud/' && u.hash.startsWith('#/login?next='));
        const loginHash = new URL(page.url()).hash;
        assert.equal(loginHash, '#/login?next=%2Fapp.html');

        // 390×844 移动端：收起和打开截图 + 名称省略号 + 状态文字完整可见
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#sync-label')?.textContent === '未登录');
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'online-unauth-collapsed-390x844.png') });
        }
        await page.evaluate(() => {
          S.name = '这是一个非常非常长的用户地图名称用于测试移动端省略号截断';
          applyName();
        });
        const mobLayout = await page.evaluate(() => {
          const pill = document.querySelector('#project-pill').getBoundingClientRect();
          const bar = document.querySelector('#toolbar').getBoundingClientRect();
          const nameEl = document.querySelector('#proj-name');
          const labelEl = document.querySelector('#sync-label');
          const nr = nameEl.getBoundingClientRect();
          const lr = labelEl.getBoundingClientRect();
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            separated: pill.right <= bar.left + 0.5,
            nameTruncated: nameEl.scrollWidth > nameEl.clientWidth || getComputedStyle(nameEl).textOverflow === 'ellipsis',
            labelVisible: lr.width > 20 && lr.left >= pill.left - 1 && lr.right <= pill.right + 1 && lr.height >= 44,
            labelText: labelEl.textContent,
            nameRightOk: nr.right <= lr.left + 2,
          };
        });
        assert.ok(mobLayout.scrollWidth <= mobLayout.innerWidth + 1, `${name}: 390px 横向溢出`);
        assert.equal(mobLayout.separated, true, `${name}: 390px 顶栏重叠`);
        assert.equal(mobLayout.nameTruncated, true, `${name}: 390px 长名称应省略号`);
        assert.equal(mobLayout.labelVisible, true, `${name}: 390px 状态文字必须完整可见且 >= 44px`);
        assert.equal(mobLayout.labelText, '未登录');
        assert.equal(mobLayout.nameRightOk, true);

        await page.locator('#sync-label').click();
        await page.waitForSelector('#status-popover');
        await page.evaluate(() => {
          S.name = '未命名地图';
          applyName();
        });
        if (name === 'chrome') {
          await page.waitForTimeout(200);
          await page.screenshot({ path: resolve(shotDir, 'online-unauth-open-390x844.png') });
        }

        // 示例地图：名称为“示例地图”，路线和节点保留原样
        await page.goto(`${baseUrl}/app.html?demo=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelector('#proj-name')?.textContent === '示例地图');
        const demoInfo = await page.evaluate(() => ({
          projName: document.querySelector('#proj-name')?.textContent,
          syncLabel: document.querySelector('#sync-label')?.textContent,
          dotBg: document.querySelector('#sync-dot')?.style.background,
          hasWallpaperRoute: S.routes.some((r) => r.name === '动态壁纸'),
          hasWallpaperNode: S.nodes.some((n) => n.name === '动态壁纸完成'),
        }));
        assert.equal(demoInfo.projName, '示例地图');
        assert.equal(demoInfo.syncLabel, '未登录');
        assert.equal(demoInfo.dotBg, 'var(--pending)');
        assert.equal(demoInfo.hasWallpaperRoute, true);
        assert.equal(demoInfo.hasWallpaperNode, true);

        // 用户地图名叫“动态壁纸”时必须原样显示
        const wallpaperName = await page.evaluate((doc) => {
          acceptMapDocument(doc, 'import');
          return document.querySelector('#proj-name')?.textContent;
        }, makeDoc('动态壁纸', '节点1'));
        assert.equal(wallpaperName, '动态壁纸');

        // 版本太新只能看：保留原名称，状态文字“只读”，黄色圆点
        const roState = await page.evaluate(async () => {
          acceptMapDocument({ version: 99, name: '未来版本地图', future: true, routes: [], nodes: [], edges: [], anns: [] }, 'import');
          await Promise.resolve();
          return {
            projName: document.querySelector('#proj-name')?.textContent,
            syncLabel: document.querySelector('#sync-label')?.textContent,
            dotBg: document.querySelector('#sync-dot')?.style.background,
          };
        });
        assert.equal(roState.projName, '未来版本地图');
        assert.equal(roState.syncLabel, '只读');
        assert.equal(roState.dotBg, 'var(--warn)');

        await ctx.close();
      }

      // 2. 本机模式（file:// 未连桥）+ 桥模式状态不受影响
      {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(fileAppUrl, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#first-map-guide.on');
        // 首次引导显示期间不弹任何状态弹窗
        assert.equal(await page.locator('.ld-dialog-ov').count(), 0, '首次引导显示期间不得弹状态弹窗');
        const localState = await page.evaluate(() => ({
          syncLabel: document.querySelector('#sync-label')?.textContent,
          dotBg: document.querySelector('#sync-dot')?.style.background,
        }));
        assert.equal(localState.syncLabel, '仅存本机');
        assert.equal(localState.dotBg, 'var(--pending)');

        // 关掉引导后点状态，弹出标题为“仅存本机”的指路弹窗
        await page.getByRole('button', { name: /空白开始/ }).click();
        await page.locator('#sync-dot').click();
        await page.waitForSelector('.ld-dialog');
        assert.equal(await page.locator('.ld-dialog-title').textContent(), '仅存本机');
        await page.getByRole('button', { name: '知道了' }).click();

        // 验证桥模式状态文案/颜色不变
        const bridgeStatuses = await page.evaluate(() => {
          window.LiveDotBridge = { active: true };
          const results = {};
          for (const st of ['saved', 'dirty', 'offline', 'conflict', 'error']) {
            window.LiveDotApp.setStatus(st, 'test');
            results[st] = {
              label: document.querySelector('#sync-label')?.textContent,
              bg: document.querySelector('#sync-dot')?.style.background,
            };
          }
          return results;
        });
        assert.deepEqual(bridgeStatuses.saved, { label: '正常', bg: 'var(--success)' });
        assert.deepEqual(bridgeStatuses.dirty, { label: '待保存', bg: 'var(--warn)' });
        assert.deepEqual(bridgeStatuses.offline, { label: '断线', bg: 'var(--danger)' });
        assert.deepEqual(bridgeStatuses.conflict, { label: '冲突', bg: 'var(--danger)' });
        assert.deepEqual(bridgeStatuses.error, { label: '异常', bg: 'var(--danger)' });
        await ctx.close();
      }

      // 3. 云端地图：加载前显示“正在打开…”；加载后显示真实标题（含同名“动态壁纸”）+ 截图
      {
        state.swServeLegacy = false;
        state.apiVersion = 2;
        state.delayMs = 350;
        state.mapTitle = '动态壁纸';
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        await page.goto(`${baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        const loadingName = await page.locator('#proj-name').textContent();
        assert.equal(loadingName, '正在打开…');
        await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存');
        assert.equal(await page.locator('#proj-name').textContent(), '动态壁纸', '云端同名“动态壁纸”必须原样显示');
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'cloud-saved-1440x900.png') });
        }
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(150);
        const cloudMob = await page.evaluate(() => {
          const pill = document.querySelector('#project-pill').getBoundingClientRect();
          const bar = document.querySelector('#toolbar').getBoundingClientRect();
          const label = document.querySelector('#sync-label').getBoundingClientRect();
          const nameEl = document.querySelector('#proj-name').getBoundingClientRect();
          return {
            separated: pill.right <= bar.left + 0.5,
            nameVisible: nameEl.width > 0,
            labelVisible: label.width > 20 && label.right <= pill.right + 1 && label.height >= 44,
          };
        });
        assert.equal(cloudMob.separated, true, `${name}: 云端 390px 顶栏重叠`);
        assert.equal(cloudMob.nameVisible, true, `${name}: 云端 390px 地图名称必须可见`);
        assert.equal(cloudMob.labelVisible, true, `${name}: 云端 390px 状态文字必须完整可见`);
        if (name === 'chrome') {
          await page.screenshot({ path: resolve(shotDir, 'cloud-saved-390x844.png') });
        }
        state.delayMs = 0;
        await ctx.close();
      }

      // 4. 旧版 SW 不关标签页时，云端入口自动接管新版 SW 并读到最新 /api 数据，且无新版时不多刷新一次
      {
        state.swServeLegacy = true;
        state.apiVersion = 1;
        state.delayMs = 0;
        state.mapTitle = 'NEW_API_TITLE';
        state.apiRequests = [];
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
        const oldTab = await ctx.newPage();
        await oldTab.goto(`${baseUrl}/app.html`, { waitUntil: 'domcontentloaded' });
        await oldTab.evaluate(async () => {
          await navigator.serviceWorker.register('/sw.js');
          await navigator.serviceWorker.ready;
        });
        await oldTab.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 8000 });
        // 老 SW 缓存 /api/auth/me 和 /api/maps/m1
        const cachedOld = await oldTab.evaluate(async () => ({
          me: await fetch('/api/auth/me').then((r) => r.json()),
          map: await fetch('/api/maps/m1').then((r) => r.json()),
        }));
        assert.equal(cachedOld.me.username, 'old-user');
        assert.equal(cachedOld.map.title, 'OLD_API_TITLE');

        // 部署新版 SW 与新版后端数据，不关闭 oldTab！
        state.swServeLegacy = false;
        state.apiVersion = 2;
        const cloudTab = await ctx.newPage();
        let cloudNavs = 0;
        cloudTab.on('framenavigated', (f) => {
          if (f === cloudTab.mainFrame()) cloudNavs += 1;
        });
        await cloudTab.goto(`${baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await cloudTab.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '已保存', null, { timeout: 10000 });
        const freshInfo = await cloudTab.evaluate(async () => {
          const deadline = Date.now() + 5000;
          let keys = await caches.keys();
          while (keys.includes('live-dot-map-v8') && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 40));
            keys = await caches.keys();
          }
          return {
            title: window.LiveDotCloud.title,
            projName: document.querySelector('#proj-name')?.textContent,
            username: window.LiveDotCloud.username,
            version: window.LiveDotCloud.version,
            caches: keys,
          };
        });
        assert.equal(freshInfo.title, 'NEW_API_TITLE', '不关旧标签页也必须读到新版 /api 数据');
        assert.equal(freshInfo.projName, 'NEW_API_TITLE');
        assert.equal(freshInfo.username, 'new-user');
        assert.equal(freshInfo.version, 2);
        assert.equal(freshInfo.caches.includes('live-dot-map-v8'), false, '旧缓存 v8 应被清理');
        assert.equal(cloudNavs, 1, '接管新版 SW 不应触发额外整页刷新');

        // 没有等待中的新版时，再开云端页面不多刷新一次
        const cloudTab2 = await ctx.newPage();
        let cloud2Navs = 0;
        cloudTab2.on('framenavigated', (f) => {
          if (f === cloudTab2.mainFrame()) cloud2Navs += 1;
        });
        await cloudTab2.goto(`${baseUrl}/app.html?cloud=m1`, { waitUntil: 'domcontentloaded' });
        await cloudTab2.waitForFunction(() => window.LiveDotCloud?.active, null, { timeout: 8000 });
        assert.equal(cloud2Navs, 1, '无 waiting 新版 SW 时不得多刷新一次');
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
