import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCommandsClient,
  createDraftStore,
  createSseClient,
  createSyncController,
  readUnuploadedLocalDraft,
} from '../../src/web/sync.mjs';

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}

test('本地草稿可保存、读取和清理', () => {
  const store = createDraftStore({ key: 'test', storage: memoryStorage() });
  const saved = store.save({ version: 1, name: '测试' }, { source: 'test' });
  assert.equal(store.load().document.name, '测试');
  assert.equal(saved.metadata.source, 'test');
  store.clear();
  assert.equal(store.load(), null);
});

test('commands 客户端发送 JSON 并将 HTTP 错误转为可识别错误', async () => {
  const calls = [];
  const client = createCommandsClient({ baseUrl: 'http://127.0.0.1:8787', fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ revision: 3 }) };
  } });
  const result = await client.send({ commandId: 'c1' });
  assert.equal(result.revision, 3);
  assert.equal(calls[0].init.method, 'POST');
  assert.match(calls[0].init.body, /commandId/);
});

test('SSE 客户端解析事件并可关闭', () => {
  const instances = [];
  class FakeSource {
    constructor(url) { this.url = url; instances.push(this); }
    close() { this.closed = true; }
  }
  const events = [];
  const sse = createSseClient({ url: 'http://localhost/events', eventSourceFactory: FakeSource, onCommand: (value) => events.push(value) });
  sse.connect();
  instances[0].onmessage({ data: '{"revision":4}', lastEventId: '4' });
  assert.deepEqual(events, [{ revision: 4 }]);
  sse.close();
  assert.equal(instances[0].closed, true);
});

test('同步控制器在基线不一致时进入冲突状态并可发出关闭警告', () => {
  const controller = createSyncController({ mode: 'draft', draftStore: createDraftStore({ key: 'c', storage: memoryStorage() }) });
  controller.setBaseline('hash-a', 2);
  assert.equal(controller.assertBase({ hash: 'hash-b', revision: 2 }), false);
  assert.equal(controller.state.status, 'conflict');
  controller.markDirty();
  const listeners = new Map();
  const target = { addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: () => {} };
  const remove = controller.installCloseWarning(target);
  const event = { preventDefault() {}, returnValue: '' };
  listeners.get('beforeunload')(event);
  assert.match(event.returnValue, /未同步/);
  remove();
});

test('损坏草稿不会被 load/inspect 删除，且 readUnuploadedLocalDraft 只读返回结果', () => {
  const storage = memoryStorage();
  const store = createDraftStore({ key: 'map', storage });
  storage.setItem('live-dot-map:map', '{not-json');
  assert.equal(store.inspect().status, 'corrupt');
  assert.equal(store.load(), null);
  assert.equal(storage.getItem('live-dot-map:map'), '{not-json');

  const corruptRes = readUnuploadedLocalDraft({ storage });
  assert.equal(corruptRes.hasDraft, false);
  assert.equal(corruptRes.reason, 'corrupt');
  assert.equal(storage.getItem('live-dot-map:map'), '{not-json');

  // 合法 v1 文档可被 readUnuploadedLocalDraft 读取并迁移校验，不改原存储
  const validV1 = {
    version: 1,
    name: '浏览器草稿图',
    updatedAt: '2026-12-23',
    view: { x: 10, y: 20, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 2, edge: 1, ann: 1, nodeName: 2, edgeName: 1, routeName: 1 },
    routes: [{ id: 'r1', name: '主路线', source: null, main: true }],
    nodes: [{ id: 'n1', num: '01', name: '起点', type: '目标', route: 'r1', x: 0, y: 0 }],
    edges: [],
    anns: [],
  };
  store.save(validV1, { valid: true });
  const rawBefore = storage.getItem('live-dot-map:map');
  const readRes = readUnuploadedLocalDraft({ storage });
  assert.equal(readRes.hasDraft, true);
  assert.equal(readRes.name, '浏览器草稿图');
  assert.equal(readRes.nodeCount, 1);
  assert.equal(readRes.document.version, 2);
  assert.equal(storage.getItem('live-dot-map:map'), rawBefore);

  // 未来只读版本视为无效，不删除原数据
  store.save({ version: 99, name: '未来图', routes: [], nodes: [], edges: [], anns: [] });
  assert.equal(readUnuploadedLocalDraft({ storage }).hasDraft, false);
  assert.equal(readUnuploadedLocalDraft({ storage }).reason, 'invalid');
  assert.ok(storage.getItem('live-dot-map:map'));

  // 仅示例标记不视为用户未上传地图
  store.save(validV1, { demoOnly: true });
  assert.equal(readUnuploadedLocalDraft({ storage }).hasDraft, false);
  assert.equal(readUnuploadedLocalDraft({ storage }).reason, 'demo');
});

test('存储写入失败时如实返回 persisted:false，不伪装已存', () => {
  const throwingStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  const store = createDraftStore({ key: 'map', storage: throwingStorage });
  assert.equal(store.canPersist(), false);
  const res = store.saveWithResult({ version: 1, name: '满配额' }, {}, { checkConflict: true });
  assert.equal(res.ok, false);
  assert.equal(res.persisted, false);
  assert.equal(res.conflict, false);
  assert.ok(res.error);
});

test('两个标签页并发写草稿时，后写的一方不会悄悄覆盖新内容', () => {
  const storage = memoryStorage();
  const tabA = createDraftStore({ key: 'map', storage, writerId: 'tab-a' });
  const tabB = createDraftStore({ key: 'map', storage, writerId: 'tab-b' });

  // 场景 1：都从空白开始，A 先写，B 后写应冲突
  const a1 = tabA.saveWithResult({ version: 1, name: 'A图' }, {}, { checkConflict: true });
  assert.equal(a1.persisted, true);
  const b1 = tabB.saveWithResult({ version: 1, name: 'B图' }, {}, { checkConflict: true });
  assert.equal(b1.conflict, true);
  assert.equal(b1.persisted, false);
  assert.equal(JSON.parse(storage.getItem('live-dot-map:map')).document.name, 'A图');

  // 场景 2：都读到 A1，A 再写 A2，B 再写 B2 应冲突
  const recA1 = tabB.load();
  tabB.rememberSnapshot(recA1);
  const a2 = tabA.saveWithResult({ version: 1, name: 'A图v2' }, {}, { checkConflict: true });
  assert.equal(a2.persisted, true);
  const b2 = tabB.saveWithResult({ version: 1, name: 'B图v2' }, {}, { checkConflict: true });
  assert.equal(b2.conflict, true);
  assert.equal(JSON.parse(storage.getItem('live-dot-map:map')).document.name, 'A图v2');
});
