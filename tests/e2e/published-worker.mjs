import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';

const deploy = new URL('../../.deploy/', import.meta.url);
const v8 = await readFile(new URL('windows-installer/payload/sw.js', deploy));
const published = await readFile(new URL('sw.js', deploy));
const protectedPaths = ['/api', '/api/auth/me', '/cloud', '/cloud/'];
const screenshots = process.env.A3_SW_SCREENSHOTS;

test('installed v8 upgrades to the published worker without retaining private responses', { timeout: 35_000 }, async t => {
  let upgraded = false;
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('Cache-Control', 'no-store');
    if (path === '/sw.js') {
      res.setHeader('Content-Type', 'text/javascript');
      return res.end(upgraded ? published : v8);
    }
    if (protectedPaths.includes(path)) {
      return res.end(req.headers.cookie === 'fixture_session=signed-in' ? 'signed-in response' : 'current response');
    }
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>Published worker fixture</title><link rel="icon" href="data:,">');
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome', timeout: 10_000 });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => undefined));
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.context().addCookies([{ name: 'fixture_session', value: 'signed-in', url: origin, httpOnly: true }]);
  const fetchBody = path => page.evaluate(async path => (await fetch(path, { cache: 'no-store' })).text(), path);
  assert.equal(await fetchBody('/api/auth/me'), 'signed-in response');
  await expect.poll(() => page.evaluate(async () =>
    (await caches.match('/api/auth/me', { cacheName: 'live-dot-map-v8' }))?.text(),
  ), { timeout: 5000 }).toBe('signed-in response');
  console.log('v8 cached the signed-in fixture response');

  await page.context().clearCookies();
  upgraded = true;
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    window.workerChanged = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { window.workerChanged = true; }, { once:true });
    await registration.update();
  });
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    const keys = await caches.keys();
    return window.workerChanged && navigator.serviceWorker.controller?.state === 'activated' && keys.includes('live-dot-map-v11')
      && !keys.includes('live-dot-map-v8');
  }), { timeout:10_000 }).toBe(true);
  assert.deepEqual(await page.evaluate(() => caches.keys()), ['live-dot-map-v11']);
  for (const path of protectedPaths) assert.equal(await fetchBody(path), 'current response');
  assert.deepEqual(await page.evaluate(async paths => {
    const cache = await caches.open('live-dot-map-v11');
    const matches = await Promise.all(paths.map(path => cache.match(path)));
    return matches.map(Boolean);
  }, protectedPaths), [false, false, false, false]);
  await page.evaluate(async paths => {
    const cache = await caches.open('live-dot-map-v11');
    await Promise.all(paths.map(path => cache.put(path, new Response('stale response'))));
  }, protectedPaths);
  for (const path of protectedPaths) assert.equal(await fetchBody(path), 'current response');
  await page.setContent('<h1>Published worker v11</h1><p>v8 cache removed. API and cloud requests bypass Cache Storage.</p>');
  if (screenshots) {
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: join(screenshots, 'worker-v8-to-v11.png'), timeout: 5000 });
  }
});
