import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnvFile } from '../../scripts/cloud-dev.mjs';

const root = resolve(import.meta.dirname, '../..');
const jarFile = join(root, 'server/target/livedotmap-server.jar');
const healthUrl = 'http://127.0.0.1:8788/api/health';

async function requireFreePort(port) {
  const listener = createServer();
  try {
    listener.listen({ host: '127.0.0.1', port, exclusive: true });
    await once(listener, 'listening');
  } finally {
    listener.close();
  }
}

export async function launchStack() {
  const { I1_ENV_FILE, JAVA_HOME } = process.env;
  assert.ok(I1_ENV_FILE && JAVA_HOME, 'Set I1_ENV_FILE and JAVA_HOME before running');
  const config = parseEnvFile(await readFile(I1_ENV_FILE, 'utf8'));
  assert.ok(/^jdbc:mysql:\/\/127\.0\.0\.1:3307\/livedotmap(?:_preview_[a-f0-9]{12})?(?:\?.*)?$/.test(config.SPRING_DATASOURCE_URL),
    'Expected a local preview database, never livedotmap_test');
  assert.ok(config.LDM_PROXY_SECRET, 'Proxy configuration is required');
  const java = join(JAVA_HOME, 'bin/java.exe');
  const jarTool = join(JAVA_HOME, 'bin/jar.exe');
  const env = { ...process.env, ...config, PORT: '8080', SERVER_ADDRESS: '127.0.0.1',
    LDM_COOKIE_SECURE: 'false' };
  const proxyEnv = { ...process.env, LDM_PROXY_SECRET: config.LDM_PROXY_SECRET,
    LDM_BACKEND_URL: 'http://127.0.0.1:8080' };
  const accounts = [];
  let backend;
  let proxy;
  const options = { stdio: 'ignore', windowsHide: true, timeout: 15_000 };
  const start = (file, args, childEnv) => {
    const child = spawn(file, args, { cwd: root, env: childEnv, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    return child;
  };
  async function stop(child, tree = false) {
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(8_000) });
    if (tree) execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], options);
    else child.kill();
    await exited;
  }
  async function waitHealthy() {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && backend.pid && proxy.pid
      && backend.exitCode === null && proxy.exitCode === null) {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (res?.ok && (await res.json()).status === 'ok') return;
      await delay(200);
    }
    throw new Error('Local stack did not become healthy on 8080 and 8788');
  }
  const stopBackend = () => stop(backend);
  async function startBackend() {
    await requireFreePort(8080);
    backend = start(java, ['-Xms128m', '-Xmx512m', '-XX:TieredStopAtLevel=1', '-jar', jarFile], env);
    await waitHealthy();
  }
  function db(action, ...users) {
    execFileSync(java, ['-cp', join(scratch, connector),
      join(import.meta.dirname, 'CloudPreviewFixture.java'), action, ...users], { ...options, env });
  }
  await requireFreePort(8788);
  await requireFreePort(8080);
  const connector = execFileSync(jarTool, ['tf', jarFile], { ...options, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' })
    .split(/\r?\n/).find(line => /^BOOT-INF\/lib\/mysql-connector-j-[\w.-]+\.jar$/.test(line));
  assert.ok(connector, 'Build the backend jar first');
  const scratch = await mkdtemp(join(root, 'server/target/i1-'));
  async function close() {
    try {
      if (accounts.length) db('cleanup', ...accounts);
    } finally {
      try { await stopBackend(); }
      finally {
        try { await stop(proxy, true); }
        finally { await rm(scratch, { recursive: true, force: true }); }
      }
    }
  }
  try {
    execFileSync(jarTool, ['xf', jarFile, connector], { ...options, cwd: scratch });
    proxy = start('cmd.exe', ['/d', '/c', 'npm run cloud:dev -- --host 127.0.0.1 --port 8788'], proxyEnv);
    await startBackend();
    return { accounts, startBackend, stopBackend, expire: user => db('expire', user), close };
  } catch (error) {
    await close();
    throw error;
  }
}
