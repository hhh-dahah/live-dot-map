import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { validateMapDocument } from '../../src/shared/index.mjs';
import { prepareFallbackDocument } from '../../src/web/fallback-document.mjs';
import {
  clearCloudDrafts,
  cloudDraftKeyFor,
  countCloudDrafts,
  listCloudDrafts,
  readCloudDraft,
  removeCloudDraft,
  writeCloudDraft,
} from '../../src/web/cloud-draft.mjs';
import { createInitialMapDocument } from '../../src/cloud-web/src/utils/blankMap.js';
import { formatUpdatedTime } from '../../src/cloud-web/src/utils/formatTime.js';
import { MAX_DOCUMENT_BYTES, parseImportedMapText } from '../../src/cloud-web/src/utils/importMap.js';
import { DEFAULT_NEXT_PATH, isSafeCustomNext, safeNextPath } from '../../src/cloud-web/src/utils/safeNext.js';
import { validateMapTitle, validatePassword, validateUsername } from '../../src/cloud-web/src/utils/validation.js';

function makeMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(index) { return [...map.keys()][index] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
  };
}

test('safeNextPath 严格只接受本站 /app.html 或 /cloud/ 路径', () => {
  const origin = 'https://livedotmap.top';
  assert.equal(safeNextPath('/app.html?cloud=m1', origin), '/app.html?cloud=m1');
  assert.equal(safeNextPath('/cloud/', origin), '/cloud/');
  assert.equal(safeNextPath('/cloud/#/maps', origin), '/cloud/#/maps');
  assert.equal(safeNextPath('https://livedotmap.top/app.html?cloud=abc#x', origin), '/app.html?cloud=abc#x');
  assert.equal(isSafeCustomNext('/app.html?cloud=m1', origin), true);
  assert.equal(isSafeCustomNext('/cloud/#/maps', origin), false);

  const rejected = [
    '',
    '   ',
    null,
    'https://evil.com/app.html',
    'http://evil.com/cloud/',
    '//evil.com/app.html',
    '/\\evil.com',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/app.html.evil.com',
    '/cloud2/maps',
    '/index.html',
    '/other',
    '/app.html\nLocation: https://evil.com',
  ];
  for (const raw of rejected) {
    assert.equal(safeNextPath(raw, origin), DEFAULT_NEXT_PATH, `应当拒绝: ${String(raw)}`);
  }
});

test('用户名与密码校验规则符合约定且不向用户暴露 UTF-8/72 字节', () => {
  assert.equal(validateUsername(''), '请输入用户名');
  assert.equal(validateUsername('阿南'), '用户名长度需为 3–20 个字符');
  assert.equal(validateUsername('林小雨'), '');
  assert.equal(validateUsername('lin_xiaoyu'), '');
  assert.equal(validateUsername('ab!'), '仅支持中文、英文字母、数字和下划线');
  assert.equal(validateUsername('a'.repeat(21)), '用户名长度需为 3–20 个字符');

  assert.equal(validatePassword(''), '请输入密码');
  assert.equal(validatePassword('1234567'), '密码至少 8 个字符');
  assert.equal(validatePassword('12345678'), '');

  // 25 个中文字符：UTF-8 编码 75 字节（超过 72 字节）
  const tooLong = '密码'.repeat(13); // 26 chars = 78 bytes
  assert.equal(validatePassword(tooLong), '密码太长，请缩短一些');
  assert.doesNotMatch(validatePassword(tooLong), /UTF-8|72|字节/i);

  assert.equal(validateMapTitle('   '), '名称不能为空');
  assert.equal(validateMapTitle('a'.repeat(81)), '名称不能超过 80 个字符');
  assert.equal(validateMapTitle('  测试地图  '), '');
});

test('新建地图初始正文与画布空白地图结构一致且通过 v2 校验', () => {
  const fixedNow = '2026-12-23T08:00:00.000Z';
  const cloudDoc = createInitialMapDocument('未命名地图', { now: fixedNow });
  assert.equal(validateMapDocument(cloudDoc).ok, true);

  // 模拟画布 blankMapState() + serializeForSave() -> prepareFallbackDocument(legacy)
  const canvasLegacy = {
    version: 1,
    name: '未命名地图',
    updatedAt: fixedNow.slice(0, 10),
    mapDir: '.live-dot-map',
    view: { x: 0, y: 0, k: 1 },
    ui: { showAnns: true, showRoutes: true, showNums: false, showFailed: true },
    counters: { num: 1, edge: 1, ann: 1, nodeName: 1, edgeName: 1, routeName: 1 },
    routes: [{ id: 'r1', name: '主路线', source: null, main: true, createdAt: fixedNow, updatedAt: fixedNow }],
    nodes: [],
    edges: [],
    anns: [],
  };
  const canvasPrepared = prepareFallbackDocument(canvasLegacy, { now: fixedNow });
  assert.equal(canvasPrepared.document.version, 2);

  assert.deepEqual(cloudDoc.view, canvasPrepared.document.view);
  assert.deepEqual(cloudDoc.ui, canvasPrepared.document.ui);
  assert.deepEqual(cloudDoc.counters, canvasPrepared.document.counters);
  assert.equal(cloudDoc.mapDir, canvasPrepared.document.mapDir);
  assert.equal(cloudDoc.routes.length, 1);
  assert.equal(cloudDoc.routes[0].id, canvasPrepared.document.routes[0].id);
  assert.equal(cloudDoc.routes[0].name, canvasPrepared.document.routes[0].name);
  assert.equal(cloudDoc.routes[0].main, true);
  assert.deepEqual(cloudDoc.nodes, []);
  assert.deepEqual(cloudDoc.edges, []);
  assert.deepEqual(cloudDoc.anns, []);
  // 确保画布接受函数也能直接打开云端新建文档
  assert.equal(prepareFallbackDocument(cloudDoc).readOnly, false);
});

test('导入 JSON 支持 v1 迁移、v2 直通、并拒绝非法/未来版本/超 2 MiB', () => {
  const fixedNow = '2026-12-23T08:00:00.000Z';
  const v1 = {
    version: 1,
    name: '',
    updatedAt: '2026-12-20',
    routes: [{ id: 'r1', name: '主路线', source: null, main: true }],
    nodes: [{ id: 'n1', num: '01', name: '起点', type: '目标', route: 'r1', x: 0, y: 0,
      markdownFiles: [{ name:'补充.md', body:'正文' }, { name:'补充.MD', body:'另一篇' }, { name:'坏数据' }] }],
    edges: [],
    anns: [],
  };
  const imported = parseImportedMapText(JSON.stringify(v1), '我的路线.json', { now: fixedNow });
  assert.equal(imported.migrated, true);
  assert.equal(imported.title, '我的路线');
  assert.equal(imported.document.version, 2);
  assert.equal(validateMapDocument(imported.document).ok, true);
  assert.deepEqual(imported.document.nodes[0].markdownFiles, [
    { name:'补充.md', body:'正文' }, { name:'补充 (2).md', body:'另一篇' },
  ]);

  assert.throws(() => parseImportedMapText('', 'a.json'), /为空/);
  assert.throws(() => parseImportedMapText('{bad json', 'a.json'), /JSON 格式不正确/);
  assert.throws(() => parseImportedMapText('[]', 'a.json'), /有效的地图对象/);
  assert.throws(() => parseImportedMapText(JSON.stringify({ version: 99, name: '未来' }), 'a.json'), /版本太新/);

  const huge = createInitialMapDocument('超大地图', { now: fixedNow });
  huge.anns.push({
    id: 'a1',
    target: { kind: 'canvas' },
    text: 'x'.repeat(MAX_DOCUMENT_BYTES),
    source: 'human',
    priority: 'normal',
    attention: 'new',
    acknowledgements: [],
    createdAt: fixedNow,
    updatedAt: fixedNow,
    createdBy: 'human',
    updatedBy: 'human',
    updatedRevision: 0,
  });
  assert.throws(() => parseImportedMapText(JSON.stringify(huge), 'huge.json'), /2 MB|校验失败/);
});

test('formatUpdatedTime 返回本地可读时间', () => {
  const now = new Date(2026, 11, 23, 18, 0, 0).getTime();
  assert.equal(formatUpdatedTime(new Date(now - 10_000).toISOString(), now), '刚刚');
  assert.equal(formatUpdatedTime(new Date(2026, 11, 23, 9, 5, 0).toISOString(), now), '今天 09:05');
  assert.equal(formatUpdatedTime(new Date(2026, 11, 22, 16, 12, 0).toISOString(), now), '昨天 16:12');
  assert.equal(formatUpdatedTime(new Date(2026, 11, 18, 12, 0, 0).toISOString(), now), '12 月 18 日');
  assert.equal(formatUpdatedTime(new Date(2025, 11, 18, 12, 0, 0).toISOString(), now), '2025 年 12 月 18 日');
});

test('共享 cloud-draft.mjs 按用户隔离读写并清理云端暂存', () => {
  const storage = makeMemoryStorage();
  const doc = createInitialMapDocument('测试');
  assert.equal(cloudDraftKeyFor('u1', 'm1'), 'ldm-cloud-draft:v1:u1:m1');
  assert.equal(writeCloudDraft({ userId: 'u1', mapId: 'm1', title: '图一', baseVersion: 2, document: doc }, storage), true);
  assert.equal(writeCloudDraft({ userId: 'u1', mapId: 'm2', title: '图二', baseVersion: 1, document: doc }, storage), true);
  assert.equal(writeCloudDraft({ userId: 'u2', mapId: 'm9', title: '他人', baseVersion: 1, document: doc }, storage), true);

  assert.equal(readCloudDraft('u1', 'm1', storage)?.title, '图一');
  assert.equal(countCloudDrafts('u1', storage), 2);
  assert.deepEqual(listCloudDrafts('u1', storage).map((i) => i.mapId).sort(), ['m1', 'm2']);

  removeCloudDraft('u1', 'm1', storage);
  assert.equal(countCloudDrafts('u1', storage), 1);

  assert.equal(clearCloudDrafts('u1', storage), 1);
  assert.equal(countCloudDrafts('u1', storage), 0);
  assert.equal(countCloudDrafts('u2', storage), 1);
});

test('src/cloud-web/ 源码安全与修正要求静态检查', async () => {
  const srcRoot = resolve(import.meta.dirname, '../../src/cloud-web/src');
  async function collectFiles(dir) {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...await collectFiles(full));
      else if (/\.(vue|js|css)$/.test(entry.name)) out.push(full);
    }
    return out;
  }
  const files = await collectFiles(srcRoot);
  for (const file of files) {
    const content = await readFile(file, 'utf8');
    assert.doesNotMatch(content, /v-html\b/, `${file} 不得使用 v-html`);
    assert.doesNotMatch(content, /\.innerHTML\s*=/, `${file} 不得使用 innerHTML`);
    assert.doesNotMatch(content, /UTF-8\s*不超过\s*72\s*字节/, `${file} 不得向用户展示 UTF-8/72 字节`);
    assert.doesNotMatch(content, /阿南["'\s]|例如：阿南\s/, `${file} 不得使用不合规示例“阿南”`);
  }
  const registerView = await readFile(join(srcRoot, 'views/RegisterView.vue'), 'utf8');
  assert.match(registerView, /暂不支持找回密码，请记好/);
  assert.doesNotMatch(registerView, /maps-empty\.html/);
  const loginView = await readFile(join(srcRoot, 'views/LoginView.vue'), 'utf8');
  assert.doesNotMatch(loginView, /直接预览/);
  const mapsView = await readFile(join(srcRoot, 'views/MapsView.vue'), 'utf8');
  assert.doesNotMatch(mapsView, /第\s*\{\{.*version.*\}\}\s*版/);
  assert.doesNotMatch(mapsView, /sizeBytes/);
  assert.match(mapsView, /readUnuploadedLocalDraft/);
  assert.match(mapsView, /这个浏览器里还有一张没保存到云端的地图/);
  const loader = await readFile(join(srcRoot, 'components/LdmLoader.vue'), 'utf8');
  assert.match(loader, /服务可能刚从休眠中醒来，请稍等，不用刷新页面。/);
  const client = await readFile(join(srcRoot, 'api/client.js'), 'utf8');
  assert.match(client, /ensureFreshServiceWorker/);
});
