import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { launchStack, proxyPort } from './cloud-preview-stack.mjs';

const base = `http://preview.ldm.test:${proxyPort}`;
const app = `${base}/app.html`;
const maps = `${base}/cloud/#/maps`;
const login = `${base}/cloud/#/login`;
const register = `${base}/cloud/#/register`;
const shots = process.env.I1_SCREENSHOTS;
const bundleShotsOnly = process.env.U7_SCREENSHOTS_ONLY === '1';
const template = JSON.parse(await readFile(new URL('../../agent-kit/map.template.json', import.meta.url)));
expect.configure({ timeout: 7000 });

test('real cloud preview on desktop and touch', { timeout: 450_000 }, async t => {
  assert.ok(!shots || isAbsolute(shots), 'I1_SCREENSHOTS must be absolute');
  assert.ok(!process.env.I1_WIDTH || ['390', '1440'].includes(process.env.I1_WIDTH), 'I1_WIDTH must be 390 or 1440');
  if (shots) await mkdir(shots, { recursive: true });
  const stack = await launchStack();
  try {
    const browser = await chromium.launch({ channel: 'chrome', timeout: 10_000,
      args: ['--host-resolver-rules=MAP preview.ldm.test 127.0.0.1, MAP * ~NOTFOUND', '--no-proxy-server',
        `--unsafely-treat-insecure-origin-as-secure=${base}`] });
    try {
      for (const mobile of [false, true]) {
        const width = mobile ? 390 : 1440;
        if (process.env.I1_WIDTH && Number(process.env.I1_WIDTH) !== width) continue;
        await t.test(`${width}px`, { timeout: 210_000 }, async () => {
          const contexts = [];
          const run = randomBytes(6).toString('hex');
          const user = `i1${run}a`, other = `i1${run}b`;
          const password = randomBytes(16).toString('hex');
          const context = async (engine = browser) => {
            const ctx = await engine.newContext({ viewport: { width, height: mobile ? 844 : 900 },
              isMobile: mobile, hasTouch: mobile });
            contexts.push(ctx);
            ctx.setDefaultTimeout(7000);
            ctx.setDefaultNavigationTimeout(9000);
            return ctx;
          };
          const hit = (locator) => mobile ? locator.tap() : locator.click();
          const point = (p, x, y) => mobile ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
          const button = (p, name) => p.getByRole('button', { name, exact: true });
          const link = (p, name) => p.getByRole('link', { name, exact: true });
          const go = (p, url) => p.goto(url, { waitUntil: 'domcontentloaded' });
          const visible = loc => loc.waitFor({ state: 'visible', timeout:7000 });
          const shot = async (p, filename) => {
            if (shots && (!bundleShotsOnly || filename.startsWith('u7-'))) await p.screenshot({ path: join(shots, `${width}-${filename}.png`),
              animations: 'disabled', timeout: 5000,
              mask: [p.locator('input[type=password], input[autocomplete=current-password], input[autocomplete=new-password]')] });
          };
          const finish = async (p, n) => { await shot(p, n); console.log(`${width} PASS ${n}`); };
          const noticeIsReachable = async p => {
            await hit(p.locator('[data-tool=node]'));
            await expect(p.locator('#tool-hint')).toHaveCSS('visibility', 'hidden');
            const overlays = await p.locator('#cloud-bar .msg, #cloud-bar button').evaluateAll(items =>
              items.map(el => {
                const { x, y, width, height } = el.getBoundingClientRect();
                const atCenter = document.elementFromPoint(x + width / 2, y + height / 2);
                return Boolean(atCenter && el.contains(atCenter));
              }));
            assert.ok(overlays.length >= 2 && overlays.every(Boolean), 'Cloud notice and its buttons must not be covered');
          };
          const saved = (p, timeout) => button(p, '状态：已保存').waitFor({ state: 'visible', timeout });
          const note = (p, value) => p.locator('.ann').filter({ hasText: value });
          const response = (p, method, path, status) => p.waitForResponse(r =>
            r.request().method() === method && path.test(new URL(r.url()).pathname) &&
            (status == null || r.status() === status), { timeout: 12_000 });
          const mapApi = /^\/api\/maps\/[^/]+$/;
          const submit = async (p, kind, username, pass = password) => {
            await p.locator(`#${kind}-username`).fill(username);
            await p.locator(`#${kind}-password`).fill(pass);
            const reply = response(p, 'POST', new RegExp(`/api/auth/${kind}$`));
            await hit(p.locator('button[type=submit]'));
            return (await reply).status();
          };
          const mapsReady = p => visible(p.getByRole('heading', { name: '我的地图', exact: true }));
          const signIn = async (p, who = user) => {
            assert.equal(await submit(p, 'login', who), 200);
          };
          const signUp = async (p, who) => {
            assert.equal(await submit(p, 'register', who), 201);
            stack.accounts.push(who);
            await mapsReady(p);
          };
          const addNode = async (p, x, y) => {
            await hit(p.locator('[data-tool=node]'));
            await point(p, x, y);
          };
          const markdownLink = p => p.locator('#panel [data-act=open-md]');
          const editor = p => p.locator('.mdv-edit');
          async function showDetails(p){
            await expect(p.locator('#panel')).toHaveClass(/\bon\b/);
            if (mobile && await p.locator('#panel-sheet-toggle[aria-expanded="false"]').isVisible()){
              await hit(p.locator('#panel-sheet-toggle[aria-expanded="false"]'));
            }
            await expect(markdownLink(p)).toHaveText('index.md');
            await expect(markdownLink(p)).toBeVisible();
          }
          async function openNodeMarkdown(p, id){
            await hit(p.locator('.node[data-id="' + id + '"]'));
            await showDetails(p);
            await hit(markdownLink(p));
            await expect(editor(p)).toBeVisible();
          }
          const backToDetails = p => hit(p.locator('.mdv-back-btn'));
          async function writeMarkdown(p, text, status){
            await hit(editor(p));
            await editor(p).fill(text);
            await hit(p.locator('.mdv-btn-save'));
            await expect(p.locator('.mdv-status')).toContainText(status);
          }
          const bundleButton = p => button(p, '资料包');
          const bundleFile = (p, name) => p.locator('.mdv-name').filter({ hasText:name === 'index.md' ? /^index\.md · 主文档$/ : name });
          async function showBundle(p){
            if (!await p.locator('.mdv-side').isVisible()) await hit(bundleButton(p));
            await visible(p.locator('.mdv-side'));
          }
          async function pickBundleFile(p, name){
            await showBundle(p);
            await hit(bundleFile(p, name));
            await expect(p.locator('.mdv-title')).toHaveText(name);
          }
          async function newBundleFile(p, value){
            await showBundle(p);
            await hit(button(p, '新建补充 Markdown'));
            await p.getByRole('textbox', { name:'文件名', exact:true }).fill(value);
            await hit(button(p, '新建'));
            await expect(p.locator('.mdv-title')).toHaveText(value.endsWith('.md') ? value : `${value}.md`);
          }
          async function manageBundleFile(p, name, action){
            await showBundle(p);
            await hit(button(p, `管理 ${name}`));
            await hit(p.locator(`#menu [data-mi=mdv-${action}]`));
          }
          const addNote = async (p, value, x = 115, y = 420) => {
            await hit(p.locator('[data-tool=ann]'));
            await point(p, x, y);
            const edit = p.locator('input.inline-edit');
            if (!mobile && !await edit.isVisible()) {
              await hit(p.locator('.ann').last());
              if (!await edit.isVisible()) await hit(p.locator('.ann').last());
            }
            await edit.fill(value);
            await edit.press('Enter');
            if (!/尺寸测试/.test(value)) await visible(note(p, value));
          };
          const chooserUpload = async (p, trigger, name, buffer) => {
            const chooser = p.waitForEvent('filechooser');
            await hit(trigger);
            await (await chooser).setFiles({ name, mimeType: 'application/json', buffer });
          };
          const rename = async (p, card, value) => {
            await hit(card.getByRole('button', { name: '改名', exact: true }));
            await p.getByLabel('新名称').fill(value);
            await hit(button(p, '保存名称'));
            await visible(p.getByRole('heading', { name: value, exact: true }));
          };
          let stage = '01-tour';
          let page;
          let readbackBrowser;
          try {
            const ctx = await context();
            page = await ctx.newPage();
            await go(page, app);
            await visible(page.locator('#tour-welcome[open]'));
            await shot(page, '01-welcome');
            await hit(page.locator('#tour-welcome [data-action=start]'));
            await visible(page.getByRole('dialog', { name: '项目，是你要做的一件事' }));
            await hit(button(page, '下一步'));
            await visible(page.getByRole('dialog', { name: '地图，是这件事的记忆' }));
            await hit(button(page, '下一步'));
            const step = n => visible(page.locator(`#practice-tour[data-step="${n}"]`));
            await step(1);
            let drag;
            if (mobile) {
              const cdp = await ctx.newCDPSession(page);
              const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
              drag = async (x, y, tx, ty) => {
                await touch('touchStart', [{ x, y }]);
                await touch('touchMove', [{ x: (x + tx) / 2, y: (y + ty) / 2 }]);
                await touch('touchMove', [{ x: tx, y: ty }]);
                await touch('touchEnd', []);
              };
            } else {
              await hit(page.locator('[data-tool=hand]'));
              drag = async (x, y, tx, ty) => {
                await page.mouse.move(x, y); await page.mouse.down();
                await page.mouse.move(tx, ty, { steps: 8 }); await page.mouse.up();
              };
            }
            await drag(65, 230, 115, 270);
            await step(2);
            await addNode(page, 85, 255);
            await step(3);
            await hit(page.locator('[data-tool=edge]'));
            const n2 = await page.locator('.node[data-id=n2]').boundingBox();
            const x = n2.x + n2.width / 2, y = n2.y + n2.height / 2;
            await drag(x, y, x + 92, y + 32);
            await step(4);
            await hit(page.locator('#panel [data-status=failed]'));
            await step(5);
            await hit(page.locator('#sync-label'));
            await visible(page.getByRole('heading', { name: '学会了，开始你的第一张地图' }));
            await shot(page, stage);
            const afterPractice = await ctx.newPage();
            await go(afterPractice, app);
            await visible(afterPractice.locator('#proj-name'));
            await expect(afterPractice.locator('.node[data-id=n2]')).toHaveCount(0);
            assert.equal(await afterPractice.evaluate(() => localStorage.getItem('live-dot-map:map') === null), true,
              'The practice map must not create a user draft');
            await afterPractice.close();
            const local = await (await context()).newPage();
            await go(local, app);
            await hit(button(local, '直接开始'));
            await expect(local.locator('#tour-welcome')).toHaveCount(0);
            await local.reload();
            await visible(local.locator('#map-btn'));
            await expect(local.locator('#tour-welcome')).toHaveCount(0);
            await shot(local, '01-skip');
            await hit(link(page, '登录并新建'));
            await visible(page.locator('#login-title'));

            stage = '02-auth';
            const guarded = await ctx.newPage();
            await go(guarded, maps);
            await visible(guarded.locator('#login-title'));
            await shot(guarded, '02-guest-redirect');
            await guarded.close();
            await go(page, register);
            await signUp(page, user);
            await visible(page.getByRole('heading', { name: '还没有云端地图' }));
            console.log(`${width} PASS 01-tour`);
            await hit(button(page, '退出'));
            await visible(page.locator('#login-title'));
            await go(page, register);
            assert.equal(await submit(page, 'register', user), 409);
            await visible(page.getByRole('alert').filter({ hasText: '该用户名已被注册' }));
            await shot(page, '02-duplicate');
            await go(page, login);
            assert.equal(await submit(page, 'login', user, `${password}x`), 401);
            await visible(page.getByRole('alert').filter({ hasText: '用户名或密码错误' }));
            await shot(page, '02-bad-password');
            await signIn(page);
            await mapsReady(page);
            await finish(page, stage);

            stage = '03-persistence';
            const initialAccount = await page.evaluate(async () => (await (await fetch('/api/auth/me')).json()).id);
            const createReply = response(page, 'POST', /^\/api\/maps$/, 201);
            await hit(button(page, '新建第一张地图'));
            assert.equal((await createReply).request().postDataJSON().expectedUserId, initialAccount);
            await saved(page);
            const mapUrl = page.url();
            const initialNodes = await page.locator('.node[data-id]').count();
            await addNode(page, 100, 280);
            await expect(page.locator('.node[data-id]')).toHaveCount(initialNodes + 1);
            await addNote(page, '跨浏览器核对标注');
            await saved(page);
            stage = 'u6-markdown-node';
            const nodeId = await page.locator('.node[data-id]').last().getAttribute('data-id');
            const openFresh = await page.evaluate(() => LiveDotCloud.version);
            await hit(page.locator('.node[data-id="' + nodeId + '"]'));
            await showDetails(page);
            await shot(page, 'u6-node-panel');
            if (mobile) await hit(markdownLink(page));
            else {
              await page.locator('.node[data-id="' + nodeId + '"]').click({ button:'right' });
              await hit(page.locator('#menu [data-mi=md]'));
            }
            await expect(editor(page)).toHaveValue(/^# 新节点\d+\n\n$/);
            await expect(bundleButton(page)).toBeVisible();
            await expect(bundleButton(page)).toHaveAttribute('aria-expanded', String(!mobile));
            await expect(page.locator('.mdv-openwrap')).toHaveCount(0);
            await hit(page.locator('.mdv-btn-save'));
            await backToDetails(page);
            assert.equal(await page.evaluate(() => LiveDotCloud.version), openFresh);

            await hit(markdownLink(page));
            const text = '# 演示节点正文\n\n**记录**：跨设备继续编辑。\n\n- <mark>优先确认</mark>\n- 前往下一步';
            await editor(page).fill(text);
            await shot(page, 'u6-editor');
            const oversized = '测'.repeat(700_000);
            await writeMarkdown(page, oversized, '超过 2 MiB');
            assert.equal(await editor(page).evaluate(el => el.value.length), oversized.length);
            assert.equal(await page.evaluate(id => S.nodes.find(n => n.id === id).markdownBody, nodeId), undefined);
            await editor(page).fill(text);
            const mdPut = response(page, 'PUT', mapApi, 200);
            await hit(page.locator('.mdv-btn-save'));
            await expect(page.locator('.mdv-status')).toContainText('已写入地图');
            assert.equal((await mdPut).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownBody, text);
            await saved(page);

            await editor(page).fill(text + '\n未保存内容');
            for (const selector of ['.mdv-close','#canvas-home','#canvas-account']){
              await hit(page.locator(selector));
              await hit(button(page, '继续编辑'));
              await expect(editor(page)).toHaveValue(text + '\n未保存内容');
            }
            const unload = page.waitForEvent('dialog', { timeout:5000 });
            const reload = page.reload().catch(() => null);
            const warning = await unload;
            assert.equal(warning.type(), 'beforeunload');
            await warning.dismiss();
            await reload;
            await expect(editor(page)).toHaveValue(text + '\n未保存内容');
            await editor(page).fill(text);
            await hit(button(page, '预览'));
            await expect(page.locator('.mdv-preview h1')).toHaveText('演示节点正文');
            await expect(page.locator('.mdv-preview mark')).toHaveText('优先确认');
            await shot(page, 'u6-preview');
            await hit(button(page, '编辑'));
            await editor(page).fill(`${text}\n<script>window.previewUnsafe=1</script>\n<img src=x onerror=window.previewUnsafe=1>\n[危险链接](javascript:window.previewUnsafe=1)\n![x" onerror="window.previewUnsafe=1](${base}/invalid.png)`);
            await hit(button(page, '预览'));
            await expect(page.locator('.mdv-preview')).toContainText('危险链接');
            await expect(page.locator('.mdv-preview :is(script,[onerror],[href^="javascript:"])')).toHaveCount(0);
            assert.equal(await page.evaluate(() => window.previewUnsafe), undefined);
            await hit(button(page, '编辑'));
            await editor(page).fill(text);
            await backToDetails(page);
            await showDetails(page);
            const undoPut = response(page, 'PUT', mapApi, 200);
            await page.keyboard.press('Control+z');
            assert.equal((await undoPut).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownBody, undefined);
            await saved(page);
            const redoPut = response(page, 'PUT', mapApi, 200);
            await page.keyboard.press('Control+y');
            assert.equal((await redoPut).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownBody, text);
            await saved(page);
            stage = 'u7-node-bundle';
            await openNodeMarkdown(page, nodeId);
            await showBundle(page);
            await expect(page.locator('.mdv-name')).toHaveCount(1);
            await expect(bundleFile(page, 'index.md')).toHaveAttribute('aria-current', 'true');
            await expect(page.locator('.mdv-act')).toHaveCount(0);
            if (mobile){
              for (const control of [bundleButton(page), button(page, '新建补充 Markdown'), bundleFile(page, 'index.md')]){
                const size = await control.boundingBox();
                assert.ok(size.width >= 44 && size.height >= 44);
              }
              assert.ok((await editor(page).boundingBox()).width >= 300);
            }
            await hit(button(page, '新建补充 Markdown'));
            const filename = page.getByRole('textbox', { name:'文件名', exact:true });
            const createDialog = page.getByRole('dialog', { name:'新建补充 Markdown' });
            for (const [value, error] of [[' ', '请输入文件名'], ['INDEX.MD', '主文档'], ['a/b', '非法字符'], ['<script>', '非法字符']]){
              await filename.fill(value);
              await hit(button(page, '新建'));
              await expect(createDialog).toContainText(error);
              await expect(page.locator('.mdv-name')).toHaveCount(1);
            }
            await filename.fill('会议笔记');
            await shot(page, 'u7-new');
            await hit(button(page, '新建'));
            await expect(editor(page)).toHaveValue('# 会议笔记\n\n');
            await saved(page);
            await hit(button(page, '新建补充 Markdown'));
            await filename.fill('会议笔记.MD');
            await hit(button(page, '新建'));
            await expect(createDialog).toContainText('已有同名文件');
            await hit(button(page, '取消'));
            const notesText = '# 会议笔记\n\n**决定**：先整理演示资料，再记录下一步。';
            const notesPut = response(page, 'PUT', mapApi, 200);
            await writeMarkdown(page, notesText, '已写入地图');
            assert.deepEqual((await notesPut).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownFiles,
              [{ name:'会议笔记.md', body:notesText }]);
            await saved(page);
            await editor(page).fill(notesText + '\n补记');
            const checklist = '演示验收清单与跨设备核对记录说明';
            await newBundleFile(page, checklist);
            const checklistText = '# 演示验收清单\n\n- 登录并建立地图\n- 保存资料并在另一浏览器查阅';
            await writeMarkdown(page, checklistText, '已写入地图');
            await saved(page);
            await showBundle(page);
            await expect(page.locator('.mdv-name')).toHaveText(['index.md · 主文档', '会议笔记.md', `${checklist}.md`]);
            await expect(bundleFile(page, `${checklist}.md`)).toHaveAttribute('aria-current', 'true');
            await shot(page, 'u7-list');
            await pickBundleFile(page, '会议笔记.md');
            await expect(editor(page)).toHaveValue(notesText + '\n补记');
            await shot(page, 'u7-switched');
            const unsafe = '<script>window.previewUnsafe=1</script>\n<img src=x onerror=window.previewUnsafe=1>';
            await editor(page).fill(unsafe);
            await hit(button(page, '预览'));
            await expect(page.locator('.mdv-preview')).toContainText('<script>');
            await expect(page.locator('.mdv-preview :is(script,[onerror])')).toHaveCount(0);
            await hit(button(page, '编辑'));
            await writeMarkdown(page, oversized, '超过 2 MiB');
            await showBundle(page);
            await hit(bundleFile(page, 'index.md'));
            await expect(page.locator('.mdv-status')).toContainText('超过 2 MiB');
            assert.equal(await editor(page).evaluate(el => el.value.length), oversized.length);
            await editor(page).fill(notesText + '\n补记');
            await manageBundleFile(page, '会议笔记.md', 'rename');
            await filename.fill('会议纪要');
            await hit(button(page, '重命名'));
            await expect(editor(page)).toHaveValue(notesText + '\n补记');
            await saved(page);
            await editor(page).fill(notesText + '\n改名后记录');
            for (const selector of ['.mdv-back-btn', '.mdv-close', '#canvas-home', '#canvas-account']){
              await hit(page.locator(selector));
              await hit(button(page, '继续编辑'));
              await expect(editor(page)).toHaveValue(notesText + '\n改名后记录');
            }
            const bundleUnload = page.waitForEvent('dialog', { timeout:5000 });
            const preventedReload = page.reload().catch(() => null);
            const bundleWarning = await bundleUnload;
            assert.equal(bundleWarning.type(), 'beforeunload');
            await bundleWarning.dismiss();
            await preventedReload;
            await expect(editor(page)).toHaveValue(notesText + '\n改名后记录');
            await manageBundleFile(page, '会议纪要.md', 'delete');
            await hit(page.getByRole('dialog', { name:'删除补充 Markdown' }).getByRole('button', { name:'删除', exact:true }));
            await expect(bundleFile(page, '会议纪要.md')).toHaveCount(0);
            await expect(editor(page)).toHaveValue(text);
            await saved(page);
            const bundleUndo = response(page, 'PUT', mapApi, 200);
            await hit(button(page, '撤销删除'));
            assert.ok((await bundleUndo).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownFiles
              .some(file => file.name === '会议纪要.md' && file.body === notesText + '\n改名后记录'));
            await saved(page);
            const bundleRedo = response(page, 'PUT', mapApi, 200);
            await page.keyboard.press('Control+y');
            assert.equal((await bundleRedo).request().postDataJSON().document.nodes.find(n => n.id === nodeId).markdownFiles.length, 1);
            await saved(page);
            const restoreBundle = response(page, 'PUT', mapApi, 200);
            await page.keyboard.press('Control+z');
            await restoreBundle;
            await saved(page);
            await openNodeMarkdown(page, nodeId);
            await pickBundleFile(page, '会议纪要.md');
            await expect(editor(page)).toHaveValue(notesText + '\n改名后记录');
            await backToDetails(page);
            await hit(page.locator('#map-btn'));
            const exportFile = page.waitForEvent('download');
            await hit(page.getByText('导出地图 (.json)', { exact:true }));
            const exportedMarkdown = JSON.parse(await readFile(await (await exportFile).path(), 'utf8'));
            assert.equal(exportedMarkdown.nodes.find(n => n.id === nodeId).markdownBody, text);
            assert.equal(exportedMarkdown.nodes.find(n => n.id === nodeId).markdownFiles.length, 2);

            stage = 'u6-markdown-edge';
            if (mobile && await markdownLink(page).isVisible()) await hit(page.locator('#panel-sheet-toggle'));
            const nodeBox = await page.locator('.node[data-id="' + nodeId + '"]').boundingBox();
            await hit(page.locator('[data-tool=edge]'));
            await drag(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2, 252, 237);
            await saved(page);
            await hit(page.locator('[data-tool=select]'));
            await showDetails(page);
            await hit(markdownLink(page));
            const edgeText = '# 方案验证\n\n保留测试记录。';
            await writeMarkdown(page, edgeText, '已写入地图');
            await saved(page);
            const edgeId = await page.evaluate(() => S.sel.id);
            const edgeSupplement = '# 方案补充\n\n先记录可验证的结果。';
            await newBundleFile(page, '验证.md');
            await writeMarkdown(page, edgeSupplement, '已写入地图');
            await saved(page);
            if (!mobile){
              await editor(page).fill(edgeSupplement + '\n未保存方案正文');
              await hit(page.locator('.node[data-id="' + nodeId + '"]'));
              await hit(button(page, '继续编辑'));
              await expect(editor(page)).toHaveValue(edgeSupplement + '\n未保存方案正文');
              await editor(page).fill(edgeSupplement);
            }
            await backToDetails(page);
            await page.reload();
            await saved(page);
            await visible(note(page, '跨浏览器核对标注'));
            await openNodeMarkdown(page, nodeId);
            await expect(editor(page)).toHaveValue(text);
            await pickBundleFile(page, '会议纪要.md');
            await expect(editor(page)).toHaveValue(notesText + '\n改名后记录');
            await pickBundleFile(page, `${checklist}.md`);
            await expect(editor(page)).toHaveValue(checklistText);
            await backToDetails(page);
            readbackBrowser = await chromium.launch({ channel:'msedge', timeout:10_000,
              args:['--host-resolver-rules=MAP preview.ldm.test 127.0.0.1, MAP * ~NOTFOUND',
                '--no-proxy-server', `--unsafely-treat-insecure-origin-as-secure=${base}`] });
            const clean = await (await context(readbackBrowser)).newPage();
            await go(clean, login);
            await signIn(clean);
            await mapsReady(clean);
            await hit(link(clean, '打开地图'));
            await saved(clean);
            await visible(note(clean, '跨浏览器核对标注'));
            await expect(clean.locator('.node[data-id]')).toHaveCount(initialNodes + 1);
            await openNodeMarkdown(clean, nodeId);
            await expect(editor(clean)).toHaveValue(text);
            await pickBundleFile(clean, '会议纪要.md');
            await expect(editor(clean)).toHaveValue(notesText + '\n改名后记录');
            await pickBundleFile(clean, `${checklist}.md`);
            await expect(editor(clean)).toHaveValue(checklistText);
            await pickBundleFile(clean, 'index.md');
            await hit(button(clean, '预览'));
            await expect(clean.locator('.mdv-preview h1')).toHaveText('演示节点正文');
            await backToDetails(clean);
            if (mobile && await markdownLink(clean).isVisible()) await hit(clean.locator('#panel-sheet-toggle'));
            await hit(clean.locator(`g.hit[data-edge="${edgeId}"]`));
            await showDetails(clean);
            await hit(markdownLink(clean));
            await expect(editor(clean)).toHaveValue(edgeText);
            await hit(button(clean, '预览'));
            await expect(clean.locator('.mdv-preview h1')).toHaveText('方案验证');
            await pickBundleFile(clean, '验证.md');
            await expect(clean.locator('.mdv-preview h1')).toHaveText('方案补充');
            await backToDetails(clean);
            await finish(clean, stage);
            await clean.context().close();

            stage = 'u6-markdown-draft';
            const guest = await (await context()).newPage();
            await go(guest, app);
            await hit(button(guest, '直接开始'));
            await addNode(guest, 105, 295);
            await showDetails(guest);
            await hit(markdownLink(guest));
            const draftText = '# 匿名正文\n\n刷新和登录后都可查看。';
            await writeMarkdown(guest, draftText, '已保存到此浏览器');
            const draftExtra = '# 匿名资料\n\n登录转存后保留补充文件。';
            await newBundleFile(guest, '匿名资料');
            await writeMarkdown(guest, draftExtra, '已保存到此浏览器');
            const guestNodeId = await guest.evaluate(() => S.nodes[0].id);
            await guest.reload();
            await openNodeMarkdown(guest, guestNodeId);
            await expect(editor(guest)).toHaveValue(draftText);
            await pickBundleFile(guest, '匿名资料.md');
            await expect(editor(guest)).toHaveValue(draftExtra);
            await backToDetails(guest);
            await hit(guest.locator('#canvas-account'));
            await hit(guest.locator('#status-popover .primary'));
            await guest.waitForURL(/\/cloud\/#\/login\?canvas=/);
            await signIn(guest);
            await guest.waitForURL(/\/app\.html\?cloud=/);
            await saved(guest);
            await openNodeMarkdown(guest, guestNodeId);
            await expect(editor(guest)).toHaveValue(draftText);
            await pickBundleFile(guest, '匿名资料.md');
            await expect(editor(guest)).toHaveValue(draftExtra);
            await backToDetails(guest);
            await go(guest, maps);
            const guestMap = guest.locator('.map-card').filter({ hasNot: guest.locator(`a[href="${new URL(mapUrl).pathname + new URL(mapUrl).search}"]`) });
            await hit(guestMap.getByRole('button', {name:'删除', exact:true}));
            await hit(button(guest, '确认删除'));
            await expect(guest.locator('.map-card')).toHaveCount(1);
            await guest.context().close();
            console.log(`${width} PASS ${stage}`);

            stage = '04-map-list';
            const list = await ctx.newPage();
            await go(list, maps);
            await rename(list, list.locator('.map-card').filter({ has: list.locator(`a[href="${new URL(mapUrl).pathname + new URL(mapUrl).search}"]`) }), 'I1 主地图');
            await hit(button(list, '新建地图'));
            await saved(list);
            await go(list, maps);
            await expect(list.locator('.map-card')).toHaveCount(2);
            const disposable = list.locator('.map-card').filter({ hasNotText: 'I1 主地图' });
            await hit(disposable.getByRole('button', { name: '删除', exact: true }));
            await hit(button(list, '确认删除'));
            await expect(list.locator('.map-card')).toHaveCount(1);
            await finish(list, stage);
            await list.close();

            stage = '05-conflict';
            await go(page, mapUrl);
            await saved(page);
            const second = await ctx.newPage();
            await go(second, mapUrl);
            await saved(second);
            await addNote(page, '第一页面改动', 130, 490);
            await saved(page);
            await openNodeMarkdown(second, nodeId);
            await pickBundleFile(second, '会议纪要.md');
            const conflictReply = response(second, 'PUT', mapApi, 409);
            const conflictText = '# 冲突正文\n\n保留在地图副本。';
            await writeMarkdown(second, conflictText, '已写入地图');
            await conflictReply;
            await backToDetails(second);
            await visible(second.locator('#cloud-bar[data-state=conflict]'));
            if (mobile && await markdownLink(second).isVisible()) await hit(second.locator('#panel-sheet-toggle'));
            await addNote(second, '第二页面改动', 145, 520);
            await noticeIsReachable(second);
            await shot(second, stage);
            const copyReply = response(second, 'POST', /^\/api\/maps$/, 201);
            await hit(button(second, '另存为新云端地图'));
            assert.equal((await copyReply).request().postDataJSON().expectedUserId, initialAccount);
            await expect(second).not.toHaveURL(mapUrl);
            await saved(second);
            await visible(note(second, '第二页面改动'));
            assert.equal(await second.evaluate(id => S.nodes.find(n => n.id === id).markdownFiles[0].body, nodeId), conflictText);
            await page.reload();
            await saved(page);
            await visible(note(page, '第一页面改动'));
            await expect(note(page, '第二页面改动')).toHaveCount(0);
            await second.close();
            console.log(`${width} PASS ${stage}`);

            stage = '06-recovery';
            await openNodeMarkdown(page, nodeId);
            await pickBundleFile(page, '会议纪要.md');
            const disconnectedText = '# 断网期间的资料';
            await ctx.setOffline(true);
            try {
              await writeMarkdown(page, disconnectedText, '已写入地图');
              await visible(page.locator('#cloud-bar[data-state=offline]'));
              await expect(editor(page)).toHaveValue(disconnectedText);
            } finally { await ctx.setOffline(false); }
            await saved(page, 35_000);
            await page.reload();
            await saved(page);
            await openNodeMarkdown(page, nodeId);
            await pickBundleFile(page, '会议纪要.md');
            await expect(editor(page)).toHaveValue(disconnectedText);
            await backToDetails(page);
            await stack.stopBackend();
            await openNodeMarkdown(page, nodeId);
            await pickBundleFile(page, '会议纪要.md');
            const unavailable = response(page, 'PUT', mapApi, 502);
            const offlineText = '# 离线期间的正文';
            await writeMarkdown(page, offlineText, '已写入地图');
            await unavailable;
            await backToDetails(page);
            if (mobile && await markdownLink(page).isVisible()) await hit(page.locator('#panel-sheet-toggle'));
            await addNote(page, '停机期间改动', 155, 555);
            await visible(page.locator('#cloud-bar[data-state=error],#cloud-bar[data-state=offline]'));
            await noticeIsReachable(page);
            await shot(page, '06-backend-down');
            await stack.startBackend();
            await saved(page, 35_000);
            await page.reload();
            await saved(page);
            await visible(note(page, '停机期间改动'));
            assert.equal(await page.evaluate(id => S.nodes.find(n => n.id === id).markdownFiles[0].body, nodeId), offlineText);
            stack.expire(user);
            const unauthorized = response(page, 'PUT', mapApi, 401);
            await addNote(page, '会话过期后改动', 160, 615);
            await unauthorized;
            await visible(page.locator('#cloud-bar[data-state=auth]'));
            await shot(page, '06-expired');
            await hit(button(page, '重新登录'));
            await signIn(page);
            await hit(button(page, '恢复暂存改动'));
            await saved(page);
            await visible(note(page, '会话过期后改动'));
            await page.reload();
            await saved(page);
            await visible(note(page, '会话过期后改动'));
            await finish(page, stage);

            stage = '07-account-isolation';
            const otherPage = await (await context()).newPage();
            await go(otherPage, register);
            await signUp(otherPage, other);
            await visible(otherPage.getByRole('heading', { name: '还没有云端地图' }));
            await hit(button(otherPage, '新建第一张地图'));
            await saved(otherPage);
            const otherUrl = otherPage.url();
            const missing = response(otherPage, 'GET', mapApi, 404);
            await go(otherPage, mapUrl);
            await missing;
            await visible(otherPage.getByRole('dialog', { name: '地图不存在', exact: true }));
            await shot(otherPage, stage);
            const reverse = response(page, 'GET', mapApi, 404);
            await go(page, otherUrl);
            await reverse;
            await visible(page.getByRole('dialog', { name: '地图不存在', exact: true }));
            await go(page, maps);
            await expect(page.locator('.map-card')).toHaveCount(2);
            await otherPage.context().close();
            console.log(`${width} PASS ${stage}`);

            stage = '08-local-import-export';
            const localMenu = async () => hit(local.locator('#map-btn'));
            await addNode(local, 100, 275);
            await addNote(local, '未登录本机标注');
            await local.waitForFunction(() => localStorage.getItem('live-dot-map:map')?.includes('未登录本机标注'),
              null, { timeout: 7000 });
            await local.reload();
            await visible(note(local, '未登录本机标注'));
            await localMenu();
            const downloaded = local.waitForEvent('download');
            await hit(local.getByText('导出地图 (.json)', { exact: true }));
            const exported = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'));
            assert.ok(exported.anns.some(n => n.text === '未登录本机标注'));
            await localMenu();
            await chooserUpload(local, local.getByText('导入地图 (.json)…', { exact: true }),
              'i1-local.json', Buffer.from(JSON.stringify({ ...exportedMarkdown, name: 'I1 导入本机地图' })));
            await visible(local.locator('#proj-name').filter({ hasText: 'I1 导入本机地图' }));
            assert.equal(await local.evaluate(id => S.nodes.find(n => n.id === id).markdownBody, nodeId), text);
            assert.deepEqual(await local.evaluate(id => S.nodes.find(n => n.id === id).markdownFiles, nodeId),
              exportedMarkdown.nodes.find(n => n.id === nodeId).markdownFiles);
            await finish(local, stage);

            stage = '09-large-map';
            const padding = 'x'.repeat(Math.floor(1.85 * 1024 * 1024));
            const large = { ...template, name: 'I1 大地图',
              nodes: [{ ...template.nodes[0], name: '大地图起点', fixturePayload: padding }] };
            const buffer = Buffer.from(JSON.stringify(large));
            assert.ok(buffer.length > 1024 * 1024 && buffer.length < 2 * 1024 * 1024);
            const start = performance.now();
            const imported = response(page, 'POST', /^\/api\/maps$/, 201);
            await chooserUpload(page, button(page, '导入 JSON'), 'i1-large.json', buffer);
            await imported;
            const importMs = Math.round(performance.now() - start);
            if (!page.url().includes('?cloud=')) {
              await hit(page.locator('.map-card').filter({ hasText: 'I1 大地图' }).getByRole('link', { name: '打开地图' }));
            }
            await saved(page);
            const largeUrl = page.url();
            const update = response(page, 'PUT', mapApi, 200);
            const editStart = performance.now();
            await addNote(page, '尺寸测试已保存');
            const updateResponse = await update;
            const savedBytes = updateResponse.request().postDataBuffer().length;
            assert.ok(savedBytes >= buffer.length && savedBytes < 2 * 1024 * 1024);
            await saved(page);
            const saveMs = Math.round(performance.now() - editStart);
            const reopenStart = performance.now();
            await page.reload();
            await saved(page);
            await visible(note(page, '尺寸测试已保存'));
            assert.equal(page.url(), largeUrl);
            assert.equal(JSON.parse(updateResponse.request().postData()).document.nodes[0].fixturePayload, padding);
            console.log(`${width} large importBytes=${buffer.length} saveRequestBytes=${savedBytes} importMs=${importMs} saveMs=${saveMs} reopenMs=${Math.round(performance.now() - reopenStart)}`);
            await finish(page, stage);

            stage = '10-cross-tab-logout';
            await go(page, mapUrl);
            await saved(page);
            const stale = await ctx.newPage();
            await go(stale, mapUrl);
            await saved(stale);
            const logoutList = await ctx.newPage();
            await go(logoutList, maps);
            await mapsReady(logoutList);
            await addNote(page, '退出测试的云端基线', 124, 678);
            await saved(page);
            await addNote(stale, '退出时丢弃的内容', 176, 720);
            await visible(stale.locator('#cloud-bar[data-state=conflict]'));
            const draftKey = await stale.evaluate(() => {
              const prefix = 'ldm-cloud-draft:v1:';
              const key = Object.keys(localStorage).find(k => k.startsWith(prefix));
              if (!key) return null;
              localStorage.setItem(`${prefix}unrelated:untouched`, '{"mapId":"untouched"}');
              return key;
            });
            assert.ok(draftKey, 'Conflict should persist a draft before logout');
            await hit(button(logoutList, '退出'));
            const dialog = logoutList.getByRole('dialog', { name: '有未保存的内容，确定退出吗？' });
            await expect(dialog).toContainText('1 张地图');
            await shot(logoutList, '10-logout-confirm');
            await hit(button(logoutList, '先不退出'));
            await expect(dialog).toBeHidden();
            assert.equal(await stale.evaluate(key => Boolean(localStorage.getItem(key)), draftKey), true);
            // Remove the persisted copy to exercise the still-dirty tab independently.
            await stale.evaluate(key => localStorage.removeItem(key), draftKey);
            await page.evaluate(() => {
              const fetchOriginal = window.fetch;
              const held = new Promise(resolve => { window.releaseSave = resolve; });
              window.fetch = async (url, options) => {
                const result = await fetchOriginal(url, options);
                if (options?.method !== 'PUT') return result;
                const text = await result.text();
                window.saveReplyHeld = true;
                await held;
                window.saveReplyReleased = true;
                return new Response(text, { status: result.status, headers: result.headers });
              };
            });
            await addNote(page, '退出前已到达云端', 170, 620);
            await page.waitForFunction(() => window.saveReplyHeld);
            await hit(button(logoutList, '退出'));
            await expect(dialog).toContainText('1 张地图');
            const logoutResponse = response(logoutList, 'POST', /^\/api\/auth\/logout$/, 204);
            await hit(button(logoutList, '清除暂存并退出'));
            await logoutResponse;
            await visible(logoutList.locator('#login-title'));
            await visible(stale.locator('#cloud-bar[data-state=auth]'));
            await visible(page.locator('#cloud-bar[data-state=auth]'));
            await page.evaluate(() => window.releaseSave());
            await page.waitForFunction(() => window.saveReplyReleased);
            await expect(page.locator('#cloud-bar')).toHaveAttribute('data-state', 'auth');
            await shot(stale, '10-logout-active-tab');
            const requests = [];
            stale.on('request', req => {
              if (mapApi.test(new URL(req.url()).pathname) && req.method() !== 'GET') requests.push(req.method());
            });
            const autoUploads = [];
            logoutList.on('request', req => {
              if (new URL(req.url()).pathname === '/api/maps' && req.method() === 'POST') autoUploads.push(req.method());
            });
            await go(logoutList, app);
            const directStart = button(logoutList, '直接开始');
            if (await directStart.isVisible()) await hit(directStart);
            assert.equal(await logoutList.evaluate(() => localStorage.getItem('live-dot-map:map')), null);
            await hit(logoutList.locator('#canvas-account'));
            await hit(logoutList.locator('#status-popover .primary'));
            await logoutList.waitForURL(/\/cloud\/#\/login\?canvas=/);
            await signIn(logoutList, other);
            await mapsReady(logoutList);
            await expect(logoutList.locator('.count-pill')).toHaveText('1 / 50');
            assert.deepEqual(autoUploads, []);
            await addNote(stale, '换账号后旧页面不保存', 210, 660);
            await openNodeMarkdown(stale, nodeId);
            await pickBundleFile(stale, '会议纪要.md');
            await writeMarkdown(stale, '# 换账号后的旧页正文', '当前地图无法编辑');
            await expect(editor(stale)).toHaveValue('# 换账号后的旧页正文');
            await hit(stale.locator('.mdv-close'));
            await hit(button(stale, '放弃并关闭'));
            await hit(button(logoutList, '退出'));
            await visible(logoutList.locator('#login-title'));
            assert.deepEqual(requests, []);
            const drafts = await stale.evaluate(key => [
              localStorage.getItem(key),
              localStorage.getItem('ldm-cloud-draft:v1:unrelated:untouched') !== null,
            ], draftKey);
            assert.deepEqual(drafts, [null, true]);
            await hit(button(stale, '重新登录'));
            await visible(stale.locator('#login-title'));
            await signIn(stale);
            await saved(stale);
            await expect(note(stale, '退出时丢弃的内容')).toHaveCount(0);
            const savedAfterLogin = response(stale, 'PUT', mapApi, 200);
            await addNote(stale, '同账号重登后保存', 200, 620);
            await savedAfterLogin;
            await saved(stale);
            await stale.reload();
            await saved(stale);
            await visible(note(stale, '同账号重登后保存'));
            await finish(stale, stage);
          } catch (error) {
            if (page) await shot(page, `${stage}-failed`).catch(() => {});
            console.error(`${width} FAIL ${stage}`);
            const message = String(error.message).replaceAll(password, '[redacted]');
            const location = error.stack?.split('\n').filter(line => /cloud-preview-real\.mjs:/.test(line)).slice(0, 3).join('\n');
            throw new Error(`${message}\n${location?.trim() ?? ''}`);
          } finally {
            try { await Promise.all(contexts.map(ctx => ctx.close())); }
            finally { await readbackBrowser?.close(); }
          }
        });
      }
    } finally {
      await browser.close();
    }
  } finally {
    await stack.close();
  }
});
