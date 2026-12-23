import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

const base = 'http://127.0.0.1:53854';
const app = await readFile(new URL('../../app.html', import.meta.url), 'utf8');
const doc = JSON.parse(await readFile(new URL('../../agent-kit/map.template.json', import.meta.url), 'utf8'));
const shots = process.env.G1_SCREENSHOTS;
const videoDir = process.env.G1_VIDEO_TEMP;
const projectTitle = '项目，是你要做的一件事';
const mapTitle = '地图，是这件事的记忆';
if (shots) await mkdir(shots, { recursive:true });
const responseFor = (route, signedIn) => {
  const { pathname, origin } = new URL(route.request().url());
  if (origin !== base) return route.abort();
  if (pathname === '/app.html') return route.fulfill({ contentType:'text/html; charset=utf-8', body:app });
  if (pathname === '/cloud/') return route.fulfill({ contentType:'text/html', body:'<title>我的地图</title>' });
  if (pathname === '/api/auth/me') return route.fulfill({ status:signedIn ? 200 : 401, json:{ id:'u1', username:'g1' } });
  if (pathname === '/api/maps/existing') return route.fulfill({ json:{ id:'existing', name:'原有地图', version:1, document:doc } });
  return route.fulfill({ status:404, body:'' });
};
async function openContext(browser, touch, record = false){
  const viewport = touch ? {width:390,height:844} : {width:1440,height:900};
  const ctx = await browser.newContext({
    viewport, hasTouch:touch, isMobile:touch, serviceWorkers:'block',
    ...(record && videoDir ? {recordVideo:{dir:videoDir,size:viewport}} : {}),
  });
  ctx.setDefaultTimeout(4000);
  ctx.setDefaultNavigationTimeout(6000);
  await ctx.addInitScript(() => {
    window.__LIVEDOT_FORCE_ONLINE__ = true;
    window.draftAccesses = [];
    if (new URLSearchParams(location.search).get('tour') === '1'){
      for (const method of ['getItem','setItem','removeItem']){
        const original = Storage.prototype[method];
        Storage.prototype[method] = function(key,...args){
          if (key !== 'dotmap-tour-seen:v1') window.draftAccesses.push([method,key]);
          return original.call(this,key,...args);
        };
      }
    }
  });
  const requests = [];
  await ctx.route('**/*', route => {
    if (new URL(route.request().url()).pathname.startsWith('/api/')) requests.push([route.request().method(),new URL(route.request().url()).pathname]);
    return responseFor(route, !touch);
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return {ctx,page,viewport,errors,requests};
}

for (const touch of [false,true]){
  test(`two concepts and five real steps with ${touch ? 'CDP touch' : 'mouse'}`, {timeout:40_000}, async () => {
    const browser = await chromium.launch({channel:'chrome',timeout:5000});
    try {
      const {ctx,page,viewport,errors,requests} = await openContext(browser,touch,true);
      const cdp = touch && await ctx.newCDPSession(page);
      const pt = (x,y) => ({x,y});
      const point = async locator => {
        await locator.waitFor();
        const r = await locator.boundingBox();
        assert.ok(r);
        return pt(r.x+r.width/2,r.y+r.height/2);
      };
      const send = (type,...touchPoints) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
      const click = async locator => {
        if (!touch) return locator.click();
        const p = await point(locator);
        assert.ok(await locator.evaluate((el,{x,y}) => el.contains(document.elementFromPoint(x,y)),p),`target blocked: ${locator}`);
        await send('touchStart',p); await send('touchEnd');
      };
      const drag = async (from,to) => {
        if (touch){
          await send('touchStart',from);
          await send('touchMove',pt((from.x+to.x)/2,(from.y+to.y)/2));
          await send('touchMove',to); await send('touchEnd');
        } else {
          await page.mouse.move(from.x,from.y); await page.mouse.down();
          await page.mouse.move(to.x,to.y,{steps:8}); await page.mouse.up();
        }
      };
      const shot = async name => {
        if (!shots) return;
        await page.screenshot({path:resolve(shots,`${viewport.width}x${viewport.height}-${name}.png`)});
        if (videoDir) await page.waitForTimeout(650);
      };
      const step = n => page.locator(`#practice-tour[data-step="${n}"]`).waitFor();
      await page.goto(base+'/app.html');
      await page.locator('#tour-welcome[open]').waitFor();
      const welcome = await page.locator('#tour-welcome').boundingBox();
      assert.ok(Math.abs(welcome.x+welcome.width/2-viewport.width/2)<2 && Math.abs(welcome.y+welcome.height/2-viewport.height/2)<2);
      if (shots) await page.waitForFunction(() => document.querySelector('#tour-welcome path').getAnimations()[0]?.currentTime >= 2150);
      await shot('00-welcome');
      assert.deepEqual(requests.splice(0), [['GET', '/api/auth/me']]);
      await click(page.locator('#tour-welcome [data-action=start]'));
      const concept = page.getByRole('dialog');
      const next = concept.getByRole('button', {name:'下一步'});
      const back = concept.getByRole('button', {name:'上一步'});
      await concept.getByRole('heading', {name:projectTitle}).waitFor();
      assert.equal(await back.isDisabled(),true);
      assert.equal(await page.locator('#canvas-home').count(),0);
      await shot('00-project');
      await click(next);
      await concept.getByRole('heading', {name:mapTitle}).waitFor();
      await shot('00-map');
      await click(back);
      await concept.getByRole('heading', {name:projectTitle}).waitFor();
      await click(next);
      await click(next);
      await step(1);
      await shot('01-pan');
      if (!touch) await click(page.locator('[data-tool=hand]'));
      const view = await page.evaluate(() => ({...S.view}));
      await drag(pt(65,230),pt(115,270));
      await step(2);
      assert.notDeepEqual(await page.evaluate(() => S.view),view);
      await shot('02-node');
      await click(page.locator('[data-tool=node]'));
      if (touch){ await send('touchStart',pt(85,255)); await send('touchEnd'); }
      else await page.mouse.click(85,255);
      await step(3);
      assert.equal(await page.evaluate(() => S.nodes.length),2);
      await click(page.locator('[data-tool=edge]'));
      await shot('03-line');
      const from = await point(page.locator('.node[data-id=n2]'));
      await drag(from,pt(from.x+92,from.y+32));
      await step(4);
      assert.equal(await page.evaluate(() => S.edges[1].from),'n2');
      await shot('04-status');
      await click(page.locator('#panel [data-status=failed]'));
      await step(5);
      assert.equal(await page.evaluate(() => S.edges[1].status),'failed');
      await shot('05-save');
      await click(page.locator('#sync-label'));
      await page.getByRole('heading',{name:'学会了，开始你的第一张地图'}).waitFor();
      await page.getByRole('link',{name:touch ? '登录并新建' : '新建地图'}).waitFor();
      await shot('06-done');
      await page.goto(base+'/app.html?tour=1&next=%2Fcloud%2F%23%2Fmaps');
      await click(concept.getByRole('button', {name:'跳过'}));
      await step(1);
      await click(page.getByRole('button', {name:'退出练习'}));
      await page.waitForURL(base+'/cloud/#/maps');
      assert.deepEqual(requests,[['GET','/api/auth/me']]);
      assert.deepEqual(await page.evaluate(() => window.draftAccesses),[]);
      assert.deepEqual(errors,[]);
      const video = page.video();
      await ctx.close();
      if (video) await video.saveAs(resolve(videoDir,touch ? 'mobile.webm' : 'desktop.webm'));
    } finally { await browser.close(); }
  });
}

test('practice exit, replay, refresh, rotation, keyboard, skips and storage isolation', {timeout:40_000}, async () => {
  const browser = await chromium.launch({channel:'chrome',timeout:5000});
  try {
    const {ctx,page,requests,errors} = await openContext(browser,true);
    const step = n => page.locator(`#practice-tour[data-step="${n}"]`).waitFor();
    await page.goto(base+'/app.html');
    await page.getByRole('button',{name:'直接开始'}).click();
    await page.locator('#tour-welcome').waitFor({state:'detached'});
    await page.reload();
    await page.waitForFunction(() => window.LiveDotLocalDraft);
    assert.equal(await page.locator('#tour-welcome').count(),0);
    await page.locator('#more-btn').click();
    const popup = ctx.waitForEvent('page');
    await page.getByText('新手引导',{exact:true}).click();
    const replay = await popup;
    await replay.getByRole('dialog',{name:projectTitle}).waitFor();
    await replay.getByRole('button',{name:'下一步'}).press('Enter');
    await replay.getByRole('dialog',{name:mapTitle}).waitFor();
    await replay.keyboard.press('Escape');
    await replay.waitForURL(base+'/app.html');
    await replay.close();
    await page.locator('[data-tool=node]').click();
    await page.mouse.click(110,220);
    await page.waitForFunction(() => localStorage.getItem('live-dot-map:map'));
    const draft = await page.evaluate(() => localStorage.getItem('live-dot-map:map'));
    const originalHistory = await page.evaluate(() => undoStack.length);
    const other = await ctx.newPage();
    other.on('pageerror',error => errors.push(error.message));
    await other.goto(base+'/app.html?tour=1&cloud=existing&token=ignore&next=%2Fapp.html');
    const skip = other.getByRole('button',{name:'跳过',exact:true});
    const otherStep = n => other.locator(`#practice-tour[data-step="${n}"]`).waitFor();
    await other.getByRole('dialog',{name:projectTitle}).waitFor();
    assert.equal(await other.evaluate(() => document.activeElement.id),'tour-concept-title');
    await other.keyboard.press('Tab');
    assert.ok(await other.evaluate(() => document.activeElement.closest('#tour-concept')));
    await skip.click();
    await otherStep(1);
    await other.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await other.locator('.tour-pointer').evaluate(el => getComputedStyle(el).animationName),'none');
    await other.evaluate(doc => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([JSON.stringify({...doc,name:'Original map'})],'map.json'));
      document.querySelector('#viewport').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
    },doc);
    assert.equal(await other.evaluate(() => S.name),'练习地图');
    await other.keyboard.press('Tab');
    assert.ok(await other.evaluate(() => !document.activeElement.closest('[inert]') && document.activeElement !== document.body));
    await skip.press('Enter'); await otherStep(2);
    await other.getByRole('button',{name:'上一步'}).click(); await otherStep(1);
    await skip.click(); await otherStep(2);
    await other.reload();
    await other.getByRole('dialog',{name:projectTitle}).waitFor();
    await skip.click(); await otherStep(1);
    await skip.click(); await otherStep(2);
    await skip.click(); await otherStep(3);
    await other.locator('[data-tool=edge]').click();
    await other.setViewportSize({width:844,height:390});
    await other.waitForFunction(() => {
      const r = document.querySelector('.tour-outline').getBoundingClientRect();
      const n = document.querySelector('.node[data-id=n1]').getBoundingClientRect();
      const c = document.querySelector('.tour-step').getBoundingClientRect();
      return r.width > 0 && Math.abs(r.left - n.left + 5) < 2 && n.bottom < c.top;
    });
    await skip.click(); await otherStep(4);
    await skip.click(); await otherStep(5);
    await skip.click();
    await other.getByRole('heading',{name:'学会了，开始你的第一张地图'}).waitFor();
    assert.deepEqual(await other.evaluate(() => window.draftAccesses),[]);
    await other.keyboard.press('Escape');
    await other.waitForURL(base+'/app.html');
    assert.equal(await page.evaluate(() => localStorage.getItem('live-dot-map:map')),draft);
    assert.equal(await page.evaluate(() => undoStack.length),originalHistory);
    await page.goto(base+'/app.html?tour=1&next='+encodeURIComponent('//example.test'));
    await page.getByRole('button',{name:'跳过',exact:true}).click();
    await step(1);
    const assist = page.getByRole('button',{name:'帮我做这一步'});
    assert.equal(await assist.isVisible(),false);
    const beforePan = await page.evaluate(() => S.view.x);
    await assist.waitFor({state:'visible',timeout:8500});
    await assist.press('Enter');
    await step(2);
    assert.ok(await page.evaluate(() => S.view.x) > beforePan);
    await page.getByRole('button',{name:'跳过',exact:true}).click();
    await step(3);
    const node = await page.locator('.node[data-id=n1]').boundingBox();
    assert.ok(node);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:node.x+node.width/2,y:node.y+node.height/2}]});
    const addEdge = page.locator('#menu.on [data-mi=add-edge]');
    await addEdge.waitFor();
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await addEdge.tap();
    await step(4);
    assert.equal(await page.evaluate(() => S.edges.length),2);
    await page.keyboard.press('Escape');
    await page.waitForURL(base+'/cloud/#/maps');
    await page.route('**/api/auth/me', route => responseFor(route,true));
    await page.goto(base+'/app.html?cloud=existing');
    await page.waitForFunction(() => window.LiveDotCloud?.active);
    assert.equal(await page.locator('#tour-welcome,#practice-tour,#first-map-guide.on').count(),0);
    assert.deepEqual(requests.filter(([method]) => method !== 'GET'),[]);
    assert.deepEqual(errors,[]);
    await ctx.close();
  } finally { await browser.close(); }
});

test('canvas home is available only online outside practice', {timeout:25_000}, async () => {
  const browser = await chromium.launch({channel:'chrome',timeout:5000});
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    page.setDefaultTimeout(4000);
    page.setDefaultNavigationTimeout(6000);
    await page.route(base+'/**', route => route.request().url() === base+'/'
      ? route.fulfill({contentType:'text/html',body:'<title>首页</title>'})
      : responseFor(route,false));
    const home = page.getByRole('link',{name:'首页',exact:true});
    await page.goto(base+'/app.html?blank=1');
    assert.equal(await page.locator('#canvas-home').count(),0);
    await page.goto(new URL('../../app.html?blank=1',import.meta.url).href);
    assert.equal(await page.locator('#canvas-home').count(),0);
    await page.addInitScript(() => {
      window.__LIVEDOT_FORCE_ONLINE__ = true;
      localStorage.setItem('dotmap-tour-seen:v1','1');
    });
    await page.goto(base+'/app.html?blank=1');
    await home.click();
    await page.waitForURL(base+'/');
    await page.goto(base+'/app.html?tour=1');
    await page.getByRole('dialog',{name:projectTitle}).waitFor();
    assert.equal(await page.locator('#canvas-home').count(),0);
  } finally { await browser.close(); }
});
