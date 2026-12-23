import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { isLoopbackHost, isOnlineEnv } from '../../src/web/env.mjs';
import {
  SW_SKIP_WAITING_MESSAGE,
  SW_TAKEOVER_TIMEOUT_MESSAGE,
  ensureFreshServiceWorker,
} from '../../src/web/sw-update.mjs';

const swJs = await readFile(new URL('../../sw.js', import.meta.url), 'utf8');
const runtimeSrc = await readFile(new URL('../../src/web/runtime.mjs', import.meta.url), 'utf8');
const appHtml = await readFile(new URL('../../app.html', import.meta.url), 'utf8');

function makeEventTarget() {
  const map = new Map();
  return {
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatchEvent(type) {
      for (const fn of [...(map.get(type) ?? [])]) fn({ type });
    },
  };
}

test('isLoopbackHost 与 isOnlineEnv 正确区分线上与本机环境', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('LOCALHOST'), true);
  assert.equal(isLoopbackHost('[::1]'), true);
  assert.equal(isLoopbackHost('::1'), true);
  assert.equal(isLoopbackHost('localhost.evil.com'), false);
  assert.equal(isLoopbackHost('127.0.0.1.nip.io'), false);

  const prev = globalThis.__LIVEDOT_FORCE_ONLINE__;
  try {
    delete globalThis.__LIVEDOT_FORCE_ONLINE__;
    assert.equal(isOnlineEnv({ protocol: 'http:', hostname: '127.0.0.1' }), false);
    assert.equal(isOnlineEnv({ protocol: 'http:', hostname: 'localhost' }), false);
    assert.equal(isOnlineEnv({ protocol: 'http:', hostname: '[::1]' }), false);
    assert.equal(isOnlineEnv({ protocol: 'file:', hostname: '' }), false);
    assert.equal(isOnlineEnv({ protocol: 'https:', hostname: 'livedotmap.com' }), true);
    assert.equal(isOnlineEnv({ protocol: 'http:', hostname: 'example.com' }), true);
    assert.equal(isOnlineEnv({ protocol: 'https:', hostname: 'localhost.evil.com' }), true);

    globalThis.__LIVEDOT_FORCE_ONLINE__ = true;
    assert.equal(isOnlineEnv({ protocol: 'http:', hostname: '127.0.0.1' }), true);
    globalThis.__LIVEDOT_FORCE_ONLINE__ = false;
    assert.equal(isOnlineEnv({ protocol: 'https:', hostname: 'livedotmap.com' }), false);
  } finally {
    if (prev === undefined) delete globalThis.__LIVEDOT_FORCE_ONLINE__;
    else globalThis.__LIVEDOT_FORCE_ONLINE__ = prev;
  }
});

test('ensureFreshServiceWorker 无 controller 或无新版时不发消息也不阻断', async () => {
  assert.deepEqual(await ensureFreshServiceWorker({ serviceWorker: null }), {
    ok: true,
    upgraded: false,
    reason: 'unsupported',
  });

  assert.deepEqual(await ensureFreshServiceWorker({ serviceWorker: { controller: null } }), {
    ok: true,
    upgraded: false,
    reason: 'no-controller',
  });

  let updateCalls = 0;
  const swUpToDate = {
    ...makeEventTarget(),
    controller: { id: 'v9' },
    getRegistration: async () => ({
      waiting: null,
      installing: null,
      update: async () => { updateCalls += 1; },
    }),
  };
  const res = await ensureFreshServiceWorker({ serviceWorker: swUpToDate, timeoutMs: 500 });
  assert.deepEqual(res, { ok: true, upgraded: false, reason: 'up-to-date' });
  assert.equal(updateCalls, 1);
});

test('ensureFreshServiceWorker 发现 waiting SW 时发送 SKIP_WAITING 并等待 controllerchange', async () => {
  const sw = makeEventTarget();
  sw.controller = { id: 'old-v8' };
  const messages = [];
  const waiting = {
    state: 'installed',
    postMessage(msg) {
      messages.push(msg);
      setTimeout(() => {
        sw.controller = { id: 'new-v9' };
        sw.dispatchEvent('controllerchange');
      }, 15);
    },
  };
  sw.getRegistration = async () => ({
    waiting,
    installing: null,
    update: async () => { throw new Error('不应调用 update()'); },
  });

  const res = await ensureFreshServiceWorker({ serviceWorker: sw, timeoutMs: 1000 });
  assert.deepEqual(messages, [SW_SKIP_WAITING_MESSAGE]);
  assert.deepEqual(res, { ok: true, upgraded: true, reason: 'activated' });
});

test('ensureFreshServiceWorker 等待接管超时时返回明确提示，不永远挂起', async () => {
  const sw = makeEventTarget();
  sw.controller = { id: 'old-v8' };
  const waiting = {
    state: 'installed',
    postMessage() { /* 模拟旧标签页阻断或未响应 */ },
  };
  sw.getRegistration = async () => ({ waiting, installing: null });

  const res = await ensureFreshServiceWorker({ serviceWorker: sw, timeoutMs: 80 });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'timeout');
  assert.equal(res.message, SW_TAKEOVER_TIMEOUT_MESSAGE);
  assert.equal(res.message, '请关闭其他活点地图标签页后重试');
});

test('ensureFreshServiceWorker 在 installing 转 installed 后接管，且编辑中不触发', async () => {
  const sw = makeEventTarget();
  sw.controller = { id: 'old-v8' };
  const installing = {
    ...makeEventTarget(),
    state: 'installing',
    postMessage(msg) {
      assert.deepEqual(msg, SW_SKIP_WAITING_MESSAGE);
      setTimeout(() => {
        sw.controller = { id: 'new-v9' };
        sw.dispatchEvent('controllerchange');
      }, 10);
    },
  };
  const reg = { waiting: null, installing };
  sw.getRegistration = async () => reg;
  setTimeout(() => {
    installing.state = 'installed';
    reg.waiting = installing;
    reg.installing = null;
    installing.dispatchEvent('statechange');
  }, 15);

  const res = await ensureFreshServiceWorker({ serviceWorker: sw, timeoutMs: 1000 });
  assert.deepEqual(res, { ok: true, upgraded: true, reason: 'activated' });

  let postCalled = false;
  const swEditing = {
    ...makeEventTarget(),
    controller: { id: 'old-v8' },
    getRegistration: async () => ({ waiting: { postMessage() { postCalled = true; } } }),
  };
  const editRes = await ensureFreshServiceWorker({
    serviceWorker: swEditing,
    hasStartedEditing: () => true,
  });
  assert.deepEqual(editRes, { ok: true, upgraded: false, reason: 'editing' });
  assert.equal(postCalled, false);
});

test('sw.js 仅在收到 SKIP_WAITING 消息时调用 skipWaiting', async () => {
  const listeners = {};
  let skipWaitingCalls = 0;
  let installPromise = null;
  const fakeSelf = {
    addEventListener(type, fn) { listeners[type] = fn; },
    skipWaiting() { skipWaitingCalls += 1; },
    clients: { claim() {} },
  };
  const fakeCaches = {
    open: async () => ({ addAll: async () => {}, put: async () => {} }),
    keys: async () => [],
    delete: async () => true,
    match: async () => undefined,
  };
  const fn = new Function('self', 'location', 'caches', 'fetch', swJs);
  fn(fakeSelf, { origin: 'https://example.com' }, fakeCaches, async () => new Response('ok'));

  listeners.install({ waitUntil(p) { installPromise = p; } });
  await installPromise;
  assert.equal(skipWaitingCalls, 0);

  listeners.message({ data: { type: 'OTHER' } });
  assert.equal(skipWaitingCalls, 0);

  listeners.message({ data: { type: 'SKIP_WAITING' } });
  assert.equal(skipWaitingCalls, 1);
});

test('界面文案不再包含“降级”“单机模式”“降级模式”', () => {
  assert.doesNotMatch(runtimeSrc, /降级模式/);
  assert.match(runtimeSrc, /仅存本机/);
  assert.doesNotMatch(appHtml, /title:\s*'单机模式'/);
  assert.doesNotMatch(appHtml, /'降级'/);
  assert.doesNotMatch(appHtml, /'降级模式'/);
  assert.match(appHtml, /title:\s*'仅存本机'/);
  assert.match(appHtml, /还没有保存到云端/);
  assert.match(appHtml, /内容只存在这个浏览器里。/);
  assert.match(appHtml, /现在刷新页面会丢失内容。/);
});
