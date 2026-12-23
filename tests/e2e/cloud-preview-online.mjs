import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { validateMapDocument } from '../../src/shared/index.mjs';

const HTTP_MS = 72_000;
const IDLE_MS = 360_000;
const ACK = 'isolated-test-account-writes';
const authPath = kind => `/api/auth/${kind}`;
const mapsPath = '/api/maps';
const editorPath = id => `/app.html?cloud=${encodeURIComponent(id)}`;
const apiPath = id => `${mapsPath}/${encodeURIComponent(id)}`;
const cloud = kind => `/cloud/#/${kind}`;
const button = (p, name) => p.getByRole('button', { name, exact: true });
const heading = (p, name) => p.getByRole('heading', { name, exact: true });
const visible = (loc, timeout) => loc.waitFor({ state: 'visible', timeout });
const saved = p => visible(button(p, '状态：已保存'), HTTP_MS);
const mapsReady = p => visible(p.locator('.maps-head .count-pill'), 2 * HTTP_MS);
const note = (p, text) => p.locator('.ann').filter({ hasText: text });
const tick = () => performance.now();
const record = event => process.stdout.write(`${JSON.stringify(event)}\n`);

class CheckFailure extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
function check(ok, code) {
  if (!ok) throw new CheckFailure(code);
}
function statusIs(response, status) {
  if (response.status() !== status) throw new CheckFailure('unexpected-http-status', response.status());
}
// Never serialize external errors: Playwright/SW/network errors can contain URLs and form values.
function reason(error) {
  if (error instanceof CheckFailure) return { code: error.code, status: error.status };
  return { code: error?.name === 'TimeoutError' ? 'timeout' : 'operation-failed' };
}

function configuration(env) {
  const parseUrl = (value, code) => {
    let url;
    try { url = new URL(value); } catch { throw new CheckFailure(code); }
    check(url.protocol === 'https:' && !url.username && !url.password, code);
    return url;
  };
  check(env.LDM_ONLINE_ACK === ACK, 'write-ack-required');
  const origin = parseUrl(env.LDM_ONLINE_ORIGIN, 'invalid-https-origin');
  check(origin.href === `${origin.origin}/`, 'invalid-https-origin');
  const preview = env.LDM_ONLINE_PREVIEW_URL
    ? parseUrl(env.LDM_ONLINE_PREVIEW_URL, 'invalid-private-preview') : null;
  check(!preview || preview.origin === origin.origin, 'private-preview-origin-mismatch');
  const mode = env.LDM_ONLINE_MODE || 'walkthrough';
  check(['walkthrough', 'cold'].includes(mode), 'invalid-mode');
  check(!env.LDM_ONLINE_WIDTH || ['1440', '390'].includes(env.LDM_ONLINE_WIDTH), 'invalid-width');
  check(mode !== 'cold' || env.LDM_ONLINE_EXCLUSIVE === 'confirmed', 'exclusive-cold-window-required');
  const selected = env.LDM_ONLINE_SCENARIO;
  check(!selected || mode === 'walkthrough' && [
    'editor-and-persistence', 'map-list', 'account-isolation', 'version-conflict',
    'offline-recovery', 'warm-operations', 'large-document', 'landing-and-drafts',
    'same-tab-account-switch', 'api-cache',
  ].includes(selected), 'invalid-scenario');
  const widths = env.LDM_ONLINE_WIDTH ? [Number(env.LDM_ONLINE_WIDTH)]
    : mode === 'cold' ? [1440] : [1440, 390];
  const shots = env.LDM_ONLINE_SCREENSHOTS;
  check(!shots || isAbsolute(shots), 'screenshot-directory-must-be-absolute');
  check(!shots || !preview, 'screenshots-disabled-for-private-preview');
  return { origin: origin.origin, preview: preview?.href, mode, widths, shots, selected };
}

async function largeFixture() {
  const template = JSON.parse(await readFile(new URL('../../agent-kit/map.template.json', import.meta.url)));
  const padding = 'x'.repeat(1024 * 1024);
  const document = { ...template, name: '线上验收大地图',
    nodes: [{ ...template.nodes[0], fixturePayload: padding }] };
  check(validateMapDocument(document).ok, 'fixture-invalid');
  const buffer = Buffer.from(JSON.stringify(document));
  check(buffer.length > 1024 * 1024 && buffer.length < 1.1 * 1024 * 1024, 'fixture-size');
  return { buffer, name: document.name, paddingBytes: padding.length };
}

function observeBrowser() {
  const flags = { submitting: false, loading: false, wakeHint: false, error: false };
  Object.defineProperty(window, '__ldmOnlineFlags', { value: flags });
  window.addEventListener('unhandledrejection', () => { void window.__ldmOnlineUnhandled().catch(() => {}); });
  new MutationObserver(() => {
    flags.submitting ||= !!document.querySelector('.auth-form button[type=submit]:disabled');
    flags.loading ||= !!document.querySelector('.ldm-loader');
    flags.wakeHint ||= !!document.querySelector('.ldm-loader-hint');
    flags.error ||= !!document.querySelector('main [role=alert]');
  }).observe(document, { subtree: true, attributes: true, childList: true });
}

const newAccount = () => ({
  username: `ldmon${randomBytes(6).toString('hex')}`,
  password: randomBytes(18).toString('hex'),
  registered: false,
});

function suite(browser, config, width) {
  const { origin, preview, shots } = config;
  const mobile = width === 390;
  const accounts = [];
  let scope;
  let failed = false;
  const hit = loc => mobile ? loc.tap() : loc.click();
  const point = (p, { x, y }) => mobile ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
  const account = () => { const a = newAccount(); accounts.push(a); return a; };
  const mark = name => { scope.step = name; };
  const sameOrigin = p => check(new URL(p.url()).origin === origin, 'unexpected-page-origin');
  const requestMatches = (request, method, path) => {
    const parsed = new URL(request.url());
    return parsed.origin === origin && parsed.pathname === path && request.method() === method;
  };
  const expectRejection = (p, method, path, status) => scope.expected.push({
    page: p, method, path, status,
  });

  async function page(ctx) {
    const p = await ctx.newPage();
    const current = scope;
    p.on('pageerror', () => { current.pageErrors++; });
    p.on('response', response => {
      const request = response.request();
      const url = new URL(response.url());
      const status = response.status();
      if (url.origin !== origin || status < 400) return;
      if (!url.pathname.startsWith('/api/')) {
        if (['image', 'media', 'script', 'stylesheet'].includes(request.resourceType())) current.unexpectedHttp.push(status);
        return;
      }
      const index = current.expected.findIndex(e => e.page === p && e.status === status
        && requestMatches(request, e.method, e.path));
      if (index >= 0) {
        current.expected.splice(index, 1);
        current.expectedHttp.push(status);
      } else current.unexpectedHttp.push(status);
    });
    p.on('requestfailed', request => {
      const error = request.failure()?.errorText;
      if (current.offline?.page === p && requestMatches(request, 'PUT', current.offline.path)
          && ['net::ERR_INTERNET_DISCONNECTED', 'net::ERR_FAILED'].includes(error)) {
        current.offlineFailures++;
      } else if (error === 'net::ERR_ABORTED' && !new URL(request.url()).pathname.startsWith('/api/')) {
        current.cancelledResourceRequests++;
      } else {
        current.unexpectedNetworkFailures++;
      }
    });
    return p;
  }

  async function fresh() {
    const current = scope;
    const ctx = await browser.newContext({
      viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile, hasTouch: mobile,
      acceptDownloads: false,
    });
    current.contexts.push(ctx);
    ctx.setDefaultTimeout(9_000);
    ctx.setDefaultNavigationTimeout(30_000);
    await ctx.exposeFunction('__ldmOnlineUnhandled', () => { current.unhandled++; });
    await ctx.addInitScript(observeBrowser);
    if (preview) {
      const p = await page(ctx);
      const response = await p.goto(preview, { waitUntil: 'domcontentloaded' });
      sameOrigin(p);
      check(response?.ok(), 'private-preview-bootstrap');
      await p.close();
    }
    return ctx;
  }

  async function go(p, path) {
    const response = await p.goto(origin + path, { waitUntil: 'domcontentloaded' });
    sameOrigin(p);
    check(!response || response.ok(), 'navigation-http-error');
  }

  async function observe(p, method, path, action, status = 200) {
    const start = tick();
    const [result] = await Promise.all([
      p.waitForResponse(r => requestMatches(r.request(), method, path), { timeout: HTTP_MS })
        .then(response => ({ response, headerMs: tick() - start })),
      action(),
    ]);
    statusIs(result.response, status);
    return { ...result, start };
  }

  function timing(operation, measured, extra = {}) {
    const t = measured.response.request().timing();
    record({ event: 'timing', width, scenario: scope.name, operation,
      status: measured.response.status(), actionToHeadersMs: measured.headerMs,
      actionToReadyMs: tick() - measured.start, requestToHeadersMs: t.responseStart,
      requestToEndMs: t.responseEnd, ...extra });
  }

  async function identity(p, a) {
    await mapsReady(p);
    sameOrigin(p);
    check(await p.locator('.user-chip .uname').textContent() === a.username, 'wrong-account');
  }

  async function auth(p, kind, a, wrong = false, watchUiError = false, canvas = false) {
    sameOrigin(p);
    await p.locator(`#${kind}-username`).fill(a.username);
    await p.locator(`#${kind}-password`).fill(wrong ? `${a.password}x` : a.password);
    if (wrong) expectRejection(p, 'POST', authPath(kind), 401);
    const measured = await observe(p, 'POST', authPath(kind),
      () => hit(p.locator('.auth-form button[type=submit]')), wrong ? 401 : kind === 'register' ? 201 : 200);
    if (kind === 'register') a.registered = true;
    if (!wrong) {
      const cookies = await measured.response.headerValues('set-cookie');
      check(cookies.length === 1 && /^ldm_session=/.test(cookies[0]) &&
        /;\s*HttpOnly\b/i.test(cookies[0]) && /;\s*Secure\b/i.test(cookies[0]) &&
        /;\s*SameSite=Lax\b/i.test(cookies[0]) && /;\s*Path=\/(?:;|$)/i.test(cookies[0]),
      'invalid-session-cookie');
    }
    if (wrong) await visible(p.getByRole('alert').filter({ hasText: '用户名或密码错误' }));
    else if (watchUiError) await Promise.race([
      identity(p, a),
      visible(p.locator('main [role=alert]'), 2 * HTTP_MS).then(() => {
        throw new CheckFailure('login-ui-error');
      }),
    ]);
    else if (!canvas) await identity(p, a);
    return measured;
  }

  async function loginFrom(ctx, a) {
    const p = await page(ctx);
    await go(p, cloud('login'));
    return { p, measured: await auth(p, 'login', a) };
  }
  const login = async a => (await loginFrom(await fresh(), a)).p;

  async function register(a) {
    const p = await page(await fresh());
    await go(p, cloud('register'));
    await auth(p, 'register', a);
    await visible(heading(p, '还没有云端地图'));
    return p;
  }

  async function mapId(p) {
    sameOrigin(p);
    const url = new URL(p.url());
    const id = url.searchParams.get('cloud');
    check(url.pathname === '/app.html' && Boolean(id), 'not-in-cloud-editor');
    return id;
  }
  async function mapCard(p, id) {
    const href = editorPath(id);
    const locator = p.locator('.map-card').filter({ has: p.locator(`a[href=${JSON.stringify(href)}]`) });
    await visible(locator);
    return locator;
  }

  async function create(p, a) {
    await identity(p, a);
    const trigger = button(p, '新建第一张地图').or(button(p, '新建地图'));
    await observe(p, 'POST', mapsPath, () => hit(trigger), 201);
    // The full-page editor navigation can discard the POST body from Chrome's network buffer.
    await p.waitForURL(url => url.origin === origin && url.pathname === '/app.html'
      && Boolean(url.searchParams.get('cloud')), { timeout: HTTP_MS });
    await saved(p);
    return mapId(p);
  }

  async function open(p, id) {
    const link = (await mapCard(p, id)).getByRole('link', { name: '打开地图', exact: true });
    const measured = await observe(p, 'GET', apiPath(id), () => hit(link));
    await saved(p);
    check(await mapId(p) === id, 'opened-wrong-map');
    return measured;
  }

  async function readFresh(a, id) {
    const p = await login(a);
    await open(p, id);
    return p;
  }

  async function remove(p, a, id) {
    await identity(p, a);
    const target = await mapCard(p, id);
    await hit(target.getByRole('button', { name: '删除', exact: true }));
    await observe(p, 'DELETE', apiPath(id), () => hit(button(p, '确认删除')), 204);
    await target.waitFor({ state: 'detached' });
  }

  async function freshList(p, a, action) {
    const { response } = await observe(p, 'GET', mapsPath, action);
    check(/\bno-store\b/i.test(response.headers()['cache-control'] ?? ''), 'list-missing-no-store');
    await identity(p, a);
    return (await response.json()).maps;
  }

  async function browserMapRequest(p, id, method, body) {
    const path = apiPath(id);
    return p.evaluate(async ({ path, method, body }) => {
      const response = await fetch(path, {
        method,
        headers: method === 'GET' ? {} : { 'X-LDM-Request': '1', 'Content-Type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      return { status: response.status, json: await response.json().catch(() => null) };
    }, { path, method, body });
  }

  async function annotation(p, value) {
    await hit(p.locator('[data-tool=ann]'));
    await point(p, await blankPoint(p, [[115, 420], [120, 355], [175, 370], [90, 320], [280, 290]]));
    const edit = p.locator('input.inline-edit');
    if (!mobile && !await edit.isVisible()) {
      await hit(p.locator('.ann').last());
      if (!await edit.isVisible()) await hit(p.locator('.ann').last());
    }
    await edit.fill(value);
    await edit.press('Enter');
    await visible(note(p, value));
  }

  async function blankPoint(p, positions) {
    const pos = await p.evaluate(points => points.find(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el?.closest('#viewport') &&
        !el.closest('.chrome,#panel,#popover,.menu,.node,.ann,[data-edge],#cloud-bar,.ld-dialog-ov');
    }), positions);
    check(pos, 'no-visible-blank-canvas-point');
    return { x: pos[0], y: pos[1] };
  }

  async function screenshot(p, a, id, name) {
    if (!shots) return;
    check(await mapId(p) === id, 'unsafe-screenshot-page');
    const allowed = await p.evaluate(({ user, secrets }) =>
      window.LiveDotCloud?.active && window.LiveDotCloud.username === user
      && !secrets.some(value => document.body.innerText.includes(value))
      && !/eo_token/i.test(document.body.innerText), {
      user: a.username, secrets: accounts.flatMap(x => [x.username, x.password]),
    });
    check(allowed, 'unsafe-screenshot-content');
    await p.screenshot({ path: join(shots, `online-${width}-${name}.png`),
      animations: 'disabled', timeout: 6_000, mask: [p.locator('input,textarea,.user-chip')] });
  }

  async function gestures(p) {
    const cdp = mobile ? await p.context().newCDPSession(p) : null;
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    async function drag(from, to) {
      if (mobile) {
        await touch('touchStart', [from]);
        await touch('touchMove', [{ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }]);
        await touch('touchMove', [to]);
        await touch('touchEnd', []);
      } else {
        await p.mouse.move(from.x, from.y);
        await p.mouse.down();
        await p.mouse.move(to.x, to.y, { steps: 8 });
        await p.mouse.up();
      }
    }
    async function center(node) {
      // Selection and touch layout can replace node elements between animation frames.
      for (let attempt = 0; attempt < 8; attempt++) {
        await visible(node);
        const center = await node.evaluate(el => {
          const r = el.getBoundingClientRect();
          if (el.isConnected && r.width > 0 && r.height > 0) {
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
        });
        if (center) return center;
      }
      throw new CheckFailure('node-not-visible');
    }
    async function rename(node, name) {
      const menu = p.locator('#menu [data-mi=rename]');
      if (mobile) {
        await touch('touchStart', [await center(node)]);
        try { await visible(menu); } finally { await touch('touchEnd', []); }
        await hit(menu);
      } else await node.dblclick();
      const edit = p.locator('input.inline-edit');
      await edit.fill(name);
      await edit.press('Enter');
    }
    return { drag, center, rename };
  }

  const model = p => p.evaluate(() => ({
    nodes: S.nodes.map(({ id, name, x, y }) => ({ id, name, x, y })),
    edges: S.edges.map(({ from, to }) => ({ from, to })),
  }));
  const hasEdge = (m, from, to) => m.edges.some(e => e.from === from && e.to === to);
  const draftCount = p => p.evaluate(() =>
    JSON.parse(localStorage.getItem('live-dot-map:map'))?.document.nodes.length ?? 0);

  async function canvasLogin(p) {
    await hit(p.locator('#canvas-account'));
    await hit(p.locator('#status-popover .primary'));
    await p.waitForURL(/\/cloud\/#\/login\?canvas=/);
  }

  async function guestNavigation(p, action) {
    expectRejection(p, 'GET', authPath('me'), 401);
    await observe(p, 'GET', authPath('me'), action, 401);
  }

  async function run(name, task) {
    if (config.selected && ![config.selected, 'auth', 'owner-setup-retry', 'cleanup'].includes(name)) return;
    scope = { name, step: 'setup', contexts: [], expected: [],
      expectedHttp: [], unexpectedHttp: [], offlineFailures: 0, pageErrors: 0, unhandled: 0,
      cancelledResourceRequests: 0, unexpectedNetworkFailures: 0 };
    let failure;
    try { await task(); } catch (error) { failure = reason(error); }
    const closed = await Promise.allSettled(scope.contexts.map(ctx => ctx.close()));
    if (!failure && (scope.pageErrors || scope.unhandled || scope.unexpectedNetworkFailures ||
        scope.unexpectedHttp.length || scope.expected.length || closed.some(r => r.status === 'rejected'))) {
      failure = { code: 'browser-health-check' };
    }
    failed ||= Boolean(failure);
    record({ event: 'scenario', width, name, result: failure ? 'fail' : 'pass',
      ...(failure && { step: scope.step, ...failure }),
      pageErrors: scope.pageErrors, unhandledRejections: scope.unhandled, expectedHttp: scope.expectedHttp,
      unexpectedHttp: scope.unexpectedHttp, expectedOfflineFailures: scope.offlineFailures,
      cancelledResourceRequests: scope.cancelledResourceRequests,
      unexpectedNetworkFailures: scope.unexpectedNetworkFailures });
  }

  async function walkthrough() {
    const owner = account();
    const other = account();
    await run('auth', async () => {
      mark('guest-list-guard');
      const guest = await page(await fresh());
      expectRejection(guest, 'GET', authPath('me'), 401);
      await go(guest, cloud('maps'));
      await visible(guest.locator('#login-title'), HTTP_MS);
      mark('register-auto-login');
      const p = await register(owner);
      mark('logout');
      await observe(p, 'POST', authPath('logout'), () => hit(button(p, '退出')), 204);
      await visible(p.locator('#login-title'));
      expectRejection(p, 'GET', authPath('me'), 401);
      await go(p, cloud('maps'));
      await visible(p.locator('#login-title'), HTTP_MS);
      mark('invalid-password');
      await auth(p, 'login', owner, true);
      mark('relogin');
      await auth(p, 'login', owner);
    });

    if (!owner.registered) await run('owner-setup-retry', () => register(owner));
    await run('editor-and-persistence', async () => {
      mark('login-and-create');
      const p = await login(owner);
      const id = await create(p, owner);
      const g = await gestures(p);
      const initial = await model(p);
      const oldIds = new Set(initial.nodes.map(n => n.id));
      const add = async (positions) => {
        await hit(p.locator('[data-tool=node]'));
        await point(p, await blankPoint(p, positions));
        const added = (await model(p)).nodes.filter(n => !oldIds.has(n.id));
        check(added.length === 1, 'node-not-added');
        oldIds.add(added[0].id);
        const selector = `.node[data-id=${JSON.stringify(added[0].id)}]`;
        if (await p.locator('#panel.on #panel-close').isVisible()) await hit(p.locator('#panel-close'));
        return { id: added[0].id, loc: p.locator(selector) };
      };
      mark('add-nodes');
      const from = await add([[85, 245], [95, 300], [110, 200]]);
      const to = await add([[265, 305], [285, 240], [240, 345]]);
      mark('rename-node');
      await g.rename(to.loc, '线上验收节点');
      const renamed = (await model(p)).nodes.find(n => n.id === to.id);
      check(renamed?.name === '线上验收节点', 'node-not-renamed');
      if (await p.locator('#panel.on #panel-close').isVisible()) await hit(p.locator('#panel-close'));
      mark('connect-nodes');
      await hit(p.locator('[data-tool=edge]'));
      await g.drag(await g.center(from.loc), await g.center(to.loc));
      check(hasEdge(await model(p), from.id, to.id), 'edge-not-connected');
      mark('drag-node');
      await hit(p.locator('[data-tool=select]'));
      if (await p.locator('#panel.on #panel-close').isVisible()) await hit(p.locator('#panel-close'));
      const center = await g.center(to.loc);
      await g.drag(center, { x: center.x - 26, y: center.y + 25 });
      const moved = (await model(p)).nodes.find(n => n.id === to.id);
      check(moved && Math.hypot(moved.x - renamed.x, moved.y - renamed.y) > 1, 'node-not-moved');
      mark('annotate-and-save');
      await saved(p);
      await observe(p, 'PUT', apiPath(id), () => annotation(p, '线上验收跨浏览器标注'));
      await saved(p);
      const verify = async target => {
        await visible(note(target, '线上验收跨浏览器标注'));
        const result = await model(target);
        const n = result.nodes.find(n => n.id === to.id);
        check(result.nodes.length === initial.nodes.length + 2 && n?.name === moved.name &&
          Math.hypot(n.x - moved.x, n.y - moved.y) < 0.1 &&
          hasEdge(result, from.id, to.id), 'editor-content-not-persisted');
      };
      mark('reload-and-verify');
      await observe(p, 'GET', apiPath(id), () => p.reload({ waitUntil: 'domcontentloaded' }));
      await saved(p);
      await verify(p);
      mark('fresh-context-verify');
      const clean = await readFresh(owner, id);
      await verify(clean);
      await screenshot(clean, owner, id, 'editor');
    });

    await run('map-list', async () => {
      mark('login-and-create');
      const p = await login(owner);
      const id = await create(p, owner);
      await go(p, cloud('maps'));
      const keep = await create(p, owner);
      await go(p, cloud('maps'));
      const reload = () => p.reload({ waitUntil: 'domcontentloaded' });
      mark('delete-map');
      await remove(p, owner, id);
      const afterDelete = await freshList(p, owner, reload);
      check(!afterDelete.some(m => m.id === id) && afterDelete.some(m => m.id === keep), 'deleted-map-still-listed-or-peer-missing');
      await mapCard(p, keep);
      check(await p.locator(`a[href=${JSON.stringify(editorPath(id))}]`).count() === 0, 'deleted-map-still-visible');
      mark('fresh-login-after-delete');
      const freshPage = await page(await fresh());
      await go(freshPage, cloud('login'));
      const freshMaps = await freshList(freshPage, owner, () => auth(freshPage, 'login', owner));
      check(!freshMaps.some(m => m.id === id) && freshMaps.some(m => m.id === keep), 'deleted-map-in-fresh-list-or-peer-missing');
      await mapCard(freshPage, keep);
      mark('create-and-reload');
      const created = await create(p, owner);
      await go(p, cloud('maps'));
      check((await freshList(p, owner, reload)).some(m => m.id === created), 'new-map-missing-after-reload');
      mark('rename-map');
      const target = await mapCard(p, keep);
      await hit(target.getByRole('button', { name: '改名', exact: true }));
      await p.getByLabel('新名称').fill('线上验收列表地图');
      await observe(p, 'PATCH', apiPath(keep), () => hit(button(p, '保存名称')));
      await visible(heading(target, '线上验收列表地图'));
      check((await freshList(p, owner, reload)).some(m => m.id === keep && m.title === '线上验收列表地图'), 'rename-missing-after-reload');
      await visible(heading(target, '线上验收列表地图'));
      mark('open-renamed-map');
      await open(p, keep);
      check(await p.locator('#proj-name').textContent() === '线上验收列表地图', 'editor-title-not-renamed');
    });

    await run('account-isolation', async () => {
      mark('login-and-create');
      const source = await login(owner);
      const id = await create(source, owner);
      const before = await browserMapRequest(source, id, 'GET');
      check(before.status === 200 && before.json?.document, 'owner-map-unavailable');
      mark('guest-editor-guard');
      const guest = await page(await fresh());
      expectRejection(guest, 'GET', authPath('me'), 401);
      await go(guest, editorPath(id));
      await visible(guest.locator('#login-title'), HTTP_MS);
      mark('unrelated-account-denied');
      const stranger = await register(other);
      expectRejection(stranger, 'GET', apiPath(id), 404);
      await observe(stranger, 'GET', apiPath(id), () => go(stranger, editorPath(id)), 404);
      await visible(stranger.getByRole('dialog', { name: '地图不存在', exact: true }));
      mark('unrelated-account-writes-denied');
      await go(stranger, cloud('maps'));
      for (const [method, body] of [
        ['PUT', { baseVersion: before.json.version, document: before.json.document }],
        ['PATCH', { title: '不得写入的标题' }],
        ['DELETE', undefined],
      ]) {
        expectRejection(stranger, method, apiPath(id), 404);
        const result = await browserMapRequest(stranger, id, method, body);
        check(result.status === 404 && result.json?.error?.code === 'NOT_FOUND', `cross-account-${method.toLowerCase()}-not-denied`);
      }
      check(JSON.stringify(await browserMapRequest(source, id, 'GET')) === JSON.stringify(before), 'owner-map-changed');
    });

    await run('api-cache', async () => {
      const p = await login(owner);
      await create(p, owner);
      mark('controlled-client');
      await p.waitForFunction(() => navigator.serviceWorker.controller?.scriptURL.endsWith('/sw.js'), undefined, { timeout: HTTP_MS });
      const network = await p.context().newCDPSession(p);
      await network.send('Network.enable');
      const responses = [];
      const cached = new Set();
      network.on('Network.requestServedFromCache', event => cached.add(event.requestId));
      network.on('Network.responseReceived', event => {
        const url = new URL(event.response.url);
        if (url.origin === origin && url.pathname === mapsPath) responses.push(event);
      });
      mark('repeated-api-get');
      for (let i = 0; i < 2; i++) {
        const result = await p.evaluate(async path => {
          const response = await fetch(path);
          await response.json();
          return { status: response.status, cache: response.headers.get('cache-control') };
        }, mapsPath);
        check(result.status === 200 && /\bno-store\b/i.test(result.cache ?? ''), 'api-not-no-store');
      }
      check(responses.length === 2 && responses.every(({ requestId, response }) =>
        !cached.has(requestId) && !response.fromDiskCache && !response.fromServiceWorker &&
        !response.fromPrefetchCache), 'authenticated-api-cached-or-worker-served');
      const stored = await p.evaluate(async () => {
        for (const key of await caches.keys()) {
          const requests = await (await caches.open(key)).keys();
          if (requests.some(request => new URL(request.url).pathname.startsWith('/api/'))) return true;
        }
        return false;
      });
      check(!stored, 'authenticated-api-in-cache-storage');
    });

    await run('landing-and-drafts', async () => {
      const entry = await page(await fresh());
      mark('anonymous-landing');
      const guestHome = () => guestNavigation(entry, () => go(entry, '/'));
      await guestHome();
      await visible(entry.locator('#landing-login'));
      await visible(entry.locator('#landing-register'));
      const clip = entry.locator('#intro video');
      await clip.scrollIntoViewIfNeeded();
      await entry.waitForFunction(() => document.querySelector('#intro video')?.currentTime > 0);
      check(await clip.getAttribute('src') === `/media/s0-${mobile ? 'm' : 'd'}.mp4` &&
        await entry.locator('#brain-figure').count() === 0, 'incorrect-landing-media');
      for (const [section, title, evidence] of [
        ['#demo', '先把想法画下来', 'S1'],
        ['#ai-memory', 'AI 记进同一张图', 'S2'],
        ['#switch-ai', '换个 AI，接着聊', 'S3'],
      ]) {
        const band = entry.locator(section);
        check(await band.getByRole('heading', { name: title, exact: true }).count() === 1 &&
          await band.locator('video').count() === 1 &&
          await band.locator('[data-evidence]').getAttribute('data-evidence') === evidence, 'incorrect-demo-section');
      }
      if (shots) await entry.screenshot({ path: join(shots, `online-${width}-landing.png`) });
      const home = entry.getByRole('link', { name: '首页', exact: true });
      mark('home-login-link');
      await hit(entry.locator('#landing-login'));
      await visible(entry.locator('#login-title'));
      await guestNavigation(entry, () => hit(home));
      mark('home-register-link');
      await hit(entry.locator('#landing-register'));
      await visible(entry.locator('#register-username'));
      await guestNavigation(entry, () => hit(home));
      mark('concept-cards');
      await guestNavigation(entry, () => hit(entry.locator('#hero-entry')));
      await hit(entry.locator('#tour-welcome [data-action=start]'));
      await visible(entry.getByRole('dialog', { name: '项目，是你要做的一件事' }));
      if (shots) await entry.screenshot({ path: join(shots, `online-${width}-tour-project.png`), timeout: 6_000 });
      await hit(button(entry, '下一步'));
      await visible(entry.getByRole('dialog', { name: '地图，是这件事的记忆' }));
      if (shots) await entry.screenshot({ path: join(shots, `online-${width}-tour-map.png`), timeout: 6_000 });
      await hit(button(entry, '下一步'));
      await visible(entry.locator('#practice-tour[data-step="1"]'));
      await guestNavigation(entry, () => hit(button(entry, '退出练习')));
      await guestNavigation(entry, () => hit(home));
      await guestNavigation(entry, () => hit(entry.locator('#hero-entry')));
      const direct = button(entry, '直接开始');
      mark('anonymous-canvas');
      // The preceding practice already marked the welcome as seen.
      check(!(await direct.isVisible()), 'onboarding-reopened-after-practice');
      if (shots) await entry.screenshot({ path: join(shots, `online-${width}-anonymous-canvas.png`), timeout: 6_000 });
      await visible(entry.locator('#canvas-account'));
      mark('paint-three-nodes');
      for (let i = 0; i < 3; i++) {
        await hit(entry.locator('[data-tool=node]'));
        await point(entry, { x: 85 + i * 85, y: 270 + i * 28 });
      }
      await entry.waitForFunction(() => window.S?.nodes.length === 3 || typeof S !== 'undefined' && S.nodes.length === 3);
      const hint = entry.locator('#canvas-login-hint');
      await visible(hint);
      check(await entry.locator('#toast.on').filter({ hasText: '登录后可跨设备保存' }).count() === 0,
        'duplicate-login-hints');
      const hintBox = await hint.boundingBox();
      for (const selector of ['#canvas-account', '#toolbar', '#panel.on']) {
        const box = await entry.locator(selector).boundingBox();
        check(box && (hintBox.x + hintBox.width <= box.x || box.x + box.width <= hintBox.x ||
          hintBox.y + hintBox.height <= box.y || box.y + box.height <= hintBox.y), 'login-hint-overlap');
      }
      if (shots) await entry.screenshot({ path: join(shots, `online-${width}-three-nodes.png`) });
      mark('anonymous-register-auto-save');
      await canvasLogin(entry);
      await hit(entry.getByRole('link', { name: '去注册', exact: true }));
      const newcomer = account();
      await observe(entry, 'POST', mapsPath, () => auth(entry, 'register', newcomer, false, false, true), 201);
      await entry.waitForURL(/\/app\.html\?cloud=/);
      const id = await mapId(entry);
      await saved(entry);
      await observe(entry, 'GET', apiPath(id), () => entry.reload({ waitUntil: 'domcontentloaded' }));
      await saved(entry);
      check((await model(entry)).nodes.length === 3, 'anonymous-draft-not-persisted');
      check(!await direct.isVisible(), 'onboarding-reopened');
      await screenshot(entry, newcomer, id, 'anonymous-auto-save');
      mark('signed-in-landing-and-canvas');
      await go(entry, '/');
      await visible(entry.locator('#landing-maps'));
      check(await entry.locator('#hero-entry').getAttribute('href') === '/cloud/#/maps' &&
        !(await entry.locator('body').innerText()).includes('未登录'), 'landing-shows-guest-state');
      await go(entry, '/app.html');
      await visible(entry.locator('#canvas-account').filter({ hasText: '我的地图' }));
      check(await home.getAttribute('href') === '/', 'missing-canvas-home');
      check(!(await entry.locator('#topbar').innerText()).includes('未登录'), 'canvas-shows-guest-state');
      mark('remove-anonymous-test-map');
      await go(entry, cloud('maps'));
      check(await home.getAttribute('href') === '/', 'missing-maps-home');
      await remove(entry, newcomer, id);
    });

    await run('same-tab-account-switch', async () => {
      if (!other.registered) await register(other);
      const entry = await page(await fresh());
      mark('create-local-draft');
      await guestNavigation(entry, () => go(entry, '/app.html'));
      await hit(button(entry, '直接开始'));
      await hit(entry.locator('[data-tool=node]'));
      await point(entry, { x: 85, y: 270 });
      const localCount = () => entry.waitForFunction(() =>
        JSON.parse(localStorage.getItem('live-dot-map:map'))?.document.nodes.length === 1);
      await localCount();
      const creates = [];
      entry.on('request', request => { if (requestMatches(request, 'POST', mapsPath)) creates.push(request); });
      mark('sign-in-and-out-in-same-tab');
      await go(entry, cloud('login'));
      await auth(entry, 'login', owner);
      await visible(button(entry, '保存到云端'));
      await localCount();
      await observe(entry, 'POST', authPath('logout'), () => hit(button(entry, '退出')), 204);
      await visible(entry.locator('#login-title'));
      mark('reopen-local-draft');
      await guestNavigation(entry, () => entry.goBack());
      await entry.waitForURL(`${origin}/app.html`);
      check((await model(entry)).nodes.length === 1, 'previous-account-draft-not-restored');
      await localCount();
      mark('sign-in-as-other-account');
      await canvasLogin(entry);
      const list = await freshList(entry, other, () => auth(entry, 'login', other));
      check(list.length === 0 && creates.length === 0, 'previous-account-draft-uploaded');
      await visible(button(entry, '保存到云端'));
      check(await draftCount(entry) === 1, 'previous-account-draft-lost');
    });

    await run('version-conflict', async () => {
      mark('login-and-create');
      const id = await create(await login(owner), owner);
      mark('load-matching-versions');
      const winner = await readFresh(owner, id);
      let loser = await readFresh(owner, id);
      const version = p => p.evaluate(() => window.LiveDotCloud.version);
      const base = await version(winner);
      check(base > 0 && await version(loser) === base, 'versions-differ-before-edit');
      mark('save-winner');
      await observe(winner, 'PUT', apiPath(id), () => annotation(winner, '线上验收胜出改动'));
      await saved(winner);
      check(await version(winner) > base, 'winning-version-did-not-advance');
      mark('conflict-and-retained-draft');
      expectRejection(loser, 'PUT', apiPath(id), 409);
      const { response } = await observe(loser, 'PUT', apiPath(id),
        () => annotation(loser, '线上验收冲突草稿'), 409);
      check((await response.json()).error?.code === 'VERSION_CONFLICT', 'not-a-version-conflict');
      const conflict = p => visible(p.locator('#cloud-bar[data-state=conflict]'));
      await conflict(loser);
      const losingContext = loser.context();
      await loser.close();
      loser = await page(losingContext);
      await observe(loser, 'GET', apiPath(id), () => go(loser, editorPath(id)));
      await conflict(loser);
      await visible(note(loser, '线上验收冲突草稿'));
      await screenshot(loser, owner, id, 'conflict-retained');
      mark('verify-winning-cloud-state');
      const clean = await readFresh(owner, id);
      await visible(note(clean, '线上验收胜出改动'));
      check(await note(clean, '线上验收冲突草稿').count() === 0 &&
        await version(clean) === await version(winner), 'cloud-state-overwritten');
    });

    await run('offline-recovery', async () => {
      mark('login-and-create');
      const p = await login(owner);
      const id = await create(p, owner);
      const ctx = p.context();
      mark('edit-with-browser-offline');
      scope.offline = { page: p, path: apiPath(id) };
      await ctx.setOffline(true);
      try {
        await p.waitForFunction(() => !navigator.onLine);
        await annotation(p, '线上验收离线恢复标注');
        await visible(p.locator('#cloud-bar[data-state=offline]'), HTTP_MS);
        check(scope.offlineFailures > 0, 'no-offline-put-failure-observed');
        await screenshot(p, owner, id, 'offline');
        mark('automatic-save-on-reconnect');
        await observe(p, 'PUT', apiPath(id), () => ctx.setOffline(false));
        await saved(p);
      } finally {
        await ctx.setOffline(false);
        scope.offline = undefined;
      }
      mark('fresh-context-verify-recovered-edit');
      const clean = await readFresh(owner, id);
      await visible(note(clean, '线上验收离线恢复标注'));
      await screenshot(clean, owner, id, 'recovered');
    });

    await run('warm-operations', async () => {
      mark('warm-login');
      const { p, measured } = await loginFrom(await fresh(), owner);
      timing('warm-login', measured);
      mark('create-warm-test-map');
      const id = await create(p, owner);
      mark('warm-save');
      const update = await observe(p, 'PUT', apiPath(id), () => annotation(p, '线上验收热保存'));
      await saved(p);
      timing('warm-save', update);
      mark('warm-open');
      await go(p, cloud('maps'));
      const opened = await open(p, id);
      await visible(note(p, '线上验收热保存'));
      timing('warm-open', opened);
    });

    await run('large-document', async () => {
      const p = await login(owner);
      if (await button(p, '新建第一张地图').isVisible()) {
        await create(p, owner);
        await go(p, cloud('maps'));
        await identity(p, owner);
      }
      mark('large-fixture-import');
      const { buffer, name, paddingBytes } = await largeFixture();
      const imported = await observe(p, 'POST', mapsPath, async () => {
        const [chooser] = await Promise.all([p.waitForEvent('filechooser'), hit(button(p, '导入 JSON'))]);
        await chooser.setFiles({ name: 'ldm-online-fixture.json', mimeType: 'application/json', buffer });
      }, 201);
      const largeId = (await imported.response.json()).id;
      check(typeof largeId === 'string' && Boolean(largeId), 'imported-map-id-missing');
      await visible(heading(await mapCard(p, largeId), name));
      timing('large-import', imported, { fixtureBytes: buffer.length });
      mark('large-open-before-edit');
      await open(p, largeId);
      mark('large-put');
      const put = await observe(p, 'PUT', apiPath(largeId), () => annotation(p, '线上验收大文档保存'));
      const requestBytes = put.response.request().postDataBuffer()?.length;
      check(requestBytes >= buffer.length && requestBytes < 1.1 * 1024 * 1024, 'large-put-size');
      await saved(p);
      timing('large-put', put, { requestBytes });
      mark('large-get');
      const get = await observe(p, 'GET', apiPath(largeId), () => p.reload({ waitUntil: 'domcontentloaded' }));
      const body = await get.response.body();
      const { document } = JSON.parse(body);
      check(body.length >= buffer.length && body.length < 1.1 * 1024 * 1024 &&
        validateMapDocument(document).ok &&
        document.nodes[0]?.fixturePayload === 'x'.repeat(paddingBytes) &&
        document.anns.some(a => a.text === '线上验收大文档保存'), 'large-get-content-or-size');
      await saved(p);
      await visible(note(p, '线上验收大文档保存'));
      timing('large-get', get, { responseBytes: body.length });
    });
    await run('cleanup', async () => {
      if (!owner.registered) return;
      const p = await login(owner);
      await identity(p, owner);
      const hrefs = await p.locator('.map-card a.map-card-link[href^="/app.html?cloud="]').evaluateAll(links =>
        links.map(a => new URL(a.href).searchParams.get('cloud')));
      for (const id of hrefs) {
        check(id, 'invalid-cleanup-map');
        await remove(p, owner, id);
      }
      await visible(heading(p, '还没有云端地图'));
    });
  }

  async function cold() {
    await run('cold-first-login', async () => {
      const owner = account();
      mark('prepare-isolated-account');
      const prep = await register(owner);
      await prep.context().close();
      const ctx = await fresh();
      mark('exclusive-idle-window');
      record({ event: 'idle-start', width, minimumMs: IDLE_MS });
      const idleStart = tick();
      await delay(IDLE_MS);
      const idleMs = tick() - idleStart;
      check(idleMs >= IDLE_MS, 'idle-window-too-short');
      mark('first-login-after-idle');
      const start = tick();
      const p = await page(ctx);
      let measured;
      let error;
      let loginStatus = null;
      p.on('response', r => {
        if (requestMatches(r.request(), 'POST', authPath('login'))) loginStatus = r.status();
      });
      try {
        await go(p, cloud('login'));
        measured = await auth(p, 'login', owner, false, true);
      } catch (err) {
        error = err;
        if (loginStatus !== null) await visible(p.locator('main [role=alert]'), 1_000).catch(() => {});
      }
      const flags = await p.evaluate(() => window.__ldmOnlineFlags ?? {}).catch(() => ({}));
      record({ event: 'cold-first-login', width, idleMs, navigationToResultMs: tick() - start,
        loginStatus, result: error ? 'fail' : 'pass', submittingShown: !!flags.submitting,
        listLoadingShown: !!flags.loading, wakeHintShown: !!flags.wakeHint, errorShown: !!flags.error });
      if (error) throw error;
      timing('cold-login', measured);
      mark('warm-login-after-cold');
      const warm = await loginFrom(await fresh(), owner);
      timing('warm-login-after-cold', warm.measured);
    });
  }

  return { walkthrough, cold, failed: () => failed };
}

async function main() {
  if (process.argv.length > 2) {
    if (process.argv.length === 3 && process.argv[2] === '--check-fixture') {
      const { buffer } = await largeFixture();
      record({ event: 'fixture-check', fixtureBytes: buffer.length });
      return;
    }
    throw new CheckFailure('unexpected-arguments');
  }
  const config = configuration(process.env);
  if (config.shots) await mkdir(config.shots, { recursive: true });
  delete process.env.LDM_ONLINE_PREVIEW_URL;
  for (const key of ['DEBUG', 'PWDEBUG', 'NODE_DEBUG', 'NODE_DEBUG_NATIVE']) delete process.env[key];
  const { chromium } = await import('@playwright/test').catch(() => {
    throw new CheckFailure('playwright-dependency-unavailable');
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 15_000 });
  try {
    for (const width of config.widths) {
      const runner = suite(browser, config, width);
      await runner[config.mode]();
      if (runner.failed()) process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  record({ event: 'fatal', ...reason(error) });
  process.exitCode = 1;
});
