import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('EdgeOne rejects an outdated published worker even when app.html matches', async t => {
  const root = await mkdtemp(fileURLToPath(new URL('../../node_modules/.edgeone-test-', import.meta.url)));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, '.deploy/cloud'), { recursive: true });
  await mkdir(join(root, 'scripts'));
  const script = join(root, 'scripts/edgeone-build.mjs');
  await copyFile(new URL('../../scripts/edgeone-build.mjs', import.meta.url), script);
  await Promise.all(Object.entries({
    'app.html': 'same canvas',
    '.deploy/app.html': 'same canvas',
    '.deploy/cloud/index.html': 'cloud',
    'sw.js': 'current worker',
    '.deploy/sw.js': 'outdated worker',
  }).map(([file, body]) => writeFile(join(root, file), body)));
  const run = () => spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 5000 });
  const stale = run();
  assert.equal(stale.status, 1, stale.stdout || stale.stderr);
  assert.match(stale.stderr, /sw\.js differs from root sw\.js/);
  await copyFile(join(root, 'sw.js'), join(root, '.deploy/sw.js'));
  const current = run();
  assert.equal(current.status, 0, current.stderr);
});
