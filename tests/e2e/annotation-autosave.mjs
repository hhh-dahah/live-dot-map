import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from '@playwright/test';

test('annotation text saves without a subsequent drag', { timeout:25_000 }, async () => {
  const base = 'http://127.0.0.1:53978';
  const app = await readFile(new URL('../../app.html', import.meta.url), 'utf8');
  let document = JSON.parse(await readFile(new URL('../../agent-kit/map.template.json', import.meta.url), 'utf8'));
  let version = 1;
  const browser = await chromium.launch({ channel:'chrome', timeout:5000 });
  try {
    const page = await browser.newPage({ serviceWorkers:'block' });
    page.setDefaultTimeout(4000);
    await page.route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url());
      if (origin !== base) return route.abort();
      if (pathname === '/app.html') return route.fulfill({ contentType:'text/html; charset=utf-8', body:app });
      if (pathname === '/api/auth/me') return route.fulfill({ json:{ id:'u1' } });
      if (pathname === '/api/maps/ann'){
        if (route.request().method() === 'PUT'){
          ({ document } = route.request().postDataJSON());
          return route.fulfill({ json:{ version:++version } });
        }
        return route.fulfill({ json:{ id:'ann', title:'Annotation test', version, document } });
      }
      return route.fulfill({ status:404, body:'' });
    });
    const saved = () => page.getByRole('button', { name:'状态：已保存', exact:true }).waitFor();
    await page.goto(base+'/app.html?cloud=ann');
    await saved();
    await page.locator('#zoom-val').click();
    await page.locator('.node[data-id=n1]').click();
    await page.locator('#panel [data-act=add-ann]').click();
    await saved();
    const edit = page.locator('input.inline-edit');
    await edit.fill('节点标注已改字');
    await edit.press('Enter');
    await saved();
    assert.equal(document.anns[0].text, '节点标注已改字');

    await page.locator('[data-tool=ann]').click();
    await page.mouse.click(280, 410);
    await saved();
    if (!await edit.count()){
      const note = page.locator('.ann[data-ann=a2]');
      await note.click();
      await note.click();
    }
    await edit.fill('画布标注已改字');
    await edit.press('Enter');
    await saved();
    assert.equal(document.anns[1].text, '画布标注已改字');
    await page.reload();
    await saved();
    assert.equal(await page.locator('.ann[data-ann=a2]').innerText(), '画布标注已改字');
  } finally {
    await browser.close();
  }
});
