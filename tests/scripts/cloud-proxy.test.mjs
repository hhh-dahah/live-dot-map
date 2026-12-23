import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import onRequest from '../../cloud-functions/api/[[default]].js';
import {
  forwardApiRequest,
  MAX_REQUEST_BODY_BYTES,
  MAX_RESPONSE_BODY_BYTES,
  DEFAULT_TIMEOUT_MS,
} from '../../cloud-functions/api/_proxy.js';
import {
  createCloudDevServer,
  resolveStaticFile,
} from '../../scripts/cloud-dev.mjs';

const TEST_SECRET = 'test-proxy-secret-0123456789abcdef0123456789';

function createMockBackend(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('响应体超时、中途断开与超限时，函数和本地转发均完整返回 502', { timeout: 10_000 }, async (t) => {
  assert.equal(DEFAULT_TIMEOUT_MS, 55_000);
  const backend = await createMockBackend((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'x-upstream': 'discard' });
    res.write('{"value":"');
    if (req.url.endsWith('/cut')) setTimeout(() => res.destroy(), 20);
    if (req.url.endsWith('/large')) res.end(Buffer.alloc(MAX_RESPONSE_BODY_BYTES));
  });
  t.after(() => { backend.server.closeAllConnections(); return backend.close(); });
  const env = { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET };
  const timeoutMs = 500;
  const dev = createCloudDevServer({ staticDir: import.meta.dirname, env, timeoutMs });
  await new Promise((resolve, reject) => {
    dev.once('error', reject);
    dev.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    dev.close(resolve);
    dev.closeAllConnections();
  }));
  for (const scenario of ['slow', 'cut', 'large']) {
    const path = '/api/' + scenario;
    const [direct, local] = await Promise.all([
      forwardApiRequest({ request: new Request('http://localhost' + path), env }, { timeoutMs }),
      fetch('http://127.0.0.1:' + dev.address().port + path, { signal: AbortSignal.timeout(2500) }),
    ]);
    for (const resp of [direct, local]) {
      assert.equal(resp.status, 502, scenario);
      assert.equal(resp.headers.get('cache-control'), 'no-store');
      assert.equal(resp.headers.get('x-upstream'), null);
      assert.equal((await resp.json()).error.code, 'BACKEND_UNAVAILABLE');
    }
  }
});

function sendRawHttpRequest(port, rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: rawPath, method },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('转发状态码、查询串、方法、响应体，只保留会话 Set-Cookie', async (t) => {
  const backend = await createMockBackend(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');

    res.statusCode = 409;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('set-cookie', [
      'ldm_session=tok123; HttpOnly; SameSite=Lax; Path=/',
      'ldm_extra=val456; Path=/; Max-Age=60',
    ]);
    res.setHeader('x-backend-echo', 'ok');
    res.end(
      JSON.stringify({
        error: { code: 'VERSION_CONFLICT', message: '版本冲突' },
        currentVersion: 3,
        received: { method: req.method, url: req.url, body },
      }),
    );
  });
  t.after(() => backend.close());

  const req = new Request('https://livedotmap.top/api/maps/abc-123?dryRun=1&mode=fast', {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      'x-ldm-request': '1',
    },
    body: JSON.stringify({ baseVersion: 1, document: { title: 't' } }),
  });

  const resp = await onRequest({
    request: req,
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
    clientIp: '203.0.113.7',
  });

  assert.equal(resp.status, 409);
  assert.equal(resp.headers.get('cache-control'), 'no-store');
  assert.equal(resp.headers.get('x-backend-echo'), 'ok');

  const cookies = resp.headers.getSetCookie();
  assert.equal(cookies.length, 1);
  assert.match(cookies[0], /^ldm_session=tok123/);

  const data = await resp.json();
  assert.equal(data.error.code, 'VERSION_CONFLICT');
  assert.equal(data.currentVersion, 3);
  assert.equal(data.received.method, 'PUT');
  assert.equal(data.received.url, '/api/maps/abc-123?dryRun=1&mode=fast');
  assert.deepEqual(JSON.parse(data.received.body), {
    baseVersion: 1,
    document: { title: 't' },
  });
});

test('函数和本地转发丢弃非会话 Cookie，重复会话 Set-Cookie 返回无 Cookie 的统一 502', { timeout: 10_000 }, async (t) => {
  const session = 'ldm_session=; Expires=Wed, 21 Oct 2015 07:28:00 GMT; Max-Age=0; Path=/';
  const unrelated = ['ldm_session_extra=x; Path=/', 'other=x; Path=/'];
  const backend = await createMockBackend((req, res) => {
    const cookies = req.url.endsWith('/duplicate') ? [...unrelated, session, 'ldm_session=new; Path=/']
      : req.url.endsWith('/one') ? [...unrelated, session] : unrelated;
    res.setHeader('set-cookie', cookies);
    res.end(req.headers.cookie ?? '');
  });
  t.after(() => backend.close());
  const env = { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET };
  const dev = createCloudDevServer({ staticDir: import.meta.dirname, env });
  await new Promise(resolve => dev.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => dev.close(resolve)));
  const headers = { cookie: 'other=x; ldm_session=fixture; ldm_session_extra=y' };
  for (const scenario of ['duplicate', 'one', 'none']) {
    const path = '/api/' + scenario;
    for (const response of [
      await onRequest({ request: new Request('http://localhost' + path, { headers }), env }),
      await fetch(`http://127.0.0.1:${dev.address().port}${path}`, { headers, signal: AbortSignal.timeout(2500) }),
    ]) {
      assert.equal(response.status, scenario === 'duplicate' ? 502 : 200, scenario);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(response.headers.getSetCookie(), scenario === 'one' ? [session] : []);
      if (scenario === 'duplicate') {
        assert.deepEqual(await response.json(), {
          error: { code: 'BACKEND_UNAVAILABLE', message: '后端服务暂时不可用，请稍后重试' },
        });
      } else {
        assert.equal(await response.text(), 'ldm_session=fixture');
      }
    }
  }
});

test('204 无响应体正常透传且保留 Set-Cookie', async (t) => {
  const backend = await createMockBackend((req, res) => {
    res.statusCode = 204;
    res.setHeader('set-cookie', [
      'ldm_session=; Max-Age=0; HttpOnly; Path=/',
    ]);
    res.end();
  });
  t.after(() => backend.close());

  const resp = await forwardApiRequest({
    request: new Request('https://livedotmap.top/api/auth/logout', {
      method: 'POST',
      headers: { 'x-ldm-request': '1' },
    }),
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
    clientIp: '198.51.100.5',
  });

  assert.equal(resp.status, 204);
  assert.equal(resp.headers.get('cache-control'), 'no-store');
  assert.equal(resp.headers.getSetCookie().length, 1);
  assert.equal(await resp.text(), '');
});

test('请求头白名单严格生效，伪造的 X-LDM-* 头全部丢弃', async (t) => {
  let receivedHeaders = null;
  const backend = await createMockBackend((req, res) => {
    receivedHeaders = req.headers;
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  t.after(() => backend.close());

  const req = new Request('https://livedotmap.top/api/auth/me', {
    method: 'GET',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      cookie: 'ldm_session=sess1; other=x',
      'x-ldm-request': '1',
      // 以下头必须全部丢弃或覆盖
      'x-ldm-proxy-secret': 'forged-secret',
      'x-ldm-client-ip': '1.2.3.4',
      'x-ldm-admin': 'true',
      'x-ldm-user-id': 'root',
      authorization: 'Bearer should-drop',
      'x-forwarded-for': '8.8.8.8',
      'x-custom-foo': 'bar',
    },
  });

  const resp = await forwardApiRequest({
    request: req,
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
    clientIp: '203.0.113.42',
  });

  assert.equal(resp.status, 200);
  // 白名单放行
  assert.equal(receivedHeaders.accept, 'application/json');
  assert.equal(receivedHeaders['content-type'], 'application/json');
  assert.equal(receivedHeaders.cookie, 'ldm_session=sess1');
  assert.equal(receivedHeaders['x-ldm-request'], '1');
  // 注入真实密钥与平台 IP
  assert.equal(receivedHeaders['x-ldm-proxy-secret'], TEST_SECRET);
  assert.equal(receivedHeaders['x-ldm-client-ip'], '203.0.113.42');
  // 伪造与非白名单头全部不存在
  assert.equal(receivedHeaders['x-ldm-admin'], undefined);
  assert.equal(receivedHeaders['x-ldm-user-id'], undefined);
  assert.equal(receivedHeaders.authorization, undefined);
  assert.equal(receivedHeaders['x-forwarded-for'], undefined);
  assert.equal(receivedHeaders['x-custom-foo'], undefined);
});

test('不跟随后端 302 重定向，原样返回状态码和 Location', async (t) => {
  let hits = 0;
  const backend = await createMockBackend((req, res) => {
    hits += 1;
    res.statusCode = 302;
    res.setHeader('location', 'http://127.0.0.1:9999/should-not-follow');
    res.end();
  });
  t.after(() => backend.close());

  const resp = await forwardApiRequest({
    request: new Request('https://livedotmap.top/api/redirect-test', { method: 'GET' }),
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
  });

  assert.equal(resp.status, 302);
  assert.equal(resp.headers.get('location'), 'http://127.0.0.1:9999/should-not-follow');
  assert.equal(hits, 1);
});

test('平台请求仅支持 arrayBuffer 时，二进制、中文和空请求体原样转发', async (t) => {
  const backend = await createMockBackend(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.end(Buffer.concat(chunks));
  });
  t.after(() => backend.close());
  const env = { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET };
  const unavailableBody = () => { throw new Error('平台不支持读取请求流'); };
  for (const [contentType, bytes, bodyDescriptor] of [
    ['application/octet-stream', Uint8Array.of(0, 128, 255, 13, 10), { get: unavailableBody }],
    ['application/json', new TextEncoder().encode('{"标注":"中文地图"}'), { value: { getReader: unavailableBody } }],
    ['application/octet-stream', new Uint8Array(), { get: unavailableBody }],
  ]) {
    const request = Object.defineProperty({
      url: 'https://livedotmap.top/api/maps',
      method: 'POST',
      headers: new Headers({ 'content-type': contentType }),
      async arrayBuffer() { return bytes.buffer; },
    }, 'body', bodyDescriptor);
    const resp = await forwardApiRequest({ request, env }, {
      fetchImpl(url, init) {
        if (bytes.byteLength === 0) assert.equal(init.body, undefined);
        return fetch(url, init);
      },
    });
    assert.equal(resp.status, 200, contentType);
    assert.deepEqual(new Uint8Array(await resp.arrayBuffer()), bytes);
  }
});

test('声明的请求长度超过 2.5 MiB 时不读正文，未声明时按实际大小返回 413', async () => {
  let fetchCalled = false;
  const fetchImpl = async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  };

  // 场景 1：带 Content-Length 头
  const oversized = new Uint8Array(MAX_REQUEST_BODY_BYTES + 1);
  const resp1 = await forwardApiRequest(
    {
      request: {
        url: 'https://livedotmap.top/api/maps',
        method: 'POST',
        headers: new Headers({
          'content-type': 'application/json',
          'content-length': String(oversized.byteLength),
          'x-ldm-request': '1',
        }),
        async arrayBuffer() { throw new Error('不得读取已声明超限的正文'); },
      },
      env: { LDM_BACKEND_URL: 'http://127.0.0.1:8080', LDM_PROXY_SECRET: TEST_SECRET },
    },
    { fetchImpl },
  );
  assert.equal(resp1.status, 413);
  assert.equal((await resp1.json()).error.code, 'TOO_LARGE');
  assert.equal(fetchCalled, false);

  // 场景 2：无 Content-Length，实际字节数超过 2.5 MiB
  const resp2 = await forwardApiRequest(
    {
      request: {
        url: 'https://livedotmap.top/api/maps',
        method: 'PUT',
        headers: new Headers({
          'content-type': 'application/json',
          'x-ldm-request': '1',
        }),
        get body() { throw new Error('平台不支持读取请求流'); },
        async arrayBuffer() { return oversized.buffer; },
      },
      env: { LDM_BACKEND_URL: 'http://127.0.0.1:8080', LDM_PROXY_SECRET: TEST_SECRET },
    },
    { fetchImpl },
  );
  assert.equal(resp2.status, 413);
  assert.equal((await resp2.json()).error.code, 'TOO_LARGE');
  assert.equal(fetchCalled, false);
});

test('后端断开或超时返回 502 BACKEND_UNAVAILABLE 且不泄露后端地址', async () => {
  const secretHost = 'https://secret-backend.internal:18443';

  // 模拟连接失败
  const resp1 = await forwardApiRequest(
    {
      request: new Request('https://livedotmap.top/api/health'),
      env: { LDM_BACKEND_URL: secretHost, LDM_PROXY_SECRET: TEST_SECRET },
    },
    {
      fetchImpl: async () => {
        throw new TypeError(`fetch failed: ${secretHost}`);
      },
    },
  );
  assert.equal(resp1.status, 502);
  const text1 = await resp1.text();
  assert.equal(JSON.parse(text1).error.code, 'BACKEND_UNAVAILABLE');
  assert.doesNotMatch(text1, /secret-backend/);

  // 模拟超时
  const resp2 = await forwardApiRequest(
    {
      request: new Request('https://livedotmap.top/api/health'),
      env: { LDM_BACKEND_URL: secretHost, LDM_PROXY_SECRET: TEST_SECRET },
    },
    {
      timeoutMs: 30,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    },
  );
  assert.equal(resp2.status, 502);
  const text2 = await resp2.text();
  assert.equal(JSON.parse(text2).error.code, 'BACKEND_UNAVAILABLE');
  assert.doesNotMatch(text2, /secret-backend/);
});

test('后端连接被重置（真实断开）返回 502', async (t) => {
  const backend = await createMockBackend((req) => {
    req.socket.destroy();
  });
  t.after(() => backend.close());

  const resp = await forwardApiRequest({
    request: new Request('https://livedotmap.top/api/health'),
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
  });

  assert.equal(resp.status, 502);
  const body = await resp.text();
  assert.equal(JSON.parse(body).error.code, 'BACKEND_UNAVAILABLE');
  assert.equal(body.includes(backend.url), false);
});

test('缺少环境变量时返回 500 且不泄露细节', async () => {
  const resp = await forwardApiRequest({
    request: new Request('https://livedotmap.top/api/health'),
    env: { LDM_BACKEND_URL: '', LDM_PROXY_SECRET: '' },
  });
  assert.equal(resp.status, 500);
  assert.equal((await resp.json()).error.code, 'INTERNAL_ERROR');
});

test('路径写成 //evil.com、含 .. 或编码绕过时拒绝且不会转到别处', async () => {
  const calledUrls = [];
  const fetchImpl = async (url) => {
    calledUrls.push(url);
    return new Response('{}', { status: 200 });
  };

  const evilTargets = [
    '//evil.com',
    '//evil.com/api/health',
    'https://livedotmap.top//evil.com',
    'https://livedotmap.top/api//evil.com',
    'https://livedotmap.top/api/../secret',
    'https://livedotmap.top/api/maps/../../etc/passwd',
    'https://livedotmap.top/api/maps/%2e%2e/secret',
    'https://livedotmap.top/api/maps/..%2fsecret',
    'https://livedotmap.top/api/maps\\secret',
    'https://livedotmap.top/api/maps%5csecret',
    'https://livedotmap.top/api2/health',
    'https://livedotmap.top/other',
  ];

  for (const rawTarget of evilTargets) {
    const resp = await forwardApiRequest(
      {
        request: new Request('https://livedotmap.top/api/health'),
        env: { LDM_BACKEND_URL: 'http://127.0.0.1:8080', LDM_PROXY_SECRET: TEST_SECRET },
      },
      { rawTarget, fetchImpl },
    );
    assert.ok(
      resp.status === 400 || resp.status === 404,
      `预期拒绝 ${rawTarget}，实际状态码 ${resp.status}`,
    );
  }

  assert.equal(calledUrls.length, 0);
});

test('cloud-dev 静态文件解析拒绝目录穿越、.env.local 与越界符号链接', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'ldm-cloud-dev-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));

  const staticDir = join(base, 'public');
  const outsideDir = join(base, 'outside');
  mkdirSync(staticDir, { recursive: true });
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<h1>ok</h1>');
  writeFileSync(join(staticDir, '.env.local'), 'SECRET=nope');
  writeFileSync(join(outsideDir, '.env.local'), 'SECRET=outside');
  writeFileSync(join(outsideDir, 'secret.txt'), 'outside-secret');

  try {
    symlinkSync(join(outsideDir, 'secret.txt'), join(staticDir, 'escape-link.txt'));
  } catch {
    // Windows 非管理员环境可能不允许文件符号链接，跳过 symlink 子项验证
  }

  const rootReal = realpathSync(staticDir);
  assert.equal(resolveStaticFile(rootReal, '/').status, 200);
  assert.equal(resolveStaticFile(rootReal, '/index.html').status, 200);

  for (const badPath of [
    '../outside/.env.local',
    '/../outside/.env.local',
    '/../outside/secret.txt',
    '/%2e%2e/outside/secret.txt',
    '/..%5coutside%5csecret.txt',
    '/.env.local',
    '/sub/.env.local',
    '/.git/config',
    '//evil.com',
  ]) {
    const res = resolveStaticFile(rootReal, badPath);
    assert.notEqual(res.status, 200, `不应允许访问 ${badPath}`);
    assert.equal(res.filePath, null);
  }

  const linkRes = resolveStaticFile(rootReal, '/escape-link.txt');
  assert.notEqual(linkRes.status, 200);
  assert.equal(linkRes.filePath, null);
});

test('cloud-dev HTTP 服务同时提供静态网页并安全转发 /api/* 与拦截穿越', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'ldm-cloud-dev-http-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const staticDir = join(base, 'dist');
  mkdirSync(staticDir, { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<html>ok</html>');
  writeFileSync(join(staticDir, '.env.local'), 'LDM_PROXY_SECRET=never-expose');

  const backend = await createMockBackend((req, res) => {
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.setHeader('set-cookie', ['a=1; Path=/', 'b=2; Path=/']);
    res.end(
      JSON.stringify({
        url: req.url,
        hasSecret: req.headers['x-ldm-proxy-secret'] === TEST_SECRET,
        clientIp: req.headers['x-ldm-client-ip'],
      }),
    );
  });
  t.after(() => backend.close());

  const devServer = createCloudDevServer({
    staticDir,
    env: { LDM_BACKEND_URL: backend.url, LDM_PROXY_SECRET: TEST_SECRET },
  });
  await new Promise((r) => devServer.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => devServer.close(r)));
  const port = devServer.address().port;

  // 静态文件正常返回
  const indexResp = await sendRawHttpRequest(port, '/');
  assert.equal(indexResp.statusCode, 200);
  assert.equal(indexResp.body, '<html>ok</html>');

  // /api/* 转发，非会话 Cookie 不转发
  const apiResp = await sendRawHttpRequest(port, '/api/health?ping=1');
  assert.equal(apiResp.statusCode, 200);
  assert.equal(apiResp.headers['cache-control'], 'no-store');
  assert.equal(apiResp.headers['set-cookie'], undefined);
  const apiData = JSON.parse(apiResp.body);
  assert.equal(apiData.url, '/api/health?ping=1');
  assert.equal(apiData.hasSecret, true);
  assert.equal(apiData.clientIp, '127.0.0.1');

  // 目录穿越与 .env.local 被拒绝
  for (const badPath of ['/../server/.env.local', '/.env.local', '/%2e%2e/server/.env.local', '//evil.com', '/api/../secret']) {
    const r = await sendRawHttpRequest(port, badPath);
    assert.ok(r.statusCode >= 400 && r.statusCode < 500, `预期拒绝 ${badPath}，实际 ${r.statusCode}`);
    assert.equal(r.body.includes('never-expose'), false);
  }
});
