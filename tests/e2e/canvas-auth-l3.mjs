import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launchStack, proxyPort } from './cloud-preview-stack.mjs';

const base = `http://127.0.0.1:${proxyPort}`;
const app = `${base}/app.html`;
const maps = `${base}/cloud/#/maps`;
const shots = process.env.L3_SCREENSHOTS;
const template = JSON.parse(await readFile(new URL('../../agent-kit/map.template.json', import.meta.url)));
expect.configure({ timeout: 7000 });

test('L3 account entry against the isolated local proxy', { timeout: 160_000 }, async t => {
  assert.ok(['l3', 'a3'].includes(process.env.I1_TARGET), 'Set I1_TARGET=l3 or a3 for the L3 fixture');
  if (shots) await mkdir(shots, { recursive: true });
  const stack = await launchStack();
  t.after(() => stack.close());
  if (process.env.L3_BACKEND_OFF === '1') await stack.stopBackend();
  const browser = await chromium.launch({ channel: 'chrome', timeout: 10_000, args: ['--no-proxy-server'] });
  try {
    for (const width of [1440, 390]) {
      await t.test(`${width}px`, { timeout: 75_000 }, async () => {
        const mobile = width === 390;
        const viewport = { width, height: mobile ? 844 : 900 };
        const contexts = [];
        const hit = locator => mobile ? locator.tap() : locator.click();
        const button = (page, name) => page.getByRole('button', { name, exact: true });
        const shot = (page, name) => shots && page.screenshot({
          path: join(shots, `${width}-${name}.png`), animations: 'disabled',
          mask: [page.locator('input[autocomplete$=password]')],
        });
        async function newPage() {
          const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, serviceWorkers: 'block' });
          contexts.push(context);
          await context.addInitScript(() => { window.__LIVEDOT_FORCE_ONLINE__ = true; });
          const page = await context.newPage();
          page.setDefaultTimeout(7000);
          page.setDefaultNavigationTimeout(9000);
          return page;
        }
        const go = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded' });
        const account = () => ({ user: `l3_${randomUUID().replaceAll('-', '').slice(0, 14)}`, pass: randomUUID() });
        async function submit(page, mode, { user, pass }) {
          await page.locator(`#${mode}-username`).fill(user);
          await page.locator(`#${mode}-password`).fill(pass);
          const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url() === `${base}/api/auth/${mode}`);
          await hit(page.locator('button[type=submit]'));
          const reply = await response;
          assert.equal(reply.status(), mode === 'register' ? 201 : 200);
          if (mode === 'register') stack.accounts.push(user);
          return reply.json();
        }
        const mapCreate = page => page.waitForResponse(r =>
          r.request().method() === 'POST' && r.url() === `${base}/api/maps`);
        async function paint(page, fromHome = false, count = 3) {
          if (fromHome) {
            await go(page, base);
            await hit(page.locator('#hero-entry'));
          } else {
            await go(page, app);
          }
          await hit(button(page, '直接开始'));
          for (let i = 0; i < count; i += 1) {
            await hit(page.locator('[data-tool=node]'));
            const x = 85 + i * 85, y = 270 + i * 28;
            if (mobile) await page.touchscreen.tap(x, y);
            else await page.mouse.click(x, y);
          }
          await expect.poll(() => page.evaluate(() => S.nodes.length)).toBe(count);
        }
        const openAuth = async page => {
          await hit(page.locator('#canvas-account'));
          await hit(page.locator('#status-popover .primary'));
          await page.waitForURL(/\/cloud\/#\/login\?canvas=/);
        };
        const draftCount = page => page.evaluate(() =>
          JSON.parse(localStorage.getItem('live-dot-map:map'))?.document.nodes.length ?? 0);

        try {
          if (process.env.L3_BACKEND_OFF === '1') {
            const page = await newPage();
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            const probe = page.waitForResponse(r => r.url() === `${base}/api/auth/me`);
            await go(page, base);
            assert.ok((await probe).status() >= 500);
            await expect(page.locator('#landing-login')).toBeVisible();
            await hit(page.locator('#hero-entry'));
            await hit(button(page, '直接开始'));
            await expect(page.locator('#canvas-account')).toHaveText('登录 / 注册');
            await expect(page.locator('.ld-dialog-ov, #status-popover')).toHaveCount(0);
            assert.deepEqual(errors, []);
            await shot(page, '06-backend-off');
            return;
          }

          const first = await newPage();
          await go(first, base);
          await expect(first.locator('#landing-login')).toHaveAttribute('href', '/cloud/#/login');
          await expect(first.locator('#landing-register')).toBeInViewport();
          const clip = first.locator('#intro video');
          await clip.scrollIntoViewIfNeeded();
          await expect.poll(() => clip.evaluate(video => video.currentTime)).toBeGreaterThan(0);
          await expect(clip).toHaveAttribute('src', `/media/s0-${mobile ? 'm' : 'd'}.mp4`);
          await expect(first.locator('#brain-figure')).toHaveCount(0);
          await shot(first, '00-second-screen');
          await first.evaluate(() => window.scrollBy(0, innerHeight * 1.5));
          await expect(first.locator('#landing-register')).toBeInViewport();
          await hit(first.locator('#landing-register'));
          const existing = account();
          await submit(first, 'register', existing);
          await expect(first.locator('.count-pill')).toHaveText('0 / 50');
          await shot(first, '01-home-register');

          const page = await newPage();
          await paint(page, true);
          const accountBox = await page.locator('#canvas-account').boundingBox();
          const toolBox = await page.locator('#toolbar').boundingBox();
          assert.ok(toolBox.x + toolBox.width <= accountBox.x || accountBox.y + accountBox.height <= toolBox.y,
            'the account entry must not overlap the toolbar');
          const hint = page.locator('#canvas-login-hint');
          await expect(hint).toHaveText(/登录后可以保存这张地图/);
          await expect(page.locator('#toast.on').filter({ hasText: '登录后可跨设备保存' })).toHaveCount(0);
          await expect(page.locator('#tool-hint')).toHaveCSS('visibility', 'hidden');
          const hintBox = await hint.boundingBox();
          for (const box of [accountBox, toolBox, await page.locator('#panel.on').boundingBox()]) {
            assert.ok(box && (hintBox.x + hintBox.width <= box.x || box.x + box.width <= hintBox.x
              || hintBox.y + hintBox.height <= box.y || box.y + box.height <= hintBox.y),
            'the login hint must not overlap the login button, toolbar, or node panel');
          }
          await shot(page, '02-three-nodes');
          await hit(page.locator('#canvas-login-hint button'));
          await expect(page.locator('#canvas-login-hint')).toHaveCount(0);
          await expect(page.locator('#tool-hint')).toHaveCSS('visibility', 'visible');
          await page.keyboard.press(mobile ? 'Meta+s' : 'Control+s');
          await expect(page.locator('#status-popover')).toBeVisible();
          const download = page.waitForEvent('download');
          await hit(button(page, '导出文件'));
          assert.match((await download).suggestedFilename(), /\.json$/);
          await shot(page, '04-shortcut');
          await hit(button(page, '先不登录'));
          await openAuth(page);
          await hit(button(page, '返回画布'));
          await page.waitForURL(app);
          await expect.poll(() => page.evaluate(() => S.nodes.length)).toBe(3);
          await shot(page, '05-cancel');

          await openAuth(page);
          await hit(page.getByRole('link', { name: '去注册', exact: true }));
          const automatic = mapCreate(page);
          const signedUp = await submit(page, 'register', account());
          assert.equal((await automatic).request().postDataJSON().expectedUserId, signedUp.id);
          await page.waitForURL(/\/app\.html\?cloud=/);
          await expect.poll(() => page.evaluate(() => S.nodes.length)).toBe(3);
          await page.reload();
          await expect.poll(() => page.evaluate(() => S.nodes.map(n => n.name))).toEqual(['新节点1', '新节点2', '新节点3']);
          await shot(page, '02-cloud-reload');
          await hit(page.locator('#canvas-account'));
          await expect(page.locator('.count-pill')).toHaveText('1 / 50');
          await go(page, base);
          await expect(page.locator('#landing-maps')).toBeVisible();
          await expect(page.locator('#hero-entry')).toHaveAttribute('href', '/cloud/#/maps');
          await shot(page, '03-home-signed-in');
          await go(page, app);
          await expect(page.locator('#canvas-account')).toHaveText('我的地图');
          await expect(page.locator('#topbar')).not.toContainText('未登录');
          if (await button(page, '直接开始').isVisible()) await hit(button(page, '直接开始'));
          await shot(page, '03-canvas-signed-in');

          const old = await newPage();
          await paint(old, false, 1);
          await expect.poll(() => draftCount(old)).toBe(1);
          const reopened = await old.context().newPage();
          reopened.setDefaultTimeout(7000);
          await go(reopened, app);
          await expect.poll(() => reopened.evaluate(() => S.nodes.length)).toBe(1);
          await openAuth(reopened);
          await submit(reopened, 'login', existing);
          await expect(reopened.locator('.count-pill')).toHaveText('0 / 50');
          await expect(button(reopened, '保存到云端')).toBeVisible();
          assert.equal(await draftCount(reopened), 1);

          const shared = await newPage();
          await paint(shared, false, 1);
          await expect.poll(() => draftCount(shared)).toBe(1);
          await go(shared, `${base}/cloud/#/login`);
          await submit(shared, 'login', existing);
          await expect(shared.locator('.count-pill')).toHaveText('0 / 50');
          await expect(button(shared, '保存到云端')).toBeVisible();
          await hit(button(shared, '退出'));
          await shared.waitForURL(/\/cloud\/#\/login$/);
          await shared.goBack();
          await shared.waitForURL(app);
          await expect.poll(() => shared.evaluate(() => S.nodes.length)).toBe(1);
          await openAuth(shared);
          const next = account();
          const setup = await newPage();
          await go(setup, `${base}/cloud/#/register`);
          await submit(setup, 'register', next);
          await expect(setup.locator('.count-pill')).toHaveText('0 / 50');
          await submit(shared, 'login', next);
          await shared.waitForURL(maps);
          await expect(shared.locator('.count-pill')).toHaveText('0 / 50');
          await expect(button(shared, '保存到云端')).toBeVisible();
          assert.equal(await draftCount(shared), 1);
          await shot(shared, '07-same-tab-account-switch');
          const signedIn = await shared.request.get(`${base}/api/auth/me`).then(reply => reply.json());
          const authenticate = async ({ user, pass }) => {
            const reply = await shared.request.post(`${base}/api/auth/login`, {
              headers: { 'X-LDM-Request': '1', Origin: base },
              data: { username: user, password: pass },
            });
            assert.equal(reply.status(), 200);
          };
          await authenticate(existing);
          const refused = mapCreate(shared);
          await hit(button(shared, '保存到云端'));
          const rejected = await refused;
          assert.equal(rejected.request().postDataJSON().expectedUserId, signedIn.id);
          assert.equal(rejected.status(), 409);
          assert.equal((await rejected.json()).error.code, 'ACCOUNT_CHANGED');
          await expect(shared.getByRole('alert')).toContainText('账号已切换');
          assert.equal(await draftCount(shared), 1);
          const mapList = await shared.request.get(`${base}/api/maps`).then(reply => reply.json());
          assert.deepEqual(mapList.maps, []);
          await shot(shared, '08-account-changed-draft-kept');
          await authenticate(next);
          await hit(button(shared, '保存到云端'));
          await expect(shared.locator('.count-pill')).toHaveText('1 / 50');

          for (const failure of ['offline', 'large', 'full', 'no-locks']) {
            const failed = await newPage();
            if (failure === 'no-locks') {
              await failed.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
            }
            await paint(failed, false, 1);
            const credentials = failure === 'full' ? account() : existing;
            if (failure === 'large') {
              await failed.evaluate(() => {
                S.nodes[0].fixturePayload = 'x'.repeat(2_200_000);
              });
            }
            if (failure === 'full') {
              await go(first, `${base}/cloud/#/register`);
              await submit(first, 'register', credentials);
              await expect(first.locator('.count-pill')).toHaveText('0 / 50');
              await first.evaluate(async doc => {
                for (let i = 0; i < 50; i += 1) {
                  const title = `L3 fixture ${i}`;
                  const r = await fetch('/api/maps', {
                    method:'POST', headers:{ 'Content-Type':'application/json', 'X-LDM-Request':'1' },
                    body:JSON.stringify({ title, document:{ ...doc, name:title } }),
                  });
                  if (!r.ok) throw new Error(`fixture create HTTP ${r.status}`);
                }
              }, template);
            }
            if (failure === 'offline') {
              await failed.route(`${base}/api/maps`, route =>
                route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.continue());
            }
            await openAuth(failed);
            await submit(failed, 'login', credentials);
            await failed.waitForURL(maps);
            await expect(failed.getByRole('alert')).toContainText({
              offline: /连接|网络/, large: '2 MiB', full: '50 张', 'no-locks': '请手动保存',
            }[failure]);
            await expect(failed.getByRole('alert')).toContainText('本地内容已保留');
            if (failure === 'no-locks') await expect(failed.locator('.count-pill')).toHaveText('0 / 50');
            assert.equal(await draftCount(failed), 1);
            await shot(failed, `05-${failure}`);
          }
        } finally {
          for (const context of contexts) await context.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
});
