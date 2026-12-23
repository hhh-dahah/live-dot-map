import test from 'node:test';
import assert from 'node:assert/strict';
import { completeCanvasAuth, draftIdentity, readCanvasAuth, rememberAnonymousCanvasDraft, startCanvasAuth, takeCanvasAuthError } from '../../src/web/canvas-auth.mjs';

test('a browser without Web Locks keeps the draft and does not create a cloud map', async (t) => {
  function storage() {
    const items = new Map();
    return {
      getItem: key => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, String(value)),
      removeItem: key => items.delete(key),
    };
  }
  for (const [name, value] of Object.entries({ sessionStorage: storage(), localStorage: storage(), navigator: {} })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const record = { metadata: { writerId: 'test', writeSeq: 1 }, hash: 'test-hash' };
  rememberAnonymousCanvasDraft(draftIdentity(record));
  const url = startCanvasAuth(record);
  const token = new URLSearchParams(url.split('?')[1]).get('canvas');
  const draftKey = 'live-dot-map:map';
  localStorage.setItem(draftKey, 'local content');
  assert.ok(readCanvasAuth(token));

  assert.equal(await completeCanvasAuth(token, () => assert.fail('unexpected create'), 'test-user'), null);
  assert.equal(readCanvasAuth(token), null);
  assert.equal(localStorage.getItem(draftKey), 'local content');
  assert.match(takeCanvasAuthError('test-user'), /请手动保存.*本地内容已保留/);
});
