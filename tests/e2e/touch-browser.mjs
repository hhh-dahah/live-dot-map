import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
const app = await readFile(resolve(root, 'app.html'), 'utf8');
const doc = JSON.parse(await readFile(resolve(root, 'agent-kit/map.template.json'), 'utf8'));
doc.view = { x:2300, y:-1400, k:2 };
doc.nodes[0].x = 1200;
doc.nodes.push({ ...doc.nodes[0], id:'n2', num:'02', name:'\u7B2C\u4E8C\u4E2A\u8282\u70B9', x:1530, y:110 });
doc.counters.num = 3;
const base = 'http://127.0.0.1:53977';
const shotDir = process.env.U3_SCREENSHOTS;
if (shotDir) await mkdir(shotDir, { recursive:true });

const browser = await chromium.launch({ channel:'chrome', timeout:10000 });
const point = (x,y,id=0) => ({ x,y,id });
const sizes = [[390,844],[320,568],[844,390],[360,640]];
try {
  for (const [width,height] of sizes){
    const context = await browser.newContext({ viewport:{ width,height }, hasTouch:true, isMobile:true, serviceWorkers:'block' });
    try {
      await context.addInitScript(() => { window.__LIVEDOT_FORCE_ONLINE__ = true; });
      const page = await context.newPage();
      page.setDefaultTimeout(4000);
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      let saves = 0, version = 1, copies = 0;
      await page.route('**/*', async route => {
        const { pathname, origin } = new URL(route.request().url());
        if (origin !== base) return route.abort();
        if (pathname === '/app.html') return route.fulfill({ contentType:'text/html; charset=utf-8', body:app });
        if (pathname === '/api/auth/me') return route.fulfill({ json:{ id:'u1', username:'u3_test' } });
        if (pathname === '/api/maps' && route.request().method() === 'POST'){
          copies++;
          return route.fulfill({ json:{ id:'copy' } });
        }
        if (pathname === '/api/maps/copy') return route.fulfill({ json:{ id:'copy', name:'副本', version:1, document:doc } });
        if (pathname === '/api/maps/mobile'){
          if (route.request().method() !== 'GET'){
            saves++;
            version = 2;
            return route.fulfill({ status:409, json:{ error:{ code:'VERSION_CONFLICT', message:'test conflict' } } });
          }
          return route.fulfill({ json:{ id:'mobile', name:'\u624B\u673A\u5730\u56FE', version, document:doc } });
        }
        return route.fulfill({ status:404, body:'' });
      });
      const cdp = await context.newCDPSession(page);
      const dispatch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type,touchPoints });
      const tap = async (p) => {
        await dispatch('touchStart', p);
        await dispatch('touchEnd');
      };
      const drag = async (from, to) => {
        await dispatch('touchStart', from);
        await dispatch('touchMove', to);
        await dispatch('touchEnd');
      };
      const hold = async (p) => {
        await dispatch('touchStart', p);
        await page.locator('#menu.on').waitFor();
        await dispatch('touchEnd');
      };
      const hit = async (selector) => {
        const bb = await page.locator(selector).boundingBox();
        assert.ok(bb, selector + ' not visible');
        return point(bb.x+bb.width/2, bb.y+bb.height/2);
      };
      const state = () => page.evaluate(() => ({
        view:{ ...S.view }, nodes:S.nodes.map(({x,y,name}) => ({ x,y,name })), history:undoStack.length,
        selected:S.sel, status:document.querySelector('#sync-label').textContent,
      }));
      const visibleHit = async (selector) => page.locator(selector).evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.width>=44 && r.height>=44 && r.left>=0 && r.right<=innerWidth &&
          r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2));
      });
      const size = width+'x'+height;
      const shot = name => shotDir && page.screenshot({ path:resolve(shotDir, size+'-'+name+'.png'), animations:'disabled' });
      await page.goto(base+'/app.html?cloud=mobile');
      await page.waitForFunction(() => window.LiveDotCloud?.active && document.querySelector('#sync-label')?.textContent === '\u5DF2\u4FDD\u5B58');
      const before = await state();
      assert.notDeepEqual(before.view, doc.view);
      const fitted = await page.locator('#world .node').evaluateAll(nodes => {
        const top = document.querySelector('#topbar').getBoundingClientRect().bottom;
        const bottom = document.querySelector('#zoombar').getBoundingClientRect().top;
        return nodes.every(n => {
          const r=n.getBoundingClientRect();
          return r.left>=0 && r.right<=innerWidth && r.top>=top && r.bottom<=bottom;
        });
      });
      assert.ok(fitted, size+' initial phone fit');
      for (const selector of ['#sync-label','#proj-btn','#map-btn','#zoom-out','#zoom-val','#zoom-in','#more-btn','[data-tool="edge"]','[data-tool="ann"]']){
        assert.ok(await visibleHit(selector), size+' '+selector);
      }

      if (width === 390){
        const y=Math.round(height*.30);
        await drag(point(width-28,y),point(width-68,y+24));
        const pan = await state();
        assert.ok(Math.abs(pan.view.x-before.view.x+40)<.1);
        assert.ok(Math.abs(pan.view.y-before.view.y-24)<.1);
        const mid = point(135,y);
        await dispatch('touchStart', point(85,y),point(185,y,1));
        await dispatch('touchMove', point(65,y+26),point(225,y+26,1));
        await dispatch('touchEnd');
        const pinch = await state();
        assert.ok(Math.abs(pinch.view.k/pan.view.k-1.6)<.02);
        assert.ok(Math.abs(pinch.view.x+(mid.x-pan.view.x)*pinch.view.k/pan.view.k-145)<2);
        assert.ok(Math.abs(pinch.view.y+(mid.y-pan.view.y)*pinch.view.k/pan.view.k-y-26)<2);
        assert.equal(pinch.history, 0);
        await page.waitForTimeout(900);
        assert.equal(saves, 0);
        await page.evaluate(incoming => acceptMapDocument(incoming, 'cloud'), doc);
        assert.deepEqual((await state()).view, pinch.view);
        await tap(await hit('#zoom-val'));

        const p = await hit('.node[data-id=n1]');
        const left = (await page.locator('.node[data-id=n1]').boundingBox()).x;
        await dispatch('touchStart', p);
        await dispatch('touchMove', point(p.x+36,p.y-14));
        await page.waitForFunction(x => document.querySelector('.node[data-id=n1]').getBoundingClientRect().x > x+20, left);
        assert.deepEqual((await state()).nodes, before.nodes);
        await dispatch('touchStart', point(p.x+36,p.y-14),point(p.x+85,p.y-60,1));
        await page.waitForFunction(x => Math.abs(document.querySelector('.node[data-id=n1]').getBoundingClientRect().x-x)<1, left);
        await dispatch('touchEnd');
        assert.deepEqual((await state()).nodes,before.nodes);
        assert.equal((await state()).history,0);
        await dispatch('touchStart', p);
        await dispatch('touchMove', point(p.x+34,p.y+14));
        await dispatch('touchCancel');
        assert.deepEqual((await state()).nodes,before.nodes);
        assert.equal((await state()).history,0);
        assert.equal(await page.locator('#menu.on').count(),0);
        await dispatch('touchStart', p);
        await dispatch('touchMove', point(p.x+34,p.y));
        await page.waitForTimeout(550);
        assert.equal(await page.locator('#menu.on').count(),0);
        await dispatch('touchMove', point(-2,p.y));
        await dispatch('touchEnd');
        assert.deepEqual((await state()).nodes,before.nodes);
        await drag(p,point(p.x+20,p.y+20));
        const moved = await state();
        assert.ok(moved.nodes[0].x>before.nodes[0].x && moved.nodes[0].y>before.nodes[0].y);
        assert.equal(moved.history,1);
        await page.getByRole('button', { name:'状态：未保存', exact:true }).waitFor();
        assert.ok(await visibleHit('#sync-label'));
        await shot('unsaved');
      }
      const n1 = '.node[data-id=n1]';
      if (width !== 360){
        await tap(await hit(n1));
        await page.waitForFunction(() => S.sel?.id === 'n1' && document.querySelector('#panel').classList.contains('on'));
        assert.ok(await visibleHit('#panel-close'));
        assert.ok(await visibleHit('#panel-sheet-toggle'));
        await tap(await hit('#panel-sheet-toggle'));
        await page.locator('#panel.sheet-expanded').waitFor();
        assert.ok(await visibleHit('#panel-more'));
        for (const button of ['#panel-close','#panel-more']){
          const svg = await page.locator(`${button} svg`).boundingBox();
          assert.ok(svg && svg.width === 16 && svg.height === 16, size+' '+button+' glyph');
        }
        assert.ok(await visibleHit('#sync-label'));
        assert.equal(await page.locator('#panel-body [data-act=open-md]').innerText(), 'index.md');
        assert.doesNotMatch(await page.locator('#panel-body').innerText(), /\.live-dot-map/);
        await shot('canvas');
        await tap(await hit('#panel-sheet-toggle'));

        await hold(await hit(n1));
        assert.ok(await visibleHit('#menu [data-mi=rename]'));
        assert.equal(await page.locator('#menu [data-mi=md]').innerText(), '打开 Markdown');
        await shot('menu');
        await page.locator('#menu [data-mi=md]').tap();
        const editor = page.locator('.mdv-edit');
        await editor.fill('标记验证');
        await editor.evaluate(el => el.setSelectionRange(0, el.value.length));
        await page.locator('.mdv-btn-palette').tap();
        await page.locator('[data-palette=important]').tap();
        assert.equal(await editor.inputValue(), '<mark>标记验证</mark>');
        await tap(await hit('.mdv-back-btn'));
        await page.getByRole('button', { name:'放弃并返回', exact:true }).tap();
        await hold(await hit(n1));
        await tap(await hit('#menu [data-mi=rename]'));
        const input = page.locator('input.inline-edit');
        await input.waitFor();
        assert.ok(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize)>=16 && document.activeElement===el));
        await input.fill('\u89E6\u6478\u6539\u540D');
        await shot('edit');
        await page.keyboard.press('Enter');
        assert.equal((await state()).nodes[0].name,'\u89E6\u6478\u6539\u540D');
        if (width !== 390){
          await page.getByRole('button', { name:'状态：未保存', exact:true }).waitFor();
          assert.ok(await visibleHit('#sync-label'));
          await shot('unsaved');
        }

        await tap(await hit('[data-tool=node]'));
        await tap(point(width-26, Math.round(height*.54)));
        assert.equal((await state()).nodes.length,3);
        if (width !== 390){
          await tap(await hit('[data-tool=ann]'));
          await tap(await hit(n1));
          const annotation = page.locator('input.inline-edit');
          await annotation.waitFor();
          assert.ok(await annotation.evaluate(el => parseFloat(getComputedStyle(el).fontSize)>=16));
          const bottom = Math.round(height*.46);
          await page.evaluate(h => {
            Object.defineProperty(visualViewport, 'height', { configurable:true, value:h });
            visualViewport.dispatchEvent(new Event('resize'));
          }, bottom);
          const bounds = await annotation.boundingBox();
          assert.ok(bounds.y + bounds.height <= bottom, size+' annotation above keyboard');
          await page.evaluate(() => {
            delete visualViewport.height;
            visualViewport.dispatchEvent(new Event('resize'));
          });
          await annotation.fill('触屏标注');
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => S.anns.some(a => a.text === '触屏标注'));
          if (width===844){
            await tap(await hit('[data-quick=del]'));
            assert.equal((await state()).nodes.length,2);
          }
        }
      } else {
        await hold(await hit(n1));
        await tap(await hit('#menu [data-mi=rename]'));
        await page.locator('input.inline-edit').fill('\u89E6\u6478\u6539\u540D');
        await page.keyboard.press('Enter');
      }
      if (width!==844){
        await page.locator('#cloud-bar[data-state=conflict]').waitFor();
        await tap(await hit('#panel-sheet-toggle'));
        await page.locator('#panel.sheet-expanded').waitFor();
        const status = await state();
        assert.equal(status.status,'\u6709\u51B2\u7A81');
        assert.ok(await visibleHit('#sync-label'));
        assert.ok(await visibleHit('#cloud-bar .acts button:nth-child(1)'));
        assert.ok(await visibleHit('#cloud-bar .acts button:nth-child(2)'));
        assert.ok(await page.evaluate(() => {
          const bar = document.querySelector('#cloud-bar').getBoundingClientRect();
          const panel = document.querySelector('#panel');
          return bar.top >= document.querySelector('#topbar').getBoundingClientRect().bottom &&
            panel.classList.contains('on') && bar.bottom <= panel.getBoundingClientRect().top;
        }));
        await shot('conflict');
        if (width !== 320){
          const choice = width===390 ? 1 : 2;
          await tap(await hit(`#cloud-bar .acts button:nth-child(${choice})`));
          if (choice === 1) await page.locator('.ld-dialog').waitFor();
          else {
            await page.waitForURL('**/app.html?cloud=copy');
            assert.equal(copies,1);
          }
        }
      }
      if (width === 844){
        await page.evaluate(() => {
          select('node', S.nodes[0].id);
          const bar = document.querySelector('#zoombar').getBoundingClientRect();
          const node = S.nodes[0];
          S.view.x = bar.x + bar.width/2 - node.x*S.view.k;
          S.view.y = bar.y + bar.height/2 - node.y*S.view.k;
          applyView();
        });
        const clear = () => page.waitForFunction(() => {
          const { id } = S.sel;
          const n = document.querySelector(`.node[data-id="${CSS.escape(id)}"]`).getBoundingClientRect();
          const b = document.querySelector('#zoombar').getBoundingClientRect();
          return b.width >= 44 && (b.right <= n.left || b.left >= n.right || b.bottom <= n.top || b.top >= n.bottom);
        });
        await clear();
        await tap(await hit('#zoom-in'));
        await clear();
        await page.setViewportSize({width:390,height:844});
        await clear();
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
  console.log('CDP touch: pan pinch drag rollback long-press rename add pointercancel PASS; phone fit and conflict 390x844/360x640 PASS; layouts 390x844/320x568/844x390 PASS; detail SVG and selected-node zoom clearance PASS');
} finally { await browser.close(); }
