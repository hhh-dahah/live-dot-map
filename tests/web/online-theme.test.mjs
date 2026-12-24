import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const boot = await readFile(new URL('../../src/web/app/main/12-boot.js', import.meta.url), 'utf8');
const initialization = boot.match(/const CanvasAccount = \(\(\) => \{([\s\S]*?)  let signedIn/)[1];
const canvas = await readFile(new URL('../../src/web/app/styles/01-base.css', import.meta.url), 'utf8');
const online = await readFile(new URL('../../src/web/app/styles/08-online.css', import.meta.url), 'utf8');
const cloud = await readFile(new URL('../../src/cloud-web/src/styles.css', import.meta.url), 'utf8');

test('在线画布继承本地淡紫，云端页面使用原有紫色令牌', () => {
  assert.match(canvas, /--accent:\s*oklch\(54% 0\.16 286\)/);
  assert.match(canvas, /--accent-soft:\s*oklch\(91% 0\.035 288\)/);
  assert.match(online, /#canvas-account\s*\{\s*background:var\(--accent-soft\);color:var\(--accent\)/);
  assert.doesNotMatch(online, /--[\w-]+\s*:/);
  assert.match(cloud, /--bg:\s*#fdfdfb\b/);
  assert.match(cloud, /--accent:\s*#6965db\b/);
  assert.match(cloud, /--accent-soft:\s*#ebeaff\b/);
});

test('在线样式的选择器都限定在 online-mode', () => {
  for (const [, rule] of online.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const selectors = rule.replace(/:is\([^)]*\)/g, '*').split(',');
    for (const selector of selectors) assert.match(selector.trim(), /^\.online-mode\s/);
  }
});

test('本地与练习模式均不启用 online-mode', () => {
  for (const [online, cloud, practiceMode, expected] of [
    [false, false, false, false],
    [true, false, false, true],
    [false, true, false, true],
    [true, true, false, true],
    [true, false, true, false],
    [false, true, true, false],
    [true, true, true, false],
  ]) {
    let actual;
    runInNewContext(initialization, {
      practiceMode,
      window: { LiveDotEnv: { isOnline: () => online }, LiveDotCloud: { isCloudEntry: () => cloud } },
      document: { documentElement: { classList: { toggle(name, enabled) {
        assert.equal(name, 'online-mode');
        actual = enabled;
      } } } },
    });
    assert.equal(actual, expected, JSON.stringify({ online, cloud, practiceMode }));
  }
});
