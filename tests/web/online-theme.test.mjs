import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const boot = await readFile(new URL('../../src/web/app/main/12-boot.js', import.meta.url), 'utf8');
const initialization = boot.match(/const CanvasAccount = \(\(\) => \{([\s\S]*?)  let signedIn/)[1];

test('蓝白主题只用于线上和云端地图，本地与练习模式保持原样', () => {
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
